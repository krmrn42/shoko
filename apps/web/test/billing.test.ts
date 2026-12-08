import { afterAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { ForbiddenError } from "@shoko/access";
import { neutralizeUntrustedName } from "@shoko/auth/invitation-email";
import {
  budgetStatus,
  ceilingMessage,
  loadBillingState,
  loadOrgLimits,
  type MeterEventInput,
  type WebhookDeps,
} from "@shoko/billing";
import {
  Stripe,
  createBillingGateway,
  type BillingGateway,
  type UnpaidInvoice,
} from "@shoko/billing/stripe";
import { billingAvailable, checkoutOpen, parseConfig, type Config } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import {
  billingNotices,
  billingSummary,
  confirmCheckout,
  openPortal,
  setSpendCeiling,
  startCheckout,
} from "../lib/dashboard/billing";
import { ActionError, ValidationError, type DashboardContext } from "../lib/dashboard/context";
import { deleteAccount, deleteOrganization } from "../lib/dashboard/organization";
import { NONPAYMENT_SUBJECT, sendNonPaymentNotices } from "../lib/nonpayment-email";
import { handleWebhookRequest } from "../lib/stripe-webhook";
import { setupDashboardTest } from "./helpers";

const h = await setupDashboardTest();
const { db, signUp, join, ctxFor } = h;
afterAll(() => h.t.close());

const WEBHOOK_SECRET = "whsec_test_billing_fixture_secret";
const stripeConfig: Config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
  WORKER_SHARED_SECRET: "test-worker-secret-0001",
  WEB_PUBLIC_URL: "http://web.test",
  STRIPE_SECRET_KEY: "sk_test_fixture",
  STRIPE_PRICE_ID: "price_fixture",
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
});
/** The same Stripe configuration with paid plans on sale, as after #350's reopening line. */
const onSaleConfig: Config = { ...stripeConfig, stripe: { ...stripeConfig.stripe!, onSale: true } };
const CLOSED = "Paid plans cannot be purchased yet. Everyone is on the free plan for now.";
const silent = createLogger("test", "error", {}, () => {});

const DAY = 86_400_000;

/** A Stripe stand-in: records calls, and holds the "current" subscriptions. */
function fakeGateway() {
  const subscriptions = new Map<string, Stripe.Subscription>();
  const sessions = new Map<
    string,
    { organizationId: string; customerId: string; subscriptionId: string; complete: boolean }
  >();
  const prefix = Math.random().toString(36).slice(2, 8);
  const meterEvents: MeterEventInput[] = [];
  let customers = 0;
  const deps: WebhookDeps = {
    retrieveSubscription: async (id) => {
      const s = subscriptions.get(id);
      if (!s) throw new Error(`no such subscription ${id}`);
      return s;
    },
    cancelSubscription: async () => {},
  };
  const gateway = {
    createCustomer: vi.fn(async () => `cus_fake_${prefix}_${++customers}`),
    createCheckoutSession: vi.fn(async () => "https://checkout.stripe.test/c/pay/cs_test_x"),
    createPortalSession: vi.fn(async () => "https://billing.stripe.test/p/session/x"),
    retrieveCheckoutSession: vi.fn(async (id: string) => {
      const s = sessions.get(id);
      if (!s) throw new Error("no such session");
      return s;
    }),
    verifyWebhook: vi.fn(),
    webhookDeps: () => deps,
    meterSink: () => ({
      send: async (e: MeterEventInput) => {
        meterEvents.push(e);
      },
    }),
    cancelSubscriptionNow: vi.fn(async (_id: string) => {}),
    unpaidInvoices: vi.fn(async (_customerId: string): Promise<UnpaidInvoice[]> => []),
  } satisfies BillingGateway;
  return { gateway, subscriptions, sessions, deps, meterEvents };
}

function subscription(
  id: string,
  customer: string,
  status: Stripe.Subscription.Status,
  extra: Partial<Record<string, unknown>> = {},
) {
  const now = Math.floor(Date.now() / 1000);
  return {
    id,
    object: "subscription",
    customer,
    status,
    start_date: now - 3600,
    cancel_at: null,
    cancel_at_period_end: false,
    metadata: {},
    items: { data: [{ current_period_start: now - 3600, current_period_end: now + 30 * 86_400 }] },
    ...extra,
  } as unknown as Stripe.Subscription;
}

/** An organization with an owner, an admin, a member, and an outsider. Paid plans are not
 * on sale unless `onSale` (#350): Stripe is configured either way. */
async function team(options: { onSale?: boolean } = {}) {
  const owner = await signUp("Owner");
  const admin = await signUp("Admin");
  const member = await signUp("Member");
  const outsider = await signUp("Outsider");
  const orgId = owner.organizationId;
  await join(admin, orgId, "admin");
  await join(member, orgId, "member");
  const stripe = fakeGateway();
  const withStripe = (ctx: DashboardContext): DashboardContext => ({
    ...ctx,
    config: options.onSale ? onSaleConfig : stripeConfig,
    billing: stripe.gateway,
  });
  return {
    orgId,
    stripe,
    owner,
    asOwner: withStripe(ctxFor(owner)),
    asAdmin: withStripe(ctxFor(admin, orgId)),
    asMember: withStripe(ctxFor(member, orgId)),
    asOutsider: withStripe(ctxFor(outsider)),
    /** The same people with no Stripe configuration at all. */
    plain: { owner: ctxFor(owner), member: ctxFor(member, orgId) },
  };
}

async function row(orgId: string) {
  const [r] = await db
    .select()
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.organizationId, orgId));
  return r;
}

