import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  DEFAULT_SPEND_CEILING_CENTS,
  SUSPENDED_MESSAGE,
  billingThresholdCents,
  ceilingTier,
  countPaidUsageInvoices,
  creditTier,
  effectiveCeilingCents,
  handleStripeEvent,
  loadBillingState,
  loadOrgLimits,
} from "../src/index";
import {
  checkoutCompleted,
  fakeEvent,
  fakeInvoice,
  fakeStripeApi,
  fakeSubscription,
  invoiceFor,
  subscriptionOf,
} from "./support";

let t: Awaited<ReturnType<typeof setupTestDatabase>>;
beforeAll(async () => {
  t = await setupTestDatabase();
});
afterAll(async () => t.close());
beforeEach(async () => t.truncateAll());

const DAY = 24 * 60 * 60_000;

async function paidOrg() {
  const org = await fixtures(t.db).organization();
  const api = fakeStripeApi();
  api.subscriptions.set(
    "sub_1",
    fakeSubscription({ id: "sub_1", customer: "cus_1", status: "active", organizationId: org.id }),
  );
  // Shoko creates the customer before Checkout.
  await t.db
    .insert(schema.subscriptions)
    .values({ organizationId: org.id, stripeCustomerId: "cus_1" });
  const r = await handleStripeEvent(
    t.db,
    fakeEvent(
      "checkout.session.completed",
      checkoutCompleted({ organizationId: org.id, customer: "cus_1", subscription: "sub_1" }),
    ),
    api.deps,
  );
  expect(r).toEqual({ outcome: "applied", organizationId: org.id });
  return { org, api };
}

/** The spending limit in force, in dollars: the owner's, capped by the tier (N7, F5). */
async function ceilingInForce(organizationId: string): Promise<string> {
  const row = await subscriptionOf(t.db, organizationId);
  const tier = await creditTier(t.db, organizationId, row ?? null);
  return (effectiveCeilingCents(row?.spendCeilingCents ?? null, tier) / 100).toFixed(2);
}