describe("billing without Stripe configured", () => {
  it("keeps everyone on the free plan, shows usage, and refuses to start checkout", async () => {
    const t = await team();
    expect(billingAvailable(h.config)).toBe(false);
    const summary = await billingSummary(t.plain.member);
    expect(summary).toMatchObject({ available: false, plan: "free", canManage: false });
    expect(summary.limits.maxStoredBytes).toBe(100_000_000);
    await expect(startCheckout(t.plain.owner)).rejects.toThrow("Paid plans are not available yet.");
    await expect(openPortal(t.plain.owner)).rejects.toBeInstanceOf(ActionError);
    expect(await row(t.orgId)).toBeUndefined();
  });

  it("needs the key, the price and the webhook secret together", () => {
    const base = {
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "x".repeat(40),
      WORKER_SHARED_SECRET: "y".repeat(20),
    };
    expect(billingAvailable(parseConfig({ ...base, STRIPE_SECRET_KEY: "sk_test_1" }))).toBe(false);
    expect(
      billingAvailable(
        parseConfig({ ...base, STRIPE_SECRET_KEY: "sk_test_1", STRIPE_PRICE_ID: "price_1" }),
      ),
    ).toBe(false);
    expect(billingAvailable(stripeConfig)).toBe(true);
  });
});

describe("authorization", () => {
  it("lets only the owner upgrade, open the portal or change the limit", async () => {
    const t = await team();
    for (const ctx of [t.asAdmin, t.asMember]) {
      await expect(startCheckout(ctx)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(openPortal(ctx)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(setSpendCeiling(ctx, "80")).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect(t.stripe.gateway.createCustomer).not.toHaveBeenCalled();
    // Members and admins can read Billing.
    expect((await billingSummary(t.asMember)).canManage).toBe(false);
    expect((await billingSummary(t.asAdmin)).canManage).toBe(false);
    expect((await billingSummary(t.asOwner)).canManage).toBe(true);
  });

  it("creates one customer per organization and a Checkout session for it", async () => {
    const t = await team({ onSale: true });
    const url = await startCheckout(t.asOwner);
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    expect(t.stripe.gateway.createCustomer).toHaveBeenCalledWith({
      organizationId: t.orgId,
      name: expect.any(String),
      email: t.owner.email,
    });
    expect(t.stripe.gateway.createCheckoutSession).toHaveBeenCalledWith({
      customerId: expect.stringMatching(/^cus_fake_\w+_1$/),
      organizationId: t.orgId,
      successUrl: "http://web.test/app/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}",
      cancelUrl: "http://web.test/app/billing?checkout=cancelled",
    });
    await startCheckout(t.asOwner);
    expect(t.stripe.gateway.createCustomer).toHaveBeenCalledTimes(1);
    expect((await row(t.orgId))!.stripeCustomerId).toMatch(/^cus_fake_\w+_1$/);
    // The portal opens for that customer only.
    expect(await openPortal(t.asOwner)).toMatch(/billing\.stripe\.test/);
    expect(t.stripe.gateway.createPortalSession).toHaveBeenCalledWith({
      customerId: expect.stringMatching(/^cus_fake_\w+_1$/),
      returnUrl: "http://web.test/app/billing",
    });
  });

  it("applies a completed Checkout only for the organization it was made for", async () => {
    const t = await team({ onSale: true });
    const other = await team({ onSale: true });
    await startCheckout(t.asOwner);
    const customer = (await row(t.orgId))!.stripeCustomerId!;
    t.stripe.subscriptions.set("sub_a", subscription("sub_a", customer, "active"));
    t.stripe.sessions.set("cs_test_a", {
      organizationId: t.orgId,
      customerId: customer,
      subscriptionId: "sub_a",
      complete: true,
    });
    // Another organization's owner replaying the session id gets nothing.
    expect(
      await confirmCheckout({ ...other.asOwner, billing: t.stripe.gateway }, "cs_test_a"),
    ).toBe(false);
    expect(await row(other.orgId)).toBeUndefined();
    expect(await confirmCheckout(t.asOwner, "not-a-session")).toBe(false);
    expect(await confirmCheckout(t.asOwner, "cs_test_a")).toBe(true);
    expect(await row(t.orgId)).toMatchObject({ plan: "paid", spendCeilingCents: 5000 });
    // Already paid: no second Checkout.
    await expect(startCheckout(t.asOwner)).rejects.toThrow(/already on the paid plan/);
  });

  it("refuses a new Checkout while the last plan left invoices unpaid (F5)", async () => {
    const t = await team({ onSale: true });
    await startCheckout(t.asOwner);
    const customer = (await row(t.orgId))!.stripeCustomerId!;
    t.stripe.gateway.unpaidInvoices.mockResolvedValueOnce([
      { id: "in_open", status: "open", amountDueCents: 1234, payUrl: null },
      { id: "in_bad", status: "uncollectible", amountDueCents: 500, payUrl: null },
    ]);
    await expect(startCheckout(t.asOwner)).rejects.toThrow(
      "This organization has 2 unpaid invoices of $17.34 from its last paid plan. Pay them in Manage billing first, then upgrade.",
    );
    expect(t.stripe.gateway.unpaidInvoices).toHaveBeenLastCalledWith(customer);
    expect(t.stripe.gateway.createCheckoutSession).toHaveBeenCalledTimes(1);
    // Paid off: Checkout opens again.
    expect(await startCheckout(t.asOwner)).toMatch(/^https:\/\/checkout\.stripe\.test\//);
  });
});

describe("paid plans not on sale (#350)", () => {
  it("as merged, Checkout is closed although Stripe is configured", () => {
    expect(billingAvailable(stripeConfig)).toBe(true);
    expect(checkoutOpen(stripeConfig)).toBe(false);
    expect(checkoutOpen(onSaleConfig)).toBe(true);
  });

  it("refuses Checkout on the server, asked directly, and creates nothing in Stripe", async () => {
    const t = await team();
    await expect(startCheckout(t.asOwner)).rejects.toThrow(new ActionError(CLOSED));
    // Admins and members are still refused as such first.
    await expect(startCheckout(t.asAdmin)).rejects.toBeInstanceOf(ForbiddenError);
    expect(t.stripe.gateway.createCustomer).not.toHaveBeenCalled();
    expect(t.stripe.gateway.unpaidInvoices).not.toHaveBeenCalled();
    expect(t.stripe.gateway.createCheckoutSession).not.toHaveBeenCalled();
    expect(await row(t.orgId)).toBeUndefined();
  });

  it("refuses an owner whose organization already has a Stripe customer", async () => {
    const t = await team();
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: t.orgId, stripeCustomerId: "cus_earlier" });
    await expect(startCheckout(t.asOwner)).rejects.toThrow(new ActionError(CLOSED));
    expect(t.stripe.gateway.unpaidInvoices).not.toHaveBeenCalled();
    expect(t.stripe.gateway.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("tells Billing there is nothing to buy, and whether there is when on sale", async () => {
    const closed = await team();
    expect(await billingSummary(closed.asOwner)).toMatchObject({
      available: true,
      canBuy: false,
      plan: "free",
    });
    const open = await team({ onSale: true });
    expect(await billingSummary(open.asOwner)).toMatchObject({ available: true, canBuy: true });
    const plain = await team();
    expect(await billingSummary(plain.plain.owner)).toMatchObject({
      available: false,
      canBuy: false,
    });
  });

  it("over the free plan, offers deleting libraries, and the upgrade only when on sale", async () => {
    const t = await team();
    const state = await loadBillingState(db, t.orgId);
    const over = (canBuy: boolean) =>
      billingNotices({ state, storedBytes: 150_000_000, limit: null, canBuy });
    expect(over(false)).toEqual([
      {
        tone: "error",
        title: "Over the free plan's 100 MB. Nothing new is indexed.",
        body: "Everything indexed stays searchable, and deletions at the source are still applied. Delete libraries until the total is under 100 MB.",
      },
    ]);
    expect(over(true)[0]!.body).toBe(
      "Everything indexed stays searchable, and deletions at the source are still applied. Upgrade, or delete libraries until the total is under 100 MB.",
    );
    // billingSummary passes what Billing can sell: nothing, as merged.
    expect((await billingSummary(t.asOwner)).canBuy).toBe(false);
  });

  it("leaves an existing subscription's billing alone: portal and Checkout's return", async () => {
    const t = await team();
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: t.orgId, stripeCustomerId: "cus_existing" });
    expect(await openPortal(t.asOwner)).toMatch(/billing\.stripe\.test/);
    expect(t.stripe.gateway.createPortalSession).toHaveBeenCalledWith({
      customerId: "cus_existing",
      returnUrl: "http://web.test/app/billing",
    });
    // A Checkout completed before the closure still applies on return.
    t.stripe.subscriptions.set("sub_before", subscription("sub_before", "cus_existing", "active"));
    t.stripe.sessions.set("cs_test_before", {
      organizationId: t.orgId,
      customerId: "cus_existing",
      subscriptionId: "sub_before",
      complete: true,
    });
    expect(await confirmCheckout(t.asOwner, "cs_test_before")).toBe(true);
    expect(await row(t.orgId)).toMatchObject({ plan: "paid", stripeSubscriptionId: "sub_before" });
    expect(await openPortal(t.asOwner)).toMatch(/billing\.stripe\.test/);
  });
});

describe("spending limit", () => {
  it("accepts whole dollars from $5, and nudges libraries stopped by the old limit", async () => {
    const t = await team();
    await expect(setSpendCeiling(t.asOwner, "4")).rejects.toBeInstanceOf(ValidationError);
    await expect(setSpendCeiling(t.asOwner, "12.5")).rejects.toBeInstanceOf(ValidationError);
    await expect(setSpendCeiling(t.asOwner, "abc")).rejects.toBeInstanceOf(ValidationError);
    expect(await setSpendCeiling(t.asOwner, "$40")).toBe(4000);
    expect((await row(t.orgId))!.spendCeilingCents).toBe(4000);
  });

  it("refuses a limit above the tier the payment history allows (N7)", async () => {
    const t = await team();
    const refused = setSpendCeiling(t.asOwner, "80");
    await expect(refused).rejects.toBeInstanceOf(ValidationError);
    await expect(refused).rejects.toMatchObject({
      fieldErrors: {
        ceiling:
          "The limit can be at most $50 until the first monthly invoice is paid. Then you can raise it.",
      },
    });
    expect(await setSpendCeiling(t.asOwner, "50")).toBe(5000);
    const paidInvoice = (n: number) => ({
      stripeInvoiceId: `in_${t.orgId.slice(0, 8)}_${n}`,
      organizationId: t.orgId,
      amountPaidCents: 600,
      paidAt: new Date(),
    });
    await db.insert(schema.billingPaidInvoices).values(paidInvoice(1));
    expect(await setSpendCeiling(t.asOwner, "500")).toBe(50_000);
    await expect(setSpendCeiling(t.asOwner, "501")).rejects.toMatchObject({
      fieldErrors: {
        ceiling: expect.stringMatching(/at most \$500 until 3 monthly invoices are paid/),
      },
    });
    await db.insert(schema.billingPaidInvoices).values([paidInvoice(2), paidInvoice(3)]);
    expect(await setSpendCeiling(t.asOwner, "100000")).toBe(10_000_000);

    // F5: while a payment is failing, the first tier applies whatever the history.
    await db
      .update(schema.subscriptions)
      .set({ plan: "paid", state: "past_due", pastDueSince: new Date() })
      .where(eq(schema.subscriptions.organizationId, t.orgId));
    await expect(setSpendCeiling(t.asOwner, "60")).rejects.toMatchObject({
      fieldErrors: {
        ceiling:
          "The limit can be at most $50 while a payment is failing. Update the card in Manage billing first.",
      },
    });
    const summary = await billingSummary(t.asOwner);
    expect(summary.ceilingCents).toBe(5000);
  });

  it("at the $5 floor, usage the minimum includes is neither at nor close to the limit (review of #307)", async () => {
    const t = await team();
    const now = new Date();
    await db.insert(schema.subscriptions).values({
      organizationId: t.orgId,
      plan: "paid",
      stripeCustomerId: `cus_${t.orgId.slice(0, 6)}`,
      stripeSubscriptionId: `sub_${t.orgId.slice(0, 6)}`,
      spendCeilingCents: 500,
      paidSince: new Date(now.getTime() - 3 * DAY),
      currentPeriodStart: new Date(now.getTime() - 3 * DAY),
      currentPeriodEnd: new Date(now.getTime() + 27 * DAY),
    });
    const library = (name: string, storedBytes: number) =>
      db.insert(schema.libraries).values({
        organizationId: t.orgId,
        name,
        sourceType: "github",
        sourceConfig: { repo: "a/b" },
        embeddingProvider: "fake",
        embeddingModel: "fake",
        storedBytes,
        syncFrequency: "daily",
      });
    const titles = async () => (await billingSummary(t.asOwner, now)).notices.map((n) => n.title);
    // 0.5 GB daily for about 28 days: 14 GB-days of the 30 the minimum includes. The bill
    // is the $5 minimum, which is the limit.
    await library("docs", 500_000_000);
    const under = await billingSummary(t.asOwner, now);
    expect(under.projection.cents).toBe(500);
    expect(under.notices.map((n) => n.title)).not.toContain(
      "The monthly spending limit is reached.",
    );
    expect(under.notices.map((n) => n.title)).not.toContain("Close to the monthly spending limit.");
    // Another 1.5 GB: about 56 GB-days, past what the minimum includes.
    await library("wiki", 1_500_000_000);
    expect(await titles()).toContain("The monthly spending limit is reached.");
  });

  it("an organization the sync stopped just under a $50 limit is told the limit held content back, as its email says (review of #307)", async () => {
    const t = await team();
    const now = new Date();
    await db.insert(schema.subscriptions).values({
      organizationId: t.orgId,
      plan: "paid",
      stripeCustomerId: `cus_${t.orgId.slice(0, 6)}`,
      stripeSubscriptionId: `sub_${t.orgId.slice(0, 6)}`,
      spendCeilingCents: 5_000,
      paidSince: new Date(now.getTime() - 3 * DAY),
      currentPeriodStart: new Date(now.getTime() - 3 * DAY),
      currentPeriodEnd: new Date(now.getTime() + 27 * DAY),
    });
    const [lib] = await db
      .insert(schema.libraries)
      .values({
        organizationId: t.orgId,
        name: "docs",
        sourceType: "github",
        sourceConfig: { repo: "a/b" },
        embeddingProvider: "fake",
        embeddingModel: "fake",
        storedBytes: 0,
        syncFrequency: "daily",
      })
      .returning({ id: schema.libraries.id });
    // Filled to the sync's own allowance but for one 10 KB document that did not fit: the
    // projection is a hair under the limit in units, and $50.00 in cents.
    const allowed = (await loadOrgLimits(db, t.orgId, lib!.id, now)).maxOrgBytes;
    expect(allowed).toBeGreaterThan(10_000);
    await db
      .update(schema.libraries)
      .set({ storedBytes: allowed! - 10_000 })
      .where(eq(schema.libraries.id, lib!.id));
    const titles = async () => (await billingSummary(t.asOwner, now)).notices.map((n) => n.title);
    // Nothing held back yet: neither the page nor the email calls it reached.
    expect(await titles()).toEqual(["Close to the monthly spending limit."]);
    // The projection reads $50.00 against $50.00, so the notice says what stops it: content
    // that would take the bill over the limit (journey check of #307).
    expect((await billingSummary(t.asOwner, now)).notices[0]!.body).toBe(
      "New content stops being indexed when adding it would take the projected bill over the limit.",
    );
    expect(await budgetStatus(db, t.orgId, now)).toMatchObject({ reached: false });
    // The sync left the document out and said so: the email is due, and Billing says the
    // limit held content back, as the email's headline does.
    await db
      .update(schema.libraries)
      .set({ status: "limit_reached", lastError: ceilingMessage(5_000, 1), lastSyncedAt: now })
      .where(eq(schema.libraries.id, lib!.id));
    const summary = await billingSummary(t.asOwner, now);
    expect(summary.projection.cents).toBe(5_000);
    expect(summary.notices.map((n) => n.title)).toEqual([
      "The monthly spending limit held back new content.",
    ]);
    // It says what the sync does, as the email linking here does (review of #307).
    expect(summary.notices[0]!.body).toContain("The next sync adds what fits");
    expect(summary.notices[0]!.body).toContain("deletions and changes that fit are still applied");
    // Over the limit, the notice says it is reached and that growth waits.
    await db
      .update(schema.libraries)
      .set({ storedBytes: allowed! + 10_000 })
      .where(eq(schema.libraries.id, lib!.id));
    const over = await billingSummary(t.asOwner, now);
    expect(over.notices.map((n) => n.title)).toEqual(["The monthly spending limit is reached."]);
    expect(over.notices[0]!.body).toContain("New and grown documents are not indexed");
    expect(over.notices[0]!.body).toContain("Deletions and changes that fit are still applied");
    await db
      .update(schema.libraries)
      .set({ storedBytes: allowed! - 10_000 })
      .where(eq(schema.libraries.id, lib!.id));
    expect(await budgetStatus(db, t.orgId, now)).toMatchObject({
      reached: true,
      projectionReached: false,
      cappedLibraries: 1,
    });
  });

  it("shows a free library at the frequency and price it keeps once the organization pays (#377)", async () => {
    const t = await team();
    const add = (name: string, syncFrequency: "daily" | "live") =>
      db.insert(schema.libraries).values({
        organizationId: t.orgId,
        name,
        sourceType: "github",
        sourceConfig: { repo: `a/${name}` },
        embeddingProvider: "fake",
        embeddingModel: "fake",
        storedBytes: 50_000_000,
        syncFrequency,
      });
    // Added on Free now: stored as every 5 minutes. Added before #377: stored daily until
    // its next scheduled sync stores every 5 minutes (the worker's tick).
    await add("docs", "live");
    await add("legacy", "daily");
    const shown = async () =>
      Object.fromEntries(
        (await billingSummary(t.asOwner)).libraries.map((l) => [
          l.name,
          { frequency: l.frequency, billedBytes: l.billedBytes, monthlyCents: l.monthlyCents },
        ]),
      );
    const free = await shown();
    expect(free).toEqual({
      // 50 MB at $12 per GB: 60 cents.
      docs: { frequency: "live", billedBytes: 50_000_000, monthlyCents: expect.closeTo(60, 6) },
      legacy: { frequency: "daily", billedBytes: 50_000_000, monthlyCents: expect.closeTo(25, 6) },
    });
    await db.insert(schema.subscriptions).values({ organizationId: t.orgId, plan: "paid" });
    expect(await shown()).toEqual(free);
  });

  it("shows the projection, costs by library and the limit notice", async () => {
    const t = await team();
    const now = new Date();
    await db.insert(schema.subscriptions).values({
      organizationId: t.orgId,
      plan: "paid",
      stripeCustomerId: `cus_${t.orgId.slice(0, 6)}`,
      stripeSubscriptionId: `sub_${t.orgId.slice(0, 6)}`,
      spendCeilingCents: 500,
      paidSince: new Date(now.getTime() - 3 * DAY),
      currentPeriodStart: new Date(now.getTime() - 3 * DAY),
      currentPeriodEnd: new Date(now.getTime() + 27 * DAY),
    });
    const [lib] = await db
      .insert(schema.libraries)
      .values({
        organizationId: t.orgId,
        name: "docs",
        sourceType: "github",
        sourceConfig: { repo: "a/b" },
        embeddingProvider: "fake",
        embeddingModel: "fake",
        storedBytes: 3_000_000_000,
        syncFrequency: "hourly",
      })
      .returning();
    const yesterday = new Date(now.getTime() - DAY).toISOString().slice(0, 10);
    await db.insert(schema.libraryUsageDays).values([
      {
        organizationId: t.orgId,
        libraryId: lib!.id,
        day: yesterday,
        libraryName: "docs",
        syncFrequency: "hourly",
        storedBytes: 3_000_000_000,
        weightedGbDays: "4.8",
      },
      {
        organizationId: t.orgId,
        libraryId: "gone-library",
        day: yesterday,
        libraryName: "old wiki",
        syncFrequency: "daily",
        storedBytes: 600_000_000,
        weightedGbDays: "0.6",
      },
    ]);
    await db
      .insert(schema.usageDays)
      .values({ organizationId: t.orgId, day: yesterday, weightedGbDays: "5.4" });

    const s = await billingSummary(t.asOwner, now);
    expect(s.plan).toBe("paid");
    // A plain member without a grant sees the totals but no library names (L4).
    const m = await billingSummary(t.asMember, now);
    expect(m.libraries).toEqual([]);
    expect(m.accruedCents).toBeCloseTo(90, 4);
    const docs = s.libraries.find((l) => l.name === "docs")!;
    expect(docs).toMatchObject({ frequency: "hourly", deleted: false, billedBytes: 3_000_000_000 });
    expect(docs.costSoFarCents).toBeCloseTo(80, 4); // 4.8 GB-days x $5/30
    expect(docs.monthlyCents).toBeCloseTo(2400, 6); // 3 GB x $8
    expect(s.libraries.find((l) => l.name === "old wiki")).toMatchObject({ deleted: true });
    expect(s.accruedCents).toBeCloseTo(90, 4);
    expect(s.projection.cents).toBeGreaterThan(500);
    expect(s.notices.map((n) => n.title)).toContain("The monthly spending limit is reached.");
  });
});

describe("webhook endpoint", () => {
  async function signed(payload: string, secret = WEBHOOK_SECRET) {
    return Stripe.webhooks.generateTestHeaderStringAsync({ payload, secret });
  }

  function endpoint(deps: WebhookDeps, mode: "test" | "live" = "test") {
    const gw = createBillingGateway({
      secretKey: mode === "live" ? "rk_live_fixture" : "sk_test_fixture",
      priceId: "price_fixture",
      webhookSecret: WEBHOOK_SECRET,
      meterEventName: "shoko_gb_days",
      portalConfigurationId: null,
      automaticTax: false,
      mode,
    });
    return (body: string, headers: Record<string, string>) =>
      handleWebhookRequest(
        new Request("http://web.test/api/stripe/webhook", { method: "POST", body, headers }),
        { db, verify: (b, s) => gw.verifyWebhook(b, s), deps, logger: silent },
      );
  }

  it("verifies the signature, applies the event once, and ignores duplicates", async () => {
    const t = await team();
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: t.orgId, stripeCustomerId: "cus_hook" });
    const { deps, subscriptions } = fakeGateway();
    subscriptions.set("sub_hook", subscription("sub_hook", "cus_hook", "active"));
    const post = endpoint(deps);
    const event = JSON.stringify({
      id: `evt_hook_${t.orgId.slice(0, 8)}`,
      object: "event",
      type: "checkout.session.completed",
      created: Math.floor(Date.now() / 1000),
      api_version: "2026-10-28.endive",
      livemode: false,
      data: {
        object: {
          object: "checkout.session",
          mode: "subscription",
          client_reference_id: t.orgId,
          metadata: { organization_id: t.orgId },
          customer: "cus_hook",
          subscription: "sub_hook",
        },
      },
    });

    expect((await post(event, {})).status).toBe(400);
    expect((await post(event, { "stripe-signature": "t=1,v1=deadbeef" })).status).toBe(400);
    expect(
      (await post(event, { "stripe-signature": await signed(event, "whsec_someone_else") })).status,
    ).toBe(400);
    // A body changed after signing is refused.
    const header = await signed(event);
    expect(
      (await post(event.replace("cus_hook", "cus_evil"), { "stripe-signature": header })).status,
    ).toBe(400);
    expect(await row(t.orgId)).toMatchObject({ plan: "free" });

    const ok = await post(event, { "stripe-signature": header });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ received: true, outcome: "applied" });
    expect(await row(t.orgId)).toMatchObject({ plan: "paid", stripeSubscriptionId: "sub_hook" });

    const again = await post(event, { "stripe-signature": await signed(event) });
    expect(await again.json()).toEqual({ received: true, outcome: "duplicate_event" });
  });

  it("refuses a correctly signed event from the other Stripe mode (N9)", async () => {
    const t = await team();
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: t.orgId, stripeCustomerId: "cus_mode" });
    const { deps, subscriptions } = fakeGateway();
    subscriptions.set("sub_mode", subscription("sub_mode", "cus_mode", "active"));
    const eventFor = (livemode: boolean) =>
      JSON.stringify({
        id: `evt_mode_${livemode}_${t.orgId.slice(0, 8)}`,
        object: "event",
        type: "checkout.session.completed",
        created: Math.floor(Date.now() / 1000),
        livemode,
        data: {
          object: {
            object: "checkout.session",
            mode: "subscription",
            client_reference_id: t.orgId,
            metadata: { organization_id: t.orgId },
            customer: "cus_mode",
            subscription: "sub_mode",
          },
        },
      });
    // A live event reaching a deployment with a test key, and the reverse.
    const live = eventFor(true);
    const res = await endpoint(deps, "test")(live, { "stripe-signature": await signed(live) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "livemode_mismatch" });
    const test = eventFor(false);
    const res2 = await endpoint(deps, "live")(test, { "stripe-signature": await signed(test) });
    expect(res2.status).toBe(400);
    expect(await row(t.orgId)).toMatchObject({ plan: "free" });
    // Nothing was recorded, so a correctly routed delivery is still processed.
    expect(
      await db
        .select()
        .from(schema.stripeEvents)
        .where(eq(schema.stripeEvents.id, `evt_mode_true_${t.orgId.slice(0, 8)}`)),
    ).toEqual([]);
    const ok = await endpoint(deps, "live")(live, { "stripe-signature": await signed(live) });
    expect(await ok.json()).toEqual({ received: true, outcome: "applied" });
  });

  it("answers 500 when handling fails, so Stripe retries", async () => {
    const t = await team();
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: t.orgId, stripeCustomerId: "cus_fail" });
    const { deps } = fakeGateway();
    const event = JSON.stringify({
      id: `evt_fail_${t.orgId.slice(0, 8)}`,
      object: "event",
      type: "customer.subscription.updated",
      livemode: false,
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: "sub_unknown" } },
    });
    const res = await endpoint(deps)(event, { "stripe-signature": await signed(event) });
    expect(res.status).toBe(500);
  });

  it("ignores events it does not use", async () => {
    const { deps } = fakeGateway();
    const event = JSON.stringify({
      id: `evt_ignored_${Date.now()}`,
      object: "event",
      type: "charge.succeeded",
      livemode: false,
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: "ch_1" } },
    });
    const res = await endpoint(deps)(event, { "stripe-signature": await signed(event) });
    expect(await res.json()).toEqual({ received: true, outcome: "ignored" });
  });
});