describe("Stripe webhook handling", () => {
  it("marks the organization paid on checkout completion, with the default spending limit", async () => {
    const { org } = await paidOrg();
    const row = await subscriptionOf(t.db, org.id);
    expect(row).toMatchObject({
      plan: "paid",
      state: "active",
      stripeStatus: "active",
      stripeCustomerId: "cus_1",
      stripeSubscriptionId: "sub_1",
      spendCeilingCents: DEFAULT_SPEND_CEILING_CENTS,
      cancelAtPeriodEnd: false,
      pastDueSince: null,
    });
    expect(row!.paidSince?.toISOString()).toBe("2026-11-10T09:30:00.000Z");
    expect(row!.currentPeriodEnd?.toISOString()).toBe("2026-12-10T09:30:00.000Z");
  });

  it("brings libraries forward so the upgrade takes effect at once", async () => {
    const org = await fixtures(t.db).organization();
    const lib = await fixtures(t.db).library(org.id);
    await t.db
      .update(schema.libraries)
      .set({ nextSyncAt: new Date(Date.now() + 20 * 3600_000) })
      .where(eq(schema.libraries.id, lib.id));
    const api = fakeStripeApi();
    api.subscriptions.set(
      "sub_9",
      fakeSubscription({ id: "sub_9", customer: "cus_9", status: "active" }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent(
        "checkout.session.completed",
        checkoutCompleted({ organizationId: org.id, customer: "cus_9", subscription: "sub_9" }),
      ),
      api.deps,
    );
    const [l] = await t.db.select().from(schema.libraries).where(eq(schema.libraries.id, lib.id));
    expect(l!.nextSyncAt!.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("is idempotent by event id", async () => {
    const { org, api } = await paidOrg();
    const e = fakeEvent("customer.subscription.updated", { id: "sub_1" }, { id: "evt_same" });
    expect((await handleStripeEvent(t.db, e, api.deps)).outcome).toBe("applied");
    const before = api.calls.retrieve;
    expect(await handleStripeEvent(t.db, e, api.deps)).toEqual({ outcome: "duplicate_event" });
    expect(api.calls.retrieve).toBe(before);
    const rows = await t.db
      .select()
      .from(schema.stripeEvents)
      .where(eq(schema.stripeEvents.id, "evt_same"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ outcome: "applied", organizationId: org.id });
  });

  it("handles concurrent duplicate deliveries once", async () => {
    const { api } = await paidOrg();
    const e = fakeEvent("customer.subscription.updated", { id: "sub_1" }, { id: "evt_race" });
    const results = await Promise.all([
      handleStripeEvent(t.db, e, api.deps),
      handleStripeEvent(t.db, e, api.deps),
      handleStripeEvent(t.db, e, api.deps),
    ]);
    expect(results.map((r) => r.outcome).sort()).toEqual([
      "applied",
      "duplicate_event",
      "duplicate_event",
    ]);
  });

  it("rolls back a failed event so Stripe's retry is processed", async () => {
    const { org, api } = await paidOrg();
    const e = fakeEvent("customer.subscription.updated", { id: "sub_missing" }, { id: "evt_fail" });
    await expect(handleStripeEvent(t.db, e, api.deps)).rejects.toThrow(/no such subscription/);
    const rows = await t.db
      .select()
      .from(schema.stripeEvents)
      .where(eq(schema.stripeEvents.id, "evt_fail"));
    expect(rows).toHaveLength(0);
    api.subscriptions.set(
      "sub_missing",
      fakeSubscription({ id: "sub_missing", customer: "cus_1", status: "active" }),
    );
    // Same customer, different subscription while sub_1 pays: the duplicate is cancelled.
    expect(await handleStripeEvent(t.db, e, api.deps)).toEqual({
      outcome: "duplicate_subscription",
      organizationId: org.id,
    });
    expect(api.calls.cancelled).toEqual(["sub_missing"]);
  });

  it("is not moved back by events that arrive late or out of order", async () => {
    const { org, api } = await paidOrg();
    // Stripe's current state: cancelled. The deletion event arrives first...
    api.subscriptions.set(
      "sub_1",
      fakeSubscription({ id: "sub_1", customer: "cus_1", status: "canceled" }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent(
        "customer.subscription.deleted",
        { id: "sub_1" },
        { created: new Date(Date.now()) },
      ),
      api.deps,
    );
    // ...then an older "updated: active" and an older "invoice.paid" are delivered late.
    await handleStripeEvent(
      t.db,
      fakeEvent(
        "customer.subscription.updated",
        { id: "sub_1", status: "active" },
        { created: new Date(Date.now() - 3600_000) },
      ),
      api.deps,
    );
    await handleStripeEvent(
      t.db,
      fakeEvent("invoice.paid", invoiceFor("sub_1"), { created: new Date(Date.now() - 7200_000) }),
      api.deps,
    );
    expect(await subscriptionOf(t.db, org.id)).toMatchObject({ plan: "free", state: "canceled" });
  });

  it("applies a subscription event that arrives before checkout completion", async () => {
    const org = await fixtures(t.db).organization();
    await t.db
      .insert(schema.subscriptions)
      .values({ organizationId: org.id, stripeCustomerId: "cus_7" });
    const api = fakeStripeApi();
    api.subscriptions.set(
      "sub_7",
      fakeSubscription({ id: "sub_7", customer: "cus_7", status: "active" }),
    );
    expect(
      await handleStripeEvent(
        t.db,
        fakeEvent("customer.subscription.created", { id: "sub_7" }),
        api.deps,
      ),
    ).toEqual({ outcome: "applied", organizationId: org.id });
    expect(
      await handleStripeEvent(
        t.db,
        fakeEvent(
          "checkout.session.completed",
          checkoutCompleted({ organizationId: org.id, customer: "cus_7", subscription: "sub_7" }),
        ),
        api.deps,
      ),
    ).toEqual({ outcome: "applied", organizationId: org.id });
    expect(await subscriptionOf(t.db, org.id)).toMatchObject({
      plan: "paid",
      stripeSubscriptionId: "sub_7",
    });
  });

  it("starts the grace period on a failed payment and ends it when paid", async () => {
    const { org, api } = await paidOrg();
    api.subscriptions.set(
      "sub_1",
      fakeSubscription({ id: "sub_1", customer: "cus_1", status: "past_due" }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent("invoice.payment_failed", invoiceFor("sub_1")),
      api.deps,
    );
    const row = await subscriptionOf(t.db, org.id);
    expect(row).toMatchObject({ plan: "paid", state: "past_due" });
    const since = row!.pastDueSince!;
    // A second failure keeps the first date.
    await handleStripeEvent(
      t.db,
      fakeEvent("invoice.payment_failed", invoiceFor("sub_1")),
      api.deps,
    );
    expect((await subscriptionOf(t.db, org.id))!.pastDueSince).toEqual(since);

    const lib = await fixtures(t.db).library(org.id);
    const within = await loadBillingState(t.db, org.id, new Date(since.getTime() + 6 * DAY));
    expect(within).toMatchObject({ plan: "paid", syncSuspended: false });
    expect(
      (await loadOrgLimits(t.db, org.id, lib.id, new Date(since.getTime() + 6 * DAY))).blocked,
    ).toBeNull();
    const after = new Date(since.getTime() + 7 * DAY + 1000);
    expect((await loadBillingState(t.db, org.id, after)).syncSuspended).toBe(true);
    expect((await loadOrgLimits(t.db, org.id, lib.id, after)).blocked).toBe(SUSPENDED_MESSAGE);

    api.subscriptions.set(
      "sub_1",
      fakeSubscription({ id: "sub_1", customer: "cus_1", status: "active" }),
    );
    await handleStripeEvent(t.db, fakeEvent("invoice.paid", invoiceFor("sub_1")), api.deps);
    expect(await subscriptionOf(t.db, org.id)).toMatchObject({
      state: "active",
      pastDueSince: null,
    });
  });

  it("records a cancellation at period end, then returns the organization to free", async () => {
    const { org, api } = await paidOrg();
    const end = new Date("2026-12-10T09:30:00Z");
    api.subscriptions.set(
      "sub_1",
      fakeSubscription({
        id: "sub_1",
        customer: "cus_1",
        status: "active",
        cancelAtPeriodEnd: true,
        cancelAt: end,
      }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent("customer.subscription.updated", { id: "sub_1" }),
      api.deps,
    );
    expect(await subscriptionOf(t.db, org.id)).toMatchObject({
      plan: "paid",
      cancelAtPeriodEnd: true,
      cancelAt: end,
    });

    // Four libraries, 300 MB in all, then the period ends.
    const f = fixtures(t.db);
    const libs = [];
    for (let i = 0; i < 4; i++) {
      const l = await f.library(org.id, `lib-${i}`);
      await t.db
        .update(schema.libraries)
        .set({ storedBytes: 75_000_000, createdAt: new Date(Date.now() - (10 - i) * 1000) })
        .where(eq(schema.libraries.id, l.id));
      libs.push(l);
    }
    api.subscriptions.set(
      "sub_1",
      fakeSubscription({ id: "sub_1", customer: "cus_1", status: "canceled" }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent("customer.subscription.deleted", { id: "sub_1" }),
      api.deps,
    );
    const row = await subscriptionOf(t.db, org.id);
    expect(row).toMatchObject({ plan: "free", state: "canceled", cancelAtPeriodEnd: false });
    // The customer stays linked for a later upgrade; nothing is deleted.
    expect(row!.stripeCustomerId).toBe("cus_1");
    expect(
      await t.db.select().from(schema.libraries).where(eq(schema.libraries.organizationId, org.id)),
    ).toHaveLength(4);

    // Over 100 MB on the free plan: the three oldest libraries keep syncing (deletions and
    // changes that do not grow are applied, nothing is added); the fourth is over the count.
    const oldest = await loadOrgLimits(t.db, org.id, libs[0]!.id);
    expect(oldest.blocked).toBeNull();
    expect(oldest).toMatchObject({ plan: "free", maxOrgBytes: 100_000_000 });
    expect(oldest.otherLibrariesBytes).toBe(225_000_000);
    expect(oldest.capMessage(2)).toMatch(/did not add 2 new or grown documents/);
    expect((await loadOrgLimits(t.db, org.id, libs[3]!.id)).blocked).toMatch(/3 libraries/);
    // Deleting two libraries frees the count and the space: the oldest has room again.
    await t.db.delete(schema.libraries).where(eq(schema.libraries.id, libs[2]!.id));
    await t.db.delete(schema.libraries).where(eq(schema.libraries.id, libs[3]!.id));
    await t.db
      .update(schema.libraries)
      .set({ storedBytes: 20_000_000 })
      .where(eq(schema.libraries.id, libs[1]!.id));
    const after = await loadOrgLimits(t.db, org.id, libs[0]!.id);
    expect(after.blocked).toBeNull();
    expect(after.otherLibrariesBytes).toBe(20_000_000);
  });

  it("adopts a new subscription after an earlier one ended", async () => {
    const { org, api } = await paidOrg();
    api.subscriptions.set(
      "sub_1",
      fakeSubscription({ id: "sub_1", customer: "cus_1", status: "canceled" }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent("customer.subscription.deleted", { id: "sub_1" }),
      api.deps,
    );
    api.subscriptions.set(
      "sub_2",
      fakeSubscription({
        id: "sub_2",
        customer: "cus_1",
        status: "active",
        start: new Date("2026-12-20T00:00:00Z"),
      }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent(
        "checkout.session.completed",
        checkoutCompleted({ organizationId: org.id, customer: "cus_1", subscription: "sub_2" }),
      ),
      api.deps,
    );
    const row = await subscriptionOf(t.db, org.id);
    expect(row).toMatchObject({ plan: "paid", stripeSubscriptionId: "sub_2" });
    expect(row!.paidSince?.toISOString()).toBe("2026-12-20T00:00:00.000Z");
    // A late event about the old subscription changes nothing.
    expect(
      (
        await handleStripeEvent(
          t.db,
          fakeEvent("customer.subscription.updated", { id: "sub_1" }),
          api.deps,
        )
      ).outcome,
    ).toBe("other_subscription");
    expect(await subscriptionOf(t.db, org.id)).toMatchObject({
      plan: "paid",
      stripeSubscriptionId: "sub_2",
    });
  });

  it("refuses a Checkout session for another organization's customer", async () => {
    const { api } = await paidOrg();
    const other = await fixtures(t.db).organization();
    await t.db
      .insert(schema.subscriptions)
      .values({ organizationId: other.id, stripeCustomerId: "cus_other" });
    expect(
      await handleStripeEvent(
        t.db,
        fakeEvent(
          "checkout.session.completed",
          checkoutCompleted({ organizationId: other.id, customer: "cus_1", subscription: "sub_1" }),
        ),
        api.deps,
      ),
    ).toEqual({ outcome: "customer_mismatch", organizationId: other.id });
    expect(await subscriptionOf(t.db, other.id)).toMatchObject({
      plan: "free",
      stripeSubscriptionId: null,
    });
  });

  it("ignores events it does not handle and subscriptions of no known organization", async () => {
    const api = fakeStripeApi();
    expect(
      await handleStripeEvent(t.db, fakeEvent("customer.created", { id: "cus_x" }), api.deps),
    ).toEqual({ outcome: "ignored" });
    expect(
      await handleStripeEvent(
        t.db,
        fakeEvent("checkout.session.completed", { mode: "payment" }),
        api.deps,
      ),
    ).toEqual({ outcome: "ignored" });
    expect(
      await handleStripeEvent(
        t.db,
        fakeEvent("invoice.paid", { id: "in_1", parent: null }),
        api.deps,
      ),
    ).toEqual({ outcome: "ignored" });
    api.subscriptions.set(
      "sub_x",
      fakeSubscription({ id: "sub_x", customer: "cus_x", status: "active" }),
    );
    expect(
      await handleStripeEvent(
        t.db,
        fakeEvent("customer.subscription.created", { id: "sub_x" }),
        api.deps,
      ),
    ).toEqual({ outcome: "unknown_organization" });
    expect(await t.db.select().from(schema.subscriptions)).toHaveLength(0);
  });
});

describe("credit control: spending-limit tiers and billing thresholds (N7)", () => {
  const paidEvent = (invoiceId: string, subscription = "sub_1") =>
    fakeEvent("invoice.paid", { ...invoiceFor(subscription), id: invoiceId });

  it("counts paid invoices that collected usage, once each, and raises the tier", async () => {
    const { org, api } = await paidOrg();
    const f = fixtures(t.db);
    const lib = await f.library(org.id);
    // The owner asks for $1,000; a new paid organization gets at most $50.
    await t.db
      .update(schema.subscriptions)
      .set({ spendCeilingCents: 100_000 })
      .where(eq(schema.subscriptions.organizationId, org.id));
    const ceiling = () => ceilingInForce(org.id);
    expect(await ceiling()).toBe("50.00");
    expect((await loadOrgLimits(t.db, org.id, lib.id)).capMessage(1)).toMatch(
      /Until its first monthly invoice is paid, a new paid organization's limit is at most \$50 and stops growth/,
    );

    // The Checkout invoice carries only the $5 paid in advance: it does not count.
    api.invoices.set(
      "in_create",
      fakeInvoice({
        id: "in_create",
        subscription: "sub_1",
        customer: "cus_1",
        billingReason: "subscription_create",
        amountPaid: 500,
      }),
    );
    await handleStripeEvent(t.db, paidEvent("in_create"), api.deps);
    // Neither does an open invoice, a $0 one, or another customer's.
    api.invoices.set(
      "in_open",
      fakeInvoice({ id: "in_open", subscription: "sub_1", customer: "cus_1", status: "open" }),
    );
    api.invoices.set(
      "in_zero",
      fakeInvoice({ id: "in_zero", subscription: "sub_1", customer: "cus_1", amountPaid: 0 }),
    );
    api.invoices.set(
      "in_other",
      fakeInvoice({ id: "in_other", subscription: "sub_1", customer: "cus_other" }),
    );
    for (const id of ["in_open", "in_zero", "in_other"]) {
      await handleStripeEvent(t.db, paidEvent(id), api.deps);
    }
    expect(await countPaidUsageInvoices(t.db, org.id)).toBe(0);
    expect(await ceiling()).toBe("50.00");

    // The first renewal (next $5 in advance + last month's usage) is paid: $500.
    api.invoices.set(
      "in_cycle_1",
      fakeInvoice({ id: "in_cycle_1", subscription: "sub_1", customer: "cus_1" }),
    );
    await handleStripeEvent(t.db, paidEvent("in_cycle_1"), api.deps);
    // The same invoice again (a second event for it) counts once.
    await handleStripeEvent(t.db, paidEvent("in_cycle_1"), api.deps);
    expect(await countPaidUsageInvoices(t.db, org.id)).toBe(1);
    expect(await ceiling()).toBe("500.00");
    // #201: the hold has ended, so the limit no longer stops growth.
    expect((await loadOrgLimits(t.db, org.id, lib.id)).maxOrgBytes).toBeNull();

    for (const id of ["in_threshold", "in_cycle_2"]) {
      api.invoices.set(
        id,
        fakeInvoice({
          id,
          subscription: "sub_1",
          customer: "cus_1",
          billingReason: id === "in_threshold" ? "subscription_threshold" : "subscription_cycle",
        }),
      );
      await handleStripeEvent(t.db, paidEvent(id), api.deps);
    }
    expect(await countPaidUsageInvoices(t.db, org.id)).toBe(3);
    // Third paid invoice: the owner's own $1,000 applies.
    expect(await ceiling()).toBe("1000.00");
    expect((await loadOrgLimits(t.db, org.id, lib.id)).maxOrgBytes).toBeNull();
  });

  it("caps a paid organization without an owner limit at the tier too", async () => {
    const { org } = await paidOrg();
    await t.db
      .update(schema.subscriptions)
      .set({ spendCeilingCents: null })
      .where(eq(schema.subscriptions.organizationId, org.id));
    const lib = await fixtures(t.db).library(org.id);
    const limits = await loadOrgLimits(t.db, org.id, lib.id);
    expect(limits.maxOrgBytes).not.toBeNull();
    expect(limits.capMessage(1)).toMatch(/spending limit of \$50\.00/);
  });

  it("sets Stripe's billing threshold to the tier, and only when it changes", async () => {
    const { org, api } = await paidOrg();
    // Checkout completion set $50 (tier 1).
    expect(api.calls.thresholds).toEqual([{ subscription: "sub_1", amountCents: 5_000 }]);
    await handleStripeEvent(
      t.db,
      fakeEvent("customer.subscription.updated", { id: "sub_1" }),
      api.deps,
    );
    expect(api.calls.thresholds).toHaveLength(1);
    api.invoices.set(
      "in_c1",
      fakeInvoice({ id: "in_c1", subscription: "sub_1", customer: "cus_1" }),
    );
    await handleStripeEvent(t.db, paidEvent("in_c1"), api.deps);
    expect(api.calls.thresholds.at(-1)).toEqual({ subscription: "sub_1", amountCents: 50_000 });
    // At the top tier the threshold stays $500: an established organization with a high
    // limit is still invoiced every $500 of usage.
    expect(billingThresholdCents(3)).toBe(50_000);
    expect(billingThresholdCents(10)).toBe(50_000);
    // A free organization gets no threshold call.
    api.subscriptions.set(
      "sub_1",
      fakeSubscription({ id: "sub_1", customer: "cus_1", status: "canceled" }),
    );
    const before = api.calls.thresholds.length;
    await handleStripeEvent(
      t.db,
      fakeEvent("customer.subscription.deleted", { id: "sub_1" }),
      api.deps,
    );
    expect(api.calls.thresholds).toHaveLength(before);
    expect((await subscriptionOf(t.db, org.id))!.plan).toBe("free");
  });

  it("still applies the plan when Stripe refuses the billing threshold", async () => {
    const org = await fixtures(t.db).organization();
    const api = fakeStripeApi();
    api.subscriptions.set(
      "sub_t",
      fakeSubscription({ id: "sub_t", customer: "cus_t", status: "active" }),
    );
    const deps = {
      ...api.deps,
      setBillingThreshold: async () => {
        throw new Error("stripe said no");
      },
    };
    const r = await handleStripeEvent(
      t.db,
      fakeEvent(
        "checkout.session.completed",
        checkoutCompleted({ organizationId: org.id, customer: "cus_t", subscription: "sub_t" }),
      ),
      deps,
    );
    expect(r.outcome).toBe("applied");
    expect((await subscriptionOf(t.db, org.id))!.plan).toBe("paid");
  });

  // Security review F5, confirmed in Stripe test mode on 2026-11-22 (kb/infra.md, "Verified
  // in Stripe test mode"): renewals that carried only the next $5 counted as usage invoices.
  it("counts only invoices paid in full whose usage line collected money (F5)", async () => {
    const { org, api } = await paidOrg();
    const invoices = {
      // A renewal with usage under the 30 included GB-days: only the next $5 in advance.
      in_five_only: { usageCents: 0 },
      // Partly paid (Stripe reports `paid` only when nothing remains, but be strict).
      in_partial: { amountRemaining: 100 },
      // Paid from the customer's credit balance: no money collected.
      in_credit: { amountPaid: 0 },
    } as const;
    for (const [id, extra] of Object.entries(invoices)) {
      api.invoices.set(id, fakeInvoice({ id, subscription: "sub_1", customer: "cus_1", ...extra }));
      await handleStripeEvent(t.db, paidEvent(id), api.deps);
    }
    expect(await countPaidUsageInvoices(t.db, org.id)).toBe(0);
    // Usage billed in arrears and paid: counts.
    api.invoices.set(
      "in_usage",
      fakeInvoice({ id: "in_usage", subscription: "sub_1", customer: "cus_1", usageCents: 264 }),
    );
    await handleStripeEvent(t.db, paidEvent("in_usage"), api.deps);
    expect(await countPaidUsageInvoices(t.db, org.id)).toBe(1);
  });

  it("starts the payment history again after an ending for non-payment (F5)", async () => {
    const { org, api } = await paidOrg();
    const lib = await fixtures(t.db).library(org.id);
    await t.db
      .update(schema.subscriptions)
      .set({ spendCeilingCents: 100_000 })
      .where(eq(schema.subscriptions.organizationId, org.id));
    const longAgo = new Date(Date.now() - 120 * DAY);
    for (const n of [1, 2, 3]) {
      const id = `in_old_${n}`;
      api.invoices.set(
        id,
        fakeInvoice({
          id,
          subscription: "sub_1",
          customer: "cus_1",
          paidAt: new Date(longAgo.getTime() + n * 30 * DAY),
        }),
      );
      await handleStripeEvent(t.db, paidEvent(id), api.deps);
    }
    expect(await countPaidUsageInvoices(t.db, org.id)).toBe(3);
    // The next renewal fails and Stripe gives up: cancelled for non-payment.
    // Stripe times are whole seconds.
    const endedAt = new Date(Math.floor((Date.now() - DAY) / 1000) * 1000);
    api.subscriptions.set(
      "sub_1",
      fakeSubscription({
        id: "sub_1",
        customer: "cus_1",
        status: "canceled",
        cancellationReason: "payment_failed",
        endedAt,
      }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent("customer.subscription.deleted", { id: "sub_1" }),
      api.deps,
    );
    expect((await subscriptionOf(t.db, org.id))!.creditHistorySince).toEqual(endedAt);
    expect(await countPaidUsageInvoices(t.db, org.id)).toBe(0);

    // A new Checkout with a new card: the history does not come back with it.
    api.subscriptions.set(
      "sub_2",
      fakeSubscription({
        id: "sub_2",
        customer: "cus_1",
        status: "active",
        organizationId: org.id,
      }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent(
        "checkout.session.completed",
        checkoutCompleted({ organizationId: org.id, customer: "cus_1", subscription: "sub_2" }),
      ),
      api.deps,
    );
    const row = (await subscriptionOf(t.db, org.id))!;
    expect(row).toMatchObject({
      plan: "paid",
      endedForNonpaymentAt: null,
      creditHistorySince: endedAt,
    });
    expect(await countPaidUsageInvoices(t.db, org.id)).toBe(0);
    expect((await loadOrgLimits(t.db, org.id, lib.id)).capMessage(1)).toMatch(
      /spending limit of \$50\.00/,
    );
    expect(api.calls.thresholds.at(-1)).toEqual({ subscription: "sub_2", amountCents: 5_000 });
    // An old invoice paid late (after the ending) counts again: it collected the money.
    api.invoices.set(
      "in_late",
      fakeInvoice({ id: "in_late", subscription: "sub_1", customer: "cus_1" }),
    );
    await handleStripeEvent(t.db, paidEvent("in_late", "sub_2"), api.deps);
    expect(await countPaidUsageInvoices(t.db, org.id)).toBe(1);
  });

  it("applies the first tier and leaves the threshold alone while past due (F5)", async () => {
    const { org, api } = await paidOrg();
    const lib = await fixtures(t.db).library(org.id);
    await t.db
      .update(schema.subscriptions)
      .set({ spendCeilingCents: 100_000 })
      .where(eq(schema.subscriptions.organizationId, org.id));
    for (const id of ["in_a", "in_b", "in_c"]) {
      api.invoices.set(id, fakeInvoice({ id, subscription: "sub_1", customer: "cus_1" }));
      await handleStripeEvent(t.db, paidEvent(id), api.deps);
    }
    const ceiling = () => ceilingInForce(org.id);
    expect(await ceiling()).toBe("1000.00");
    expect((await loadOrgLimits(t.db, org.id, lib.id)).maxOrgBytes).toBeNull();
    const thresholds = api.calls.thresholds.length;

    api.subscriptions.set(
      "sub_1",
      fakeSubscription({ id: "sub_1", customer: "cus_1", status: "past_due" }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent("invoice.payment_failed", invoiceFor("sub_1")),
      api.deps,
    );
    expect(await ceiling()).toBe("50.00");
    // #201: while a payment is failing the hold is back, so the limit stops growth again.
    const held = await loadOrgLimits(t.db, org.id, lib.id);
    expect(held.maxOrgBytes).not.toBeNull();
    expect(held.capMessage(1)).toMatch(/While a payment is failing/);
    expect(api.calls.thresholds).toHaveLength(thresholds);

    // Paid again: the earned tier is back.
    api.subscriptions.set(
      "sub_1",
      fakeSubscription({ id: "sub_1", customer: "cus_1", status: "active" }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent("customer.subscription.updated", { id: "sub_1" }),
      api.deps,
    );
    expect(await ceiling()).toBe("1000.00");
    expect((await loadOrgLimits(t.db, org.id, lib.id)).maxOrgBytes).toBeNull();
  });

  it("defines the tiers as $50, then $500 after one paid invoice, then the maximum after three", () => {
    expect(ceilingTier(0)).toMatchObject({ maxCents: 5_000, next: { paidInvoices: 1 } });
    expect(ceilingTier(1)).toMatchObject({ maxCents: 50_000, next: { paidInvoices: 3 } });
    expect(ceilingTier(2).maxCents).toBe(50_000);
    expect(ceilingTier(3)).toMatchObject({ maxCents: 10_000_000, next: null });
    expect(effectiveCeilingCents(2_000, 0)).toBe(2_000);
    expect(effectiveCeilingCents(null, 0)).toBe(5_000);
    expect(effectiveCeilingCents(80_000, 1)).toBe(50_000);
  });
});