describe("a paid plan that ends for non-payment (N7)", () => {
  const failedAt = new Date("2026-12-10T10:00:00Z");
  const endedAt = new Date(failedAt.getTime() + 12 * DAY);

  async function endedUnpaid() {
    const t = await team();
    for (const [name, bytes] of [
      ["handbook", 60_000_000],
      ["wiki", 90_000_000],
    ] as const) {
      await db.insert(schema.libraries).values({
        organizationId: t.orgId,
        name,
        sourceType: "github",
        sourceConfig: { repo: "a/b" },
        embeddingProvider: "fake",
        embeddingModel: "fake",
        storedBytes: bytes,
        createdAt: new Date(failedAt.getTime() - (name === "handbook" ? 20 : 19) * DAY),
      });
    }
    await db.insert(schema.subscriptions).values({
      organizationId: t.orgId,
      plan: "free",
      state: "canceled",
      stripeCustomerId: `cus_np_${t.orgId.slice(0, 8)}`,
      stripeSubscriptionId: `sub_np_${t.orgId.slice(0, 8)}`,
      paymentFailedAt: failedAt,
      endedForNonpaymentAt: endedAt,
    });
    return t;
  }

  it("emails each owner once, with the libraries over the free plan and the dates", async () => {
    const t = await endedUnpaid();
    const sent: Array<{ to: string; subject: string; text: string }> = [];
    const send = async (m: { to: string; subject: string; text: string }) => {
      sent.push(m);
    };
    await sendNonPaymentNotices(db, { send, webUrl: "http://web.test" });
    const mine = sent.filter((m) => m.to === t.owner.email);
    expect(mine).toHaveLength(1);
    // Only owners: the admin and the member of the organization get nothing.
    const [org] = await db
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, t.orgId));
    const nameLine = `Organization name: "${neutralizeUntrustedName(org!.name)}"`;
    expect(sent.filter((m) => m.text.includes(nameLine)).map((m) => m.to)).toEqual([t.owner.email]);
    // N5 (issue #277 review, L1): the subject is fixed; names are quoted and labelled.
    expect(mine[0]!.subject).toBe(NONPAYMENT_SUBJECT);
    expect(mine[0]!.subject).not.toContain(org!.name);
    expect(mine[0]!.text).toContain(
      "(The name was typed by an owner or admin of the organization; Shoko does not check it.)",
    );
    expect(mine[0]!.text).toContain('- "wiki"');
    expect(mine[0]!.text).not.toContain("handbook");
    expect(mine[0]!.text).toContain(
      "They stop being searchable on 24 December 2026 and are deleted on 9 January 2027.",
    );
    expect(mine[0]!.text).toContain(
      "upgrade again in Settings, Billing before then: http://web.test/app/settings/billing",
    );
    // Once.
    sent.length = 0;
    await sendNonPaymentNotices(db, { send, webUrl: "http://web.test" });
    expect(sent.filter((m) => m.to === t.owner.email)).toEqual([]);
  });

  it("answers 500 when the email cannot go out, and sends it on Stripe's retry", async () => {
    const t = await endedUnpaid();
    const { deps } = fakeGateway();
    const gw = createBillingGateway({
      secretKey: "sk_test_fixture",
      priceId: "price_fixture",
      webhookSecret: WEBHOOK_SECRET,
      meterEventName: "shoko_gb_days",
      portalConfigurationId: null,
      automaticTax: false,
      mode: "test",
    });
    let failing = true;
    const sent: string[] = [];
    const post = (body: string, signature: string) =>
      handleWebhookRequest(
        new Request("http://web.test/api/stripe/webhook", {
          method: "POST",
          body,
          headers: { "stripe-signature": signature },
        }),
        {
          db,
          verify: (b, s) => gw.verifyWebhook(b, s),
          deps,
          logger: silent,
          afterEvent: async () => {
            await sendNonPaymentNotices(db, {
              send: async (m) => {
                if (failing) throw new Error("resend is down");
                sent.push(m.to);
              },
              webUrl: "http://web.test",
            });
          },
        },
      );
    const event = JSON.stringify({
      id: `evt_np_${t.orgId.slice(0, 8)}`,
      object: "event",
      type: "charge.failed",
      livemode: false,
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: "ch_np" } },
    });
    const sig = await Stripe.webhooks.generateTestHeaderStringAsync({
      payload: event,
      secret: WEBHOOK_SECRET,
    });
    expect((await post(event, sig)).status).toBe(500);
    expect((await row(t.orgId))!.nonpaymentNoticeSentAt).toBeNull();
    failing = false;
    const retry = await post(event, sig);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ received: true, outcome: "duplicate_event" });
    expect(sent).toContain(t.owner.email);
    expect((await row(t.orgId))!.nonpaymentNoticeSentAt).not.toBeNull();
  });

  it("shows the dates on Billing and as a banner, before and after they pass", async () => {
    const t = await endedUnpaid();
    const before = await billingSummary(t.asMember, new Date(failedAt.getTime() + 13 * DAY));
    const notice = before.notices.find((n) => n.title.includes("payment failed"))!;
    expect(notice.tone).toBe("error");
    // The member has no grant: the count, but no names (L4).
    expect(notice.body).toBe(
      "1 library over the free plan stops being searchable on 24 December and is deleted on 9 January. Upgrade again before then to keep it, or delete libraries until the rest fits in the free plan.",
    );
    const after = await billingSummary(t.asOwner, new Date(failedAt.getTime() + 15 * DAY));
    expect(after.notices.find((n) => n.title.includes("payment failed"))!.body).toMatch(
      /^1 library over the free plan \(wiki\) is no longer searchable and is deleted on 9 January\./,
    );
  });

  it("warns about the steps while a payment is only failing", async () => {
    const t = await team();
    await db.insert(schema.subscriptions).values({
      organizationId: t.orgId,
      plan: "paid",
      state: "past_due",
      stripeCustomerId: `cus_pd_${t.orgId.slice(0, 8)}`,
      stripeSubscriptionId: `sub_pd_${t.orgId.slice(0, 8)}`,
      pastDueSince: failedAt,
      paymentFailedAt: failedAt,
    });
    const s = await billingSummary(t.asOwner, new Date(failedAt.getTime() + 2 * DAY));
    expect(s.notices.find((n) => n.title === "Payment failed.")!.body).toMatch(
      /If it stays unpaid and the paid plan ends, libraries over the free plan stop being searchable on 24 December and are deleted on 9 January\./,
    );
  });
});

describe("deleting a paid organization or account cancels the subscription (N8)", () => {
  async function paidTeam(status: Stripe.Subscription.Status = "active") {
    const t = await team();
    const subId = `sub_del_${t.orgId.slice(0, 8)}`;
    await db.insert(schema.subscriptions).values({
      organizationId: t.orgId,
      plan: status === "active" ? "paid" : "free",
      state: status === "active" ? "active" : "canceled",
      stripeStatus: status,
      stripeCustomerId: `cus_del_${t.orgId.slice(0, 8)}`,
      stripeSubscriptionId: subId,
      paidSince: new Date(Date.now() - 3 * DAY),
      currentPeriodStart: new Date(Date.now() - 3 * DAY),
      currentPeriodEnd: new Date(Date.now() + 27 * DAY),
    });
    await db.insert(schema.libraries).values({
      organizationId: t.orgId,
      name: "docs",
      sourceType: "github",
      sourceConfig: { repo: "a/b" },
      embeddingProvider: "fake",
      embeddingModel: "fake",
      storedBytes: 2_000_000_000,
    });
    return { ...t, subId };
  }

  const deletionRequested = async (orgId: string) => {
    const [s] = await db
      .select({ at: schema.organizationStates.deletionRequestedAt })
      .from(schema.organizationStates)
      .where(eq(schema.organizationStates.organizationId, orgId));
    return s?.at ?? null;
  };
  const libraryStatuses = async (orgId: string) =>
    (
      await db
        .select({ status: schema.libraries.status })
        .from(schema.libraries)
        .where(eq(schema.libraries.organizationId, orgId))
    ).map((l) => l.status);

  it("cancels now, after reporting the usage so far, then deletes", async () => {
    const t = await paidTeam();
    await deleteOrganization(t.asOwner, "Owner");
    expect(t.stripe.gateway.cancelSubscriptionNow).toHaveBeenCalledWith(t.subId);
    // Today's usage up to the deletion went to the meter first (I-7): 2 GB, part of a day.
    const today = t.stripe.meterEvents.find((e) =>
      e.identifier.endsWith(new Date().toISOString().slice(0, 10)),
    );
    expect(today?.customerId).toBe(`cus_del_${t.orgId.slice(0, 8)}`);
    expect(Number(today!.value)).toBeGreaterThan(0);
    expect(Number(today!.value)).toBeLessThanOrEqual(2);
    expect(await deletionRequested(t.orgId)).not.toBeNull();
    expect(await libraryStatuses(t.orgId)).toEqual(["deleting"]);
  });

  it("refuses with a clear message and changes nothing when Stripe fails", async () => {
    const t = await paidTeam();
    t.stripe.gateway.cancelSubscriptionNow.mockRejectedValueOnce(new Error("stripe is down"));
    await expect(deleteOrganization(t.asOwner, "Owner")).rejects.toThrow(
      "Stripe could not cancel the paid plan of Owner, so nothing was deleted. Try again in a few minutes.",
    );
    expect(await deletionRequested(t.orgId)).toBeNull();
    expect((await libraryStatuses(t.orgId)).includes("deleting")).toBe(false);
    expect(
      await db.select().from(schema.members).where(eq(schema.members.organizationId, t.orgId)),
    ).toHaveLength(3);
    // Without Stripe configured at all, a paid organization cannot be deleted either.
    await expect(deleteOrganization(t.plain.owner, "Owner")).rejects.toThrow(
      /Stripe could not cancel the paid plan/,
    );
    expect(await deletionRequested(t.orgId)).toBeNull();
  });

  it("does not call Stripe for a free organization or a subscription that already ended", async () => {
    const free = await team();
    await deleteOrganization(free.asOwner, "Owner");
    expect(free.stripe.gateway.cancelSubscriptionNow).not.toHaveBeenCalled();
    const ended = await paidTeam("canceled");
    await deleteOrganization(ended.asOwner, "Owner");
    expect(ended.stripe.gateway.cancelSubscriptionNow).not.toHaveBeenCalled();
    expect(await deletionRequested(ended.orgId)).not.toBeNull();
  });

  it("cancels before deleting an account, and deletes nothing when it cannot", async () => {
    const solo = await signUp("Solo");
    const stripe = fakeGateway();
    const subId = `sub_acct_${solo.organizationId.slice(0, 8)}`;
    await db.insert(schema.subscriptions).values({
      organizationId: solo.organizationId,
      plan: "paid",
      state: "active",
      stripeStatus: "active",
      stripeCustomerId: `cus_acct_${solo.organizationId.slice(0, 8)}`,
      stripeSubscriptionId: subId,
      paidSince: new Date(Date.now() - DAY),
    });
    const ctx = { ...ctxFor(solo), config: stripeConfig, billing: stripe.gateway };
    stripe.gateway.cancelSubscriptionNow.mockRejectedValueOnce(new Error("timeout"));
    await expect(deleteAccount(ctx, solo.email)).rejects.toThrow(/nothing was deleted/);
    expect(
      await db.select().from(schema.users).where(eq(schema.users.id, solo.userId)),
    ).toHaveLength(1);
    expect(await deletionRequested(solo.organizationId)).toBeNull();
    await deleteAccount(ctx, solo.email);
    expect(stripe.gateway.cancelSubscriptionNow).toHaveBeenLastCalledWith(subId);
    expect(await db.select().from(schema.users).where(eq(schema.users.id, solo.userId))).toEqual(
      [],
    );
  });
});
