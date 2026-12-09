/**
 * The paid path end to end against Stripe **test mode**, with Shoko running in a local
 * stack: `scripts/e2e-stripe-test.sh` (or `pnpm e2e:stripe`). One command, no arguments,
 * about ten minutes. It is the proof a change to `packages/billing` or the Stripe webhook
 * needs before anyone pays real money (kb/dev-guide.md, "Stripe test-mode run").
 *
 *   scripts/e2e-stripe-test.sh              the whole run
 *   scripts/e2e-stripe-test.sh --cleanup    only delete what runs that died left in Stripe
 *   scripts/e2e-stripe-test.sh --help       usage (stripe-e2e/arguments.ts)
 *
 * The test key is named, never passed (stripe-test-key.ts): STRIPE_TEST_KEY_FILE,
 * STRIPE_TEST_KEY_ENV, or the user's `~/.config/shoko/stripe-test-key`. A live key is refused. E2E_KEEP_STACK=1
 * leaves the stack running afterwards for a look (Stripe is cleaned up all the same).
 *
 * What it does, as three scenarios that fail separately:
 *
 * 1. Bank debit (issue #43), in real time because Stripe's test clocks do not collect bank
 *    debits: one subscription whose first debit succeeds a few seconds later and one whose
 *    first debit fails.
 * 2. A new organization upgrades with no Stripe customer yet (the product creates it), pays
 *    in Stripe Checkout, and is deleted from Settings minutes later: the plan is cancelled
 *    with a final invoice.
 * 3. Two new organizations on one Stripe test clock, the apps' clock moved with it: Checkout
 *    with the state arriving by webhook only; a month of usage to the meter and onto the
 *    renewal invoice; the renewal; a failed renewal through the grace period, the ending,
 *    hidden libraries and their deletion; webhook replay, out-of-order and forged
 *    deliveries; cancel at period end and undo; an immediate cancellation; subscribing
 *    again; deleting the organization with a month of usage on its final invoice.
 *
 * Every step checks Shoko's own state (its database, its pages, what `@shoko/billing` and
 * `@shoko/access` answer at the clock's time), not only Stripe's.
 *
 * While paid plans are not on sale (`PAID_PLANS_ON_SALE`, issue #350), nobody can pay in
 * Checkout, so the steps that did instead check that Billing offers no Upgrade and says so,
 * and that the product created no Stripe customer, then start the plan through the API the
 * way Checkout makes it (`subscribeThroughApi`), like a plan bought before Checkout closed.
 * Everything after that, webhooks to deletion, runs unchanged. The server's refusal itself is
 * proven in apps/web/test/billing.test.ts. Reopening brings Checkout back in every step.
 *
 * It creates customers, subscriptions and one test clock, tagged, and deletes them at the
 * end, also when a step fails or the run is interrupted. Stripe keeps what it does not let
 * anyone delete: events, meter events, and the cancelled subscriptions and invoices of the
 * three deleted customers that were on no test clock (scenarios 1 and 2). Exit code 0 only
 * when every required step passed and nothing else of the run is left.
 */
import { eq, sql } from "drizzle-orm";
import { readableLibraryIds } from "@shoko/access";
import { loadBillingState, loadOrgLimits, usageLineCents } from "@shoko/billing";
import { STRIPE_IDS, type Stripe } from "@shoko/billing/stripe";
import { PAID_PLANS_ON_SALE } from "@shoko/config";
import { schema } from "@shoko/db";
import {
  CheckFailed,
  DAY,
  Interrupted,
  HOUR,
  Harness,
  ROOT,
  STALE_AFTER_SECONDS,
  TAG,
  check,
  equal,
  findLeftovers,
  iso,
  mainText,
  near,
  payCheckout,
  standingInventory,
  sweep,
  type Org,
} from "./stripe-e2e/harness";
import { USAGE, cleanupAgeLimit, parseArguments } from "./stripe-e2e/arguments";
import { StripeStackError } from "./stack-stripe";
import { StripeTestKeyError } from "./stripe-test-key";
import type { Page } from "playwright-core";

const out = (line: string) => process.stdout.write(line + "\n");

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

type Status = "ok" | "FAILED" | "expected failure" | "UNEXPECTED PASS" | "not run";

interface StepResult {
  scenario: string;
  name: string;
  status: Status;
  seconds: number;
  notes: string[];
  issue?: number;
  error?: string;
}

const results: StepResult[] = [];
let scenario = "";

class ScenarioStopped extends Error {}
/** The run's harness, for the steps to see an interruption. */
let harness: Harness | null = null;

/**
 * One step: what was done and what Shoko must show afterwards. A failing step stops its
 * scenario. With `knownIssue`, the step states what must be true once that issue is fixed:
 * failing is expected today, and passing fails the run so the mark gets removed.
 */
async function step(
  name: string,
  body: (note: (line: string) => void) => Promise<void>,
  options: { knownIssue?: number } = {},
): Promise<void> {
  const started = Date.now();
  const result: StepResult = { scenario, name, status: "ok", seconds: 0, notes: [] };
  if (options.knownIssue) result.issue = options.knownIssue;
  results.push(result);
  out(`\n  ${name}`);
  const note = (line: string) => {
    result.notes.push(line);
    out(`    ${line}`);
  };
  try {
    harness?.stopIfInterrupted();
    await body(note);
    if (options.knownIssue) result.status = "UNEXPECTED PASS";
  } catch (error) {
    if (error instanceof Interrupted || harness?.interrupted) {
      result.status = "not run";
      result.error = "interrupted";
      throw new Interrupted();
    }
    result.error = error instanceof Error ? error.message : String(error);
    const known = options.knownIssue && error instanceof CheckFailed;
    result.status = known ? "expected failure" : "FAILED";
  } finally {
    result.seconds = (Date.now() - started) / 1000;
  }
  const issue = options.knownIssue ? ` (issue #${options.knownIssue})` : "";
  out(
    `    => ${result.status}${issue} in ${result.seconds.toFixed(1)} s${result.error ? `: ${result.error}` : ""}`,
  );
  if (result.status === "FAILED") throw new ScenarioStopped(name);
}

async function runScenario(name: string, body: () => Promise<void>): Promise<void> {
  scenario = name;
  out(`\n${name}`);
  try {
    await body();
  } catch (error) {
    if (error instanceof ScenarioStopped || error instanceof Interrupted) return;
    results.push({
      scenario,
      name: "(the scenario itself)",
      status: "FAILED",
      seconds: 0,
      notes: [],
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
    out(`  => FAILED: ${String(error)}`);
  }
}

// ---------------------------------------------------------------------------
// Helpers over Stripe and Shoko
// ---------------------------------------------------------------------------

const GB = 1_000_000_000;
const MB = 1_000_000;

/**
 * The customer portal offers cancellation: the plan's control to cancel it is there and
 * visible. It is not clicked: what follows it is Stripe's own dialog (kb/dev-guide.md, "Stripe
 * test-mode run", "What it cannot show"). Since December 2026 (first seen 2026-12-08) the
 * overview lists the active plans as links and the plan's own page offers `link "Cancel plan"`;
 * before, the overview itself offered "Cancel subscription" (issue #471). Either passes; a portal
 * with neither, or with no plan to open, fails. Returns the control's text, for the log.
 */
async function portalOffersCancel(page: Page): Promise<string> {
  const name = /^Cancel (plan|subscription)$/;
  const cancel = page.getByRole("link", { name }).or(page.getByRole("button", { name })).first();
  const plans = page.getByRole("region", { name: "Active plans" }).getByRole("link");
  await cancel.or(plans.first()).first().waitFor({ timeout: 60_000 });
  let where = "on the overview";
  if (!(await cancel.isVisible())) {
    equal("active plans the portal lists", await plans.count(), 1);
    // Opening the plan is the portal's navigation, not one of its dialogs.
    await plans.first().click();
    await cancel.waitFor({ timeout: 60_000 });
    where = "on the plan's page";
  }
  return `"${(await cancel.innerText()).trim()}" ${where}`;
}

/** At most this much of a page's text goes into the log of a failed step. */
const PAGE_TEXT_LIMIT = 2000;

/**
 * What the browser showed when a step failed, kept for whoever reads the run: a screenshot
 * under `.stack/stripe-e2e/` (the workflow keeps those as the run's artifact), the page's
 * host and its visible text on one line, cut to PAGE_TEXT_LIMIT characters. The pages are
 * Shoko's and Stripe's and change; without this a failure on Stripe's page says only what
 * was not found. The address is reduced to its host: a portal or Checkout path is a session.
 */
async function evidence(h: Harness, page: Page, name: string, note: (line: string) => void) {
  note(`screenshot: ${await h.screenshot(page, name)}`);
  const host = URL.canParse(page.url()) ? new URL(page.url()).host : "";
  const text = await page
    .locator("body")
    .innerText({ timeout: 5_000 })
    .then((t) => t.replace(/\s+/g, " ").trim())
    .catch(
      (e: unknown) => `(no text: ${e instanceof Error ? e.message.split("\n")[0] : String(e)})`,
    );
  const cut = text.length > PAGE_TEXT_LIMIT ? `${text.slice(0, PAGE_TEXT_LIMIT)} [cut]` : text;
  note(`page on ${host || "(no address)"} shows: ${cut}`);
}

const idOf = (v: string | { id: string } | null | undefined) =>
  v == null ? null : typeof v === "string" ? v : v.id;

const lineProduct = (line: Stripe.InvoiceLineItem) => idOf(line.pricing?.price_details?.product);

const describeInvoice = (invoice: Stripe.Invoice) =>
  `${invoice.id} ${invoice.billing_reason} ${invoice.status} total ${invoice.total}: ` +
  invoice.lines.data.map((l) => `"${l.description}" ${l.amount}`).join("; ");

async function invoicesOf(h: Harness, customerId: string): Promise<Stripe.Invoice[]> {
  const { data } = await h.stripe.invoices.list({ customer: customerId, limit: 20 });
  // Oldest first.
  return data.reverse();
}

/** Click Upgrade on Billing as the owner and arrive at Stripe Checkout. */
async function openCheckout(h: Harness, org: Org) {
  const session = await h.signedIn(org);
  await session.page.goto(`${h.web}/app/billing`);
  await session.page.getByRole("button", { name: "Upgrade" }).click();
  await session.page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
  return session;
}

/** What Billing says while paid plans are not on sale (#350): `NOT_ON_SALE` in apps/web. */
const NOT_ON_SALE = "Paid plans cannot be purchased yet. Everyone is on the free plan for now.";

/** #350: the owner's Billing offers no Upgrade and says paid plans cannot be purchased yet. */
async function checkCheckoutClosed(h: Harness, org: Org, note: (line: string) => void) {
  const { context, page } = await h.signedIn(org);
  try {
    await page.goto(`${h.web}/app/billing`);
    const text = await mainText(page);
    check(`Billing says: ${NOT_ON_SALE}`, text.includes(NOT_ON_SALE), text.slice(0, 300));
    equal("Billing has no Upgrade", await page.getByRole("button", { name: "Upgrade" }).count(), 0);
  } catch (error) {
    await evidence(h, page, `checkout-closed-${org.label}`, note);
    throw error;
  } finally {
    await context.close();
  }
}

/**
 * #350: a paid plan started through the API the way Checkout makes it (both prices, the
 * organization in the metadata) and paid by a test card at once, for an organization whose
 * Stripe customer exists. Shoko learns of it from the webhooks only.
 */
async function subscribeThroughApi(h: Harness, org: Org): Promise<string> {
  const card = await h.stripe.paymentMethods.attach("pm_card_visa", {
    customer: org.customerId!,
  });
  const subscription = await h.stripe.subscriptions.create({
    customer: org.customerId!,
    default_payment_method: card.id,
    items: [{ price: h.objects.minimumPriceId, quantity: 1 }, { price: h.objects.usagePriceId }],
    metadata: { organization_id: org.organizationId, [TAG]: h.runId },
  });
  check("the subscription is a test-mode object", subscription.livemode === false);
  equal("the card paid the first invoice at once", subscription.status, "active");
  return subscription.id;
}

function checkPaidActive(row: Awaited<ReturnType<Harness["subscription"]>>, what: string) {
  check(`${what}: there is a subscription row`, Boolean(row));
  equal(`${what}: plan`, row!.plan, "paid");
  equal(`${what}: state`, row!.state, "active");
  equal(`${what}: Stripe status`, row!.stripeStatus, "active");
  check(`${what}: the Stripe subscription is recorded`, Boolean(row!.stripeSubscriptionId));
}

// ---------------------------------------------------------------------------
// Scenario 1: bank debit, which confirms later (issue #43)
// ---------------------------------------------------------------------------

/**
 * The account's payment method settings have bank debit off, like production, and the
 * pinned API version refuses `payment_method_types`. Only the SetupIntent that puts the
 * test bank account on the customer is sent with the last version that takes the
 * parameter; the subscription itself is created like any other.
 */
const SETUP_INTENT_API_VERSION = "2025-08-27.basil";

async function bankDebit(h: Harness) {
  const succeeds = await h.seeded("debit-succeeds", h.seed.accounts.owner);
  // This scenario is about the payment, and it ends by deleting the customers in Stripe, which
  // leaves a paid partial day nobody can be billed for. On Free the seeded library would sync
  // every 5 minutes (#377) and be billed at that rate's 20 MB floor once paid, so that day would
  // fail to report on every tick. Keep it as it was seeded: daily, and paused like the
  // libraries `addLibrary` makes, so its few bytes bill nothing.
  await h.db
    .update(schema.libraries)
    .set({ syncFrequency: "daily", status: "paused" })
    .where(eq(schema.libraries.organizationId, succeeds.organizationId));
  const fails = await h.signUp("debit-fails");
  const subscriptions = new Map<Org, string>();

  await step(
    "A subscription paid by bank debit starts before the money has moved",
    async (note) => {
      for (const [org, bank] of [
        [succeeds, "pm_usBankAccount_success"],
        [fails, "pm_usBankAccount_insufficientFunds"],
      ] as const) {
        const customer = await h.createCustomer(org, { onClock: false });
        const setup = await h.stripe.setupIntents.create(
          {
            customer,
            payment_method: bank,
            confirm: true,
            mandate_data: {
              customer_acceptance: { type: "offline", accepted_at: Math.floor(Date.now() / 1000) },
            },
            ...({ payment_method_types: ["us_bank_account"] } as object),
          },
          { apiVersion: SETUP_INTENT_API_VERSION },
        );
        equal(`${org.label}: the bank account is set up`, setup.status, "succeeded");
        // What Checkout creates: both prices, the organization in the metadata.
        const subscription = await h.stripe.subscriptions.create({
          customer,
          default_payment_method: idOf(setup.payment_method)!,
          items: [
            { price: h.objects.minimumPriceId, quantity: 1 },
            { price: h.objects.usagePriceId },
          ],
          metadata: { organization_id: org.organizationId, [TAG]: h.runId },
        });
        check("the subscription is a test-mode object", subscription.livemode === false);
        subscriptions.set(org, subscription.id);
        note(
          `${org.label}: Stripe subscription ${subscription.id} is ${subscription.status} at once`,
        );
      }
      await h.pumpUntil("Shoko has heard of both subscriptions", async () =>
        Boolean(
          (await h.subscription(succeeds))?.stripeSubscriptionId &&
          (await h.subscription(fails))?.stripeSubscriptionId,
        ),
      );
      for (const org of [succeeds, fails]) {
        const row = await h.subscription(org);
        note(`${org.label}: Shoko has ${row!.plan}/${row!.state} while the debit is pending`);
      }
    },
  );

  const firstInvoice = async (org: Org) => (await invoicesOf(h, org.customerId!))[0]!;

  await step("The debit succeeds: the paid plan with nothing more to do", async (note) => {
    await h.pumpUntil(
      "the first invoice is paid",
      async () => (await firstInvoice(succeeds)).status === "paid",
    );
    await h.pump();
    const invoice = await firstInvoice(succeeds);
    equal("the first invoice", invoice.amount_paid, 500);
    checkPaidActive(await h.subscription(succeeds), "after the debit");
    note(`invoice ${describeInvoice(invoice)}`);
  });

  let failure = "";
  await step("The debit fails: Stripe says so by webhook", async (note) => {
    await h.pumpUntil("invoice.payment_failed is delivered", async () =>
      h.deliveries.some(
        (d) => d.type === "invoice.payment_failed" && d.customer === fails.customerId,
      ),
    );
    await h.pump();
    const subscription = await h.stripe.subscriptions.retrieve(subscriptions.get(fails)!);
    const invoice = await firstInvoice(fails);
    const row = await h.subscription(fails);
    failure = `Stripe: subscription ${subscription.status}, first invoice ${invoice.status} with ${invoice.amount_paid} paid. Shoko: ${row!.plan}/${row!.state}`;
    note(failure);
    equal("nothing was paid", invoice.amount_paid, 0);
  });

  await step(
    "After the failed first debit the organization is on the free plan",
    async () => {
      const row = await h.subscription(fails);
      // Two ways of being wrong have been seen or are documented; say which this is.
      const now = `${row!.plan}/${row!.state}`;
      const meaning =
        now === "paid/past_due"
          ? "the paid plan with the grace period running (what test mode has shown so far)"
          : now === "paid/active"
            ? "the paid plan as if it had been paid, with no grace period at all (what Stripe documents: worse than before, look at it)"
            : "neither outcome known so far: look at it";
      check(
        `the organization that never paid is on the free plan, but Shoko has ${now}: ${meaning}. ${failure}`,
        row!.plan === "free",
      );
    },
    { knownIssue: 43 },
  );

  await step("Deleting the customers in Stripe ends both plans", async () => {
    for (const org of [succeeds, fails]) await h.deleteCustomer(org.customerId!);
    await h.pumpUntil(
      "both organizations are free",
      async () =>
        (await h.subscription(succeeds))!.plan === "free" &&
        (await h.subscription(fails))!.plan === "free",
    );
    for (const org of [succeeds, fails]) {
      const row = await h.subscription(org);
      equal(`${org.label}: state`, row!.state, "canceled");
      equal(`${org.label}: no non-payment steps`, row!.endedForNonpaymentAt, null);
    }
  });
}

// ---------------------------------------------------------------------------
// Scenario 2: the product creates the customer; organization deletion
// ---------------------------------------------------------------------------

async function upgradeAndDelete(h: Harness) {
  // A new account: its address carries the run's mark, so the customer the product creates
  // for it is recognisable as the run's even before the run tags it.
  const org = await h.signUp("upgrades");
  let subscriptionId = "";

  await step(
    PAID_PLANS_ON_SALE
      ? "Upgrade creates the Stripe customer; paying in Checkout starts the plan"
      : "Checkout is closed (#350): no Upgrade and no Stripe customer; a plan made in Stripe starts",
    async (note) => {
      equal(
        "no Stripe customer before Upgrade",
        (await h.subscription(org))?.stripeCustomerId ?? null,
        null,
      );
      if (!PAID_PLANS_ON_SALE) {
        await checkCheckoutClosed(h, org, note);
        equal(
          "Billing created no Stripe customer",
          (await h.subscription(org))?.stripeCustomerId ?? null,
          null,
        );
        await h.createCustomer(org, { onClock: false });
        await subscribeThroughApi(h, org);
        await h.pumpUntil(
          "the paid plan is on",
          async () => (await h.subscription(org))?.plan === "paid",
        );
        await h.pump();
        const row = await h.subscription(org);
        checkPaidActive(row, "after the webhooks");
        equal("the spending limit starts at $50", row!.spendCeilingCents, 5000);
        subscriptionId = row!.stripeSubscriptionId!;
        const subscription = await h.stripe.subscriptions.retrieve(subscriptionId);
        equal(
          "Stripe's billing threshold is the first tier",
          subscription.billing_thresholds?.amount_gte,
          5000,
        );
        const [invoice] = await invoicesOf(h, org.customerId!);
        equal("the first invoice charged the $5 minimum", invoice!.amount_paid, 500);
        note(`invoice ${describeInvoice(invoice!)}`);
        return;
      }
      const { context, page } = await openCheckout(h, org);
      try {
        const customerId = (await h.subscription(org))?.stripeCustomerId;
        check("Upgrade recorded the customer it created", Boolean(customerId));
        await h.adoptCustomer(customerId!);
        org.customerId = customerId!;
        const customer = (await h.stripe.customers.retrieve(customerId!)) as Stripe.Customer;
        equal(
          "the customer names the organization",
          customer.metadata.organization_id,
          org.organizationId,
        );
        await payCheckout(page);
        await page.waitForURL(/checkout=success/, { timeout: 120_000 });
        const text = await mainText(page);
        check(
          "Billing says: You are on the paid plan.",
          text.includes("You are on the paid plan."),
          text.slice(0, 200),
        );
      } catch (error) {
        await evidence(h, page, "upgrade-and-delete", note);
        throw error;
      } finally {
        await context.close();
      }
      // The success page applied the subscription itself; the webhooks then change nothing.
      checkPaidActive(await h.subscription(org), "before any webhook");
      const deliveries = await h.pumpUntil("checkout.session.completed is delivered", async () =>
        h.deliveries.some(
          (d) => d.type === "checkout.session.completed" && d.customer === org.customerId,
        ),
      );
      check(
        "every webhook was accepted",
        deliveries.every((d) => d.status === 200),
        deliveries,
      );
      const row = await h.subscription(org);
      checkPaidActive(row, "after the webhooks");
      equal("the spending limit starts at $50", row!.spendCeilingCents, 5000);
      subscriptionId = row!.stripeSubscriptionId!;
      const subscription = await h.stripe.subscriptions.retrieve(subscriptionId);
      equal(
        "Stripe's billing threshold is the first tier",
        subscription.billing_thresholds?.amount_gte,
        5000,
      );
      const [invoice] = await invoicesOf(h, org.customerId);
      equal("Checkout charged the $5 minimum", invoice!.amount_paid, 500);
      equal(
        "the first invoice is the subscription's",
        invoice!.billing_reason,
        "subscription_create",
      );
      note(`invoice ${describeInvoice(invoice!)}`);
    },
  );

  await step("Deleting the organization cancels the plan with a final invoice", async (note) => {
    const { context, page } = await h.signedIn(org);
    try {
      await page.goto(`${h.web}/app/settings`);
      const form = page.locator("form").filter({ hasText: "Delete organization" });
      await form.locator("input").first().fill(org.organizationName);
      await form.getByRole("button", { name: "Delete organization" }).click();
      await page.waitForURL(/no-organization|sign-in/, { timeout: 60_000 });
    } catch (error) {
      await evidence(h, page, "delete-organization", note);
      throw error;
    } finally {
      await context.close();
    }
    const subscription = await h.stripe.subscriptions.retrieve(subscriptionId);
    equal("the Stripe subscription", subscription.status, "canceled");
    equal(
      "Stripe knows why",
      subscription.cancellation_details?.comment,
      "Organization deleted in Shoko",
    );
    const invoices = await invoicesOf(h, org.customerId!);
    equal("invoices: the first and a final one", invoices.length, 2);
    const final = invoices[1]!;
    check(
      "the final invoice does not charge another minimum",
      final.lines.data.every((l) => lineProduct(l) !== STRIPE_IDS.minimumProductId),
      describeInvoice(final),
    );
    check(
      "the final invoice is for usage",
      final.lines.data.some((l) => lineProduct(l) === STRIPE_IDS.productId),
      describeInvoice(final),
    );
    note(`final invoice ${describeInvoice(final)}`);
    const [state] = await h.db
      .select({ at: schema.organizationStates.deletionRequestedAt })
      .from(schema.organizationStates)
      .where(eq(schema.organizationStates.organizationId, org.organizationId));
    const [left] = await h.db
      .select({ id: schema.organizations.id })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, org.organizationId));
    check("the organization is gone or being deleted", !left || Boolean(state?.at));
    const deliveries = await h.pumpUntil("customer.subscription.deleted is delivered", async () =>
      h.deliveries.some(
        (d) => d.type === "customer.subscription.deleted" && d.customer === org.customerId,
      ),
    );
    check(
      "webhooks about the deleted organization are accepted",
      deliveries.every((d) => d.status === 200),
      deliveries,
    );
  });
}

// ---------------------------------------------------------------------------
// Scenario 3: a year of billing in minutes, on one test clock
// ---------------------------------------------------------------------------

/** One day of A's three libraries in weighted GB-days: 1.5 GB daily, 5 MB hourly, 10 MB live. */
const A_UNITS_PER_DAY = 1.5 * 1 + 0.01 * 1.6 + 0.02 * 2.4;
/** B's libraries, oldest first: the free plan keeps 3 libraries and 100 MB, so two are over. */
const B_LIBRARIES: Array<[string, number]> = [
  ["b-60mb", 60 * MB],
  ["b-30mb", 30 * MB],
  ["b-30mb-third", 30 * MB],
  ["b-50mb-fourth", 50 * MB],
];

/**
 * Let the worker see every day from `from` to `until` (Unix seconds): one tick a minute
 * after each midnight, as the 5-minute schedule gives it in production. The tick records
 * what is stored on the day it runs and reports the days that have closed. Stripe's clock
 * must already be at `until`: it refuses a meter event ahead of its own time. Returns the
 * midnights passed.
 */
async function tickEveryDay(h: Harness, from: number, until: number): Promise<number[]> {
  const closes: number[] = [];
  for (let close = (Math.floor(from / DAY) + 1) * DAY; close <= until; close += DAY) {
    closes.push(close);
    h.setAppTime(Math.min(close + 60, until) * 1000);
    await h.appTimeSettled();
    const tick = await h.tick();
    equal(`tick after ${iso(close)}: failed usage reports`, tick.usageReport?.failed, 0);
  }
  h.setAppTime(until * 1000);
  await h.appTimeSettled();
  return closes;
}

async function lifecycle(h: Harness) {
  const a = await h.signUp("renews");
  const b = await h.signUp("stops-paying");
  await h.createClock();
  const born = new Date();
  let aSubscription = "";
  let period = { start: 0, end: 0 };
  let reported = 0;

  await step(
    PAID_PLANS_ON_SALE
      ? "Checkout on a test clock: the plan starts when the webhooks arrive"
      : "On a test clock, Checkout closed (#350): a plan made in Stripe starts when the webhooks arrive",
    async (note) => {
      for (const org of [a, b]) await h.createCustomer(org, { onClock: true });
      await h.addLibrary(a, "docs-daily", "daily", 1.5 * GB, born);
      await h.addLibrary(a, "tiny-hourly", "hourly", 5 * MB, born);
      await h.addLibrary(a, "tiny-live", "live", 10 * MB, born);
      for (const [i, [name, bytes]] of B_LIBRARIES.entries()) {
        await h.addLibrary(b, name, "daily", bytes, new Date(born.getTime() + i * 1000));
      }

      if (!PAID_PLANS_ON_SALE) {
        await checkCheckoutClosed(h, a, note);
        await subscribeThroughApi(h, a);
        equal("still free before any webhook", (await h.subscription(a))!.plan, "free");
        const deliveries = await h.pumpUntil(
          "the paid plan is on",
          async () => (await h.subscription(a))!.plan === "paid",
        );
        await h.pump();
        note(`applied by ${deliveries.map((d) => d.type).join(", ")}`);
      } else {
        const { context, page } = await openCheckout(h, a);
        let successUrl: string | null = null;
        try {
          // Hold the return to Shoko back, so nothing but the webhooks can apply the plan.
          await page.route("**/app/billing?checkout=success*", (route) => {
            successUrl = route.request().url();
            return route.abort();
          });
          await payCheckout(page);
          await page.waitForEvent("requestfailed", {
            predicate: (r) => r.url().includes("checkout=success"),
            timeout: 120_000,
          });
          check("Checkout sent the browser back to Billing", Boolean(successUrl));
          const before = await h.subscription(a);
          equal("still free before any webhook", before!.plan, "free");
          const deliveries = await h.pumpUntil(
            "the paid plan is on",
            async () => (await h.subscription(a))!.plan === "paid",
          );
          await h.pump();
          note(`applied by ${deliveries.map((d) => d.type).join(", ")}`);
          await page.unroute("**/app/billing?checkout=success*");
          await page.goto(successUrl!);
          const text = await mainText(page);
          check(
            "Billing says: You are on the paid plan.",
            text.includes("You are on the paid plan."),
            text.slice(0, 200),
          );
        } catch (error) {
          await evidence(h, page, "checkout-on-clock", note);
          throw error;
        } finally {
          await context.close();
        }
      }
      const row = await h.subscription(a);
      checkPaidActive(row, "after the webhooks");
      aSubscription = row!.stripeSubscriptionId!;
      const subscription = await h.stripe.subscriptions.retrieve(aSubscription);
      const item = subscription.items.data[0]!;
      period = { start: item.current_period_start, end: item.current_period_end };
      equal(
        "the period Shoko stored starts",
        row!.currentPeriodStart?.getTime(),
        period.start * 1000,
      );
      equal("the period Shoko stored ends", row!.currentPeriodEnd?.getTime(), period.end * 1000);
      equal(
        "paid since the subscription's start",
        row!.paidSince?.getTime(),
        subscription.start_date * 1000,
      );
      equal("the spending limit starts at $50", row!.spendCeilingCents, 5000);
      const [library] = await h.libraries(a);
      const limits = await loadOrgLimits(h.db, a.organizationId, library!.id, new Date(h.appNow()));
      equal("the sync engine's limits: the plan in force", limits.plan, "paid");
      equal("the sync engine's limits: syncing allowed", limits.blocked, null);
      const [invoice] = await invoicesOf(h, a.customerId!);
      equal("the first invoice charged the $5 minimum", invoice!.amount_paid, 500);
      note(
        `period ${iso(period.start)} to ${iso(period.end)}; invoice ${describeInvoice(invoice!)}`,
      );
    },
  );

  await step(
    PAID_PLANS_ON_SALE
      ? "A second organization pays in Checkout, then its card starts failing"
      : "A second organization's plan made in Stripe (#350), then its card starts failing",
    async (note) => {
      if (!PAID_PLANS_ON_SALE) {
        await subscribeThroughApi(h, b);
      } else {
        const { context, page } = await openCheckout(h, b);
        try {
          await payCheckout(page);
          await page.waitForURL(/checkout=success/, { timeout: 120_000 });
        } catch (error) {
          await evidence(h, page, "checkout-second", note);
          throw error;
        } finally {
          await context.close();
        }
      }
      await h.pumpUntil(
        "the paid plan is on",
        async () => (await h.subscription(b))!.plan === "paid",
      );
      const row = await h.subscription(b);
      checkPaidActive(row, "after Checkout");
      // Stripe's test card that attaches and then declines every charge.
      const card = await h.stripe.paymentMethods.attach("pm_card_chargeCustomerFail", {
        customer: b.customerId!,
      });
      await h.stripe.customers.update(b.customerId!, {
        invoice_settings: { default_payment_method: card.id },
      });
      await h.stripe.subscriptions.update(row!.stripeSubscriptionId!, {
        default_payment_method: card.id,
      });
      await h.pump();
    },
  );

  await step("A month of usage reaches the meter, a day at a time", async (note) => {
    // The tick records what is stored on the day it runs (every 5 minutes in production), so
    // the day the plan started needs one before time moves on.
    await h.tick();
    // Stripe accepts a meter event only up to its own clock, so Stripe goes first.
    const until = period.end - 10 * 60;
    await h.advanceTo(until);
    const closes = await tickEveryDay(h, period.start, until);
    let expected = 0;
    for (const close of closes) {
      const fraction = Math.min(1, (close - period.start) / DAY);
      expected += Math.round(A_UNITS_PER_DAY * fraction * 1e6) / 1e6;
    }
    const U = schema.usageDays;
    const days = await h.db
      .select({ day: U.day, units: U.reportedUnits, sent: U.reportedToStripeAt })
      .from(U)
      .where(eq(U.organizationId, a.organizationId))
      .orderBy(U.day);
    const sent = days.filter((d) => d.sent);
    equal("days reported", sent.length, closes.length);
    reported = sent.reduce((sum, d) => sum + Number(d.units), 0);
    near("weighted GB-days reported", reported, expected, 1e-5);
    note(
      `${sent.length} days, ${reported.toFixed(6)} weighted GB-days (first day ${sent[0]!.units}, a full day ${sent[1]!.units})`,
    );
    // Stripe adds meter events up a little after it accepts them.
    const deadline = Date.now() + 5 * 60_000;
    let metered = -1;
    while (Math.abs(metered - reported) > 1e-5) {
      check(
        `Stripe's meter shows the usage (${reported.toFixed(6)})`,
        Date.now() < deadline,
        metered,
      );
      const summaries = await h.stripe.billing.meters.listEventSummaries(h.objects.meterId, {
        customer: a.customerId!,
        start_time: Math.floor(period.start / HOUR) * HOUR,
        end_time: Math.ceil(period.end / HOUR) * HOUR,
        limit: 100,
      });
      metered = summaries.data.reduce((sum, s) => sum + s.aggregated_value, 0);
      if (Math.abs(metered - reported) > 1e-5) await new Promise((r) => setTimeout(r, 3000));
    }
    note(`Stripe's meter for the customer and period: ${metered}`);
  });

  let bFailedAt = 0;
  await step(
    "Renewal: usage on the invoice, the next $5, and a failed payment, events newest first",
    async (note) => {
      // The renewal invoice is a draft for an hour, then charged.
      await h.advanceTo(period.end + 2 * HOUR);
      const P = schema.billingPaidInvoices;
      const paidInvoices = () =>
        h.db.select().from(P).where(eq(P.organizationId, a.organizationId));
      await h.pumpUntil(
        "A's renewal is paid and B's has failed",
        async () =>
          (await paidInvoices()).length === 1 && (await h.subscription(b))!.state === "past_due",
        { order: "newest-first" },
      );
      await h.pump("newest-first");

      const invoices = await invoicesOf(h, a.customerId!);
      equal("A has two invoices", invoices.length, 2);
      const renewal = invoices[1]!;
      equal("the renewal invoice", renewal.billing_reason, "subscription_cycle");
      equal("the renewal invoice is paid", renewal.status, "paid");
      const minimum = renewal.lines.data.filter(
        (l) => lineProduct(l) === STRIPE_IDS.minimumProductId,
      );
      const usage = renewal.lines.data.filter((l) => lineProduct(l) === STRIPE_IDS.productId);
      equal("one line for the next period's minimum", minimum.length, 1);
      equal("the next period's minimum", minimum[0]!.amount, 500);
      equal("the minimum line is for the new period", minimum[0]!.period.start, period.end);
      const usageCents = usage.reduce((sum, l) => sum + l.amount, 0);
      equal("usage charged, as Shoko's own arithmetic says", usageCents, usageLineCents(reported));
      check("usage above the included 30 GB-days costs something", usageCents > 0, usageCents);
      equal("the invoice total", renewal.total, 500 + usageCents);
      note(`invoice ${describeInvoice(renewal)}`);

      const row = await h.subscription(a);
      checkPaidActive(row, "A after the renewal");
      equal("A's period moved on", row!.currentPeriodStart?.getTime(), period.end * 1000);
      const [counted] = await paidInvoices();
      equal(
        "the invoice that proves usage is paid for is counted",
        counted!.stripeInvoiceId,
        renewal.id,
      );
      const subscription = await h.stripe.subscriptions.retrieve(aSubscription);
      equal(
        "Stripe's billing threshold rose with the tier",
        subscription.billing_thresholds?.amount_gte,
        50_000,
      );

      const failing = await h.subscription(b);
      equal("B: plan", failing!.plan, "paid");
      equal("B: state", failing!.state, "past_due");
      check("B: the failure is dated", Boolean(failing!.paymentFailedAt));
      bFailedAt = Math.floor(failing!.paymentFailedAt!.getTime() / 1000);
      near(
        "B: the failure is dated by the clock, not the wall",
        bFailedAt,
        period.end + 2 * HOUR,
        15 * 60,
      );
      const state = await loadBillingState(h.db, b.organizationId, new Date(h.appNow()));
      equal("B: syncing goes on during the grace period", state.syncSuspended, false);
      near(
        "B: the grace period is 7 days",
        state.graceEndsAt!.getTime() / 1000,
        bFailedAt + 7 * DAY,
        60,
      );
      note(`B failed at ${iso(bFailedAt)}; grace until ${state.graceEndsAt!.toISOString()}`);
    },
  );

  await step("Webhooks: replayed, at once twice, late, forged", async (note) => {
    const mine = h.events.filter((e) => h.customerOf(e) === a.customerId);
    const newest = mine.at(-1)!;
    const before = await h.subscription(a);
    const again = await h.post(JSON.stringify(newest));
    equal("an event delivered again", `${again.status} ${again.outcome}`, "200 duplicate_event");

    const fresh = JSON.stringify({ ...newest, id: `evt_${TAG}_twice_${h.runId}` });
    const both = await Promise.all([h.post(fresh), h.post(fresh)]);
    equal(
      "the same new event twice at the same moment",
      both
        .map((r) => `${r.status} ${r.outcome}`)
        .sort()
        .join(" | "),
      "200 applied | 200 duplicate_event",
    );

    const oldest = mine.find((e) => e.type === "customer.subscription.created")!;
    const then = oldest.data.object as Stripe.Subscription;
    const late = await h.post(JSON.stringify({ ...oldest, id: `evt_${TAG}_late_${h.runId}` }));
    equal("the oldest event arriving last", `${late.status} ${late.outcome}`, "200 applied");
    const after = await h.subscription(a);
    equal(
      "the period is still the current one",
      after!.currentPeriodStart?.getTime(),
      before!.currentPeriodStart?.getTime(),
    );
    equal(
      "the state is still the current one",
      `${after!.plan}/${after!.state}`,
      `${before!.plan}/${before!.state}`,
    );
    note(
      `the late event said ${then.status}, period ending ${iso(then.items.data[0]!.current_period_end)}; Shoko kept ${after!.currentPeriodEnd!.toISOString()}`,
    );

    const forged = JSON.stringify({ ...newest, id: `evt_${TAG}_forged_${h.runId}` });
    const refused: Array<[string, { status: number; outcome: string }, string]> = [
      [
        "signed with another secret",
        await h.post(forged, { secret: "whsec_not_the_secret" }),
        "400 invalid_signature",
      ],
      ["without a signature", await h.post(forged, { signature: null }), "400 missing_signature"],
      [
        "signed an hour ago",
        await h.post(forged, { timestamp: Math.floor(h.appNow() / 1000) - HOUR }),
        "400 invalid_signature",
      ],
      [
        "body changed after signing",
        await h.post(forged.replace(/}$/, " }"), { signature: h.sign(forged) }),
        "400 invalid_signature",
      ],
      [
        "a live-mode event, correctly signed",
        await h.post(JSON.stringify({ ...JSON.parse(forged), livemode: true })),
        "400 livemode_mismatch",
      ],
    ];
    for (const [what, answer, expected] of refused) {
      equal(what, `${answer.status} ${answer.outcome}`, expected);
    }
    const [recorded] = await h.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.stripeEvents)
      .where(eq(schema.stripeEvents.id, `evt_${TAG}_forged_${h.runId}`));
    equal("a refused event leaves no record", recorded!.n, 0);
  });

  await step("Manage billing opens the portal; cancel at period end, then undo", async (note) => {
    const end = (await h.subscription(a))!.currentPeriodEnd!;
    const { context, page } = await h.signedIn(a);
    try {
      await page.goto(`${h.web}/app/billing`);
      await page.getByRole("button", { name: "Manage billing" }).click();
      await page.waitForURL(/billing\.stripe\.com/, { timeout: 60_000 });
      note(`the customer portal opens and offers ${await portalOffersCancel(page)}`);

      // The portal's own dialogs are Stripe's and are not clicked here. What reaches Shoko
      // is the subscription's end date, which Stripe records in two ways: the portal sets
      // `cancel_at` to the period end, the API's flag sets `cancel_at_period_end`.
      const ways: Array<[string, object, object]> = [
        ["cancel_at (the portal)", { cancel_at: end.getTime() / 1000 }, { cancel_at: "" }],
        ["cancel_at_period_end", { cancel_at_period_end: true }, { cancel_at_period_end: false }],
      ];
      for (const [way, cancel, undo] of ways) {
        await h.stripe.subscriptions.update(aSubscription, cancel);
        await h.pumpUntil(
          "Shoko knows the plan ends",
          async () => (await h.subscription(a))!.cancelAtPeriodEnd,
        );
        const ending = await h.subscription(a);
        checkPaidActive(ending, `${way}: until the period ends`);
        equal(`${way}: the plan ends with the period`, ending!.cancelAt?.getTime(), end.getTime());
        await page.goto(`${h.web}/app/billing`);
        const text = await mainText(page);
        const notice = text.match(/The paid plan ends on \d+ \w+\./)?.[0];
        check(`${way}: Billing says when the paid plan ends`, Boolean(notice), text.slice(0, 300));
        note(`${way}: "${notice}"`);

        await h.stripe.subscriptions.update(aSubscription, undo);
        await h.pumpUntil(
          "Shoko knows the plan goes on",
          async () => !(await h.subscription(a))!.cancelAtPeriodEnd,
        );
        const kept = await h.subscription(a);
        checkPaidActive(kept, `${way}: after the undo`);
        equal(`${way}: no end date after the undo`, kept!.cancelAt, null);
        await page.goto(`${h.web}/app/billing`);
        check(
          `${way}: Billing no longer says the plan ends`,
          !(await mainText(page)).includes("The paid plan ends on"),
        );
      }
    } catch (error) {
      await evidence(h, page, "cancel-and-undo", note);
      throw error;
    } finally {
      await context.close();
    }
  });

  await step("An immediate cancellation: free at once, nothing deleted", async () => {
    await h.stripe.subscriptions.cancel(aSubscription);
    await h.pumpUntil(
      "the free plan is on",
      async () => (await h.subscription(a))!.plan === "free",
    );
    const row = await h.subscription(a);
    equal("state", row!.state, "canceled");
    equal("Stripe status", row!.stripeStatus, "canceled");
    check("the end is dated", Boolean(row!.endedAt));
    equal("not an ending for non-payment", row!.endedForNonpaymentAt, null);
    const libraries = await h.libraries(a);
    equal("libraries kept", libraries.length, 3);
    check(
      "none hidden or being deleted",
      libraries.every((l) => !l.withheld && !l.deleting),
      libraries,
    );
    equal(
      "still readable by the owner",
      (
        await readableLibraryIds(h.db, {
          type: "user",
          id: a.userId,
          organizationId: a.organizationId,
        })
      ).length,
      3,
    );
  });

  await step("Subscribing again: a new subscription, the same customer", async (note) => {
    if (!PAID_PLANS_ON_SALE) {
      // #350: a former customer is offered no Upgrade either; the plan is made in Stripe.
      await checkCheckoutClosed(h, a, note);
      await subscribeThroughApi(h, a);
    } else {
      const { context, page } = await openCheckout(h, a);
      try {
        await payCheckout(page);
        await page.waitForURL(/checkout=success/, { timeout: 120_000 });
      } catch (error) {
        await evidence(h, page, "subscribe-again", note);
        throw error;
      } finally {
        await context.close();
      }
    }
    await h.pumpUntil(
      "the paid plan is on",
      async () => (await h.subscription(a))!.plan === "paid",
    );
    await h.pump();
    const row = await h.subscription(a);
    checkPaidActive(row, "after subscribing again");
    check(
      "it is a new subscription",
      row!.stripeSubscriptionId !== aSubscription,
      row!.stripeSubscriptionId,
    );
    equal("the same Stripe customer", row!.stripeCustomerId, a.customerId);
    const subscription = await h.stripe.subscriptions.retrieve(row!.stripeSubscriptionId!);
    equal("paid since the new start", row!.paidSince?.getTime(), subscription.start_date * 1000);
    equal("no end date carried over", row!.endedAt, null);
    note(`subscription ${row!.stripeSubscriptionId} from ${row!.paidSince!.toISOString()}`);
  });

  const bState = () => loadBillingState(h.db, b.organizationId, new Date(h.appNow()));
  const bLibraries = async () =>
    (await h.libraries(b)).map((l) => `${l.name}${l.withheld ? " (hidden)" : ""}`).join(", ");

  await step(
    "Unpaid for 6 days: still syncing; for 8 days: syncing stops, search stays",
    async (note) => {
      await h.advanceTo(bFailedAt + 6 * DAY);
      await h.pump();
      await h.tick();
      let state = await bState();
      equal("day 6: plan", state.plan, "paid");
      equal("day 6: syncing suspended", state.syncSuspended, false);
      await h.advanceTo(bFailedAt + 8 * DAY);
      await h.pump();
      const tick = await h.tick();
      state = await bState();
      equal("day 8: plan", state.plan, "paid");
      equal("day 8: syncing suspended", state.syncSuspended, true);
      equal("day 8: nothing hidden yet", tick.librariesWithheld, 0);
      for (const library of await h.libraries(b)) {
        const limits = await loadOrgLimits(
          h.db,
          b.organizationId,
          library.id,
          new Date(h.appNow()),
        );
        check(
          `day 8: ${library.name} is blocked from syncing, and says why`,
          Boolean(limits.blocked?.includes("Payment failed more than 7 days ago")),
          limits.blocked,
        );
      }
      equal(
        "day 8: all four libraries readable",
        (
          await readableLibraryIds(h.db, {
            type: "user",
            id: b.userId,
            organizationId: b.organizationId,
          })
        ).length,
        4,
      );
      note(`day 8: ${await bLibraries()}`);
    },
  );

  let endedAt = 0;
  await step(
    "Stripe gives up: the plan ends for non-payment, owners are told, libraries over the free plan are hidden",
    async (note) => {
      // When Stripe stops retrying is the account's setting; two weeks by default.
      for (const day of [15, 18, 22, 26]) {
        await h.advanceTo(bFailedAt + day * DAY);
        await h.pump();
        if ((await h.subscription(b))!.plan === "free") break;
      }
      const row = await h.subscription(b);
      check(
        "Stripe ended the unpaid subscription within 26 days (Dashboard, Billing, Manage failed payments: cancel the subscription, or mark it unpaid)",
        row!.plan === "free",
        `${row!.plan}/${row!.state}, Stripe ${row!.stripeStatus}`,
      );
      equal("state", row!.state, "canceled");
      check("the ending is for non-payment", Boolean(row!.endedForNonpaymentAt));
      endedAt = Math.floor(row!.endedForNonpaymentAt!.getTime() / 1000);
      equal(
        "the first failure is kept",
        Math.floor(row!.paymentFailedAt!.getTime() / 1000),
        bFailedAt,
      );
      const mail = h
        .emails(b.email)
        .filter((m) => m.subject.includes("ended because payment failed"));
      equal("one email to the owner", mail.length, 1);
      check(
        "the email names the libraries over the free plan",
        mail[0]!.text.includes("b-30mb-third") && mail[0]!.text.includes("b-50mb-fourth"),
        mail[0]!.text,
      );
      const state = await bState();
      const hideAt = Math.floor(state.nonPayment!.hideAt.getTime() / 1000);
      equal("hidden from", hideAt, Math.max(bFailedAt + 14 * DAY, endedAt));
      if (h.appNow() / 1000 < hideAt + 60) await h.advanceTo(hideAt + HOUR);
      await h.pump();
      const tick = await h.tick();
      equal("the tick hides the two libraries over the free plan", tick.librariesWithheld, 2);
      equal(
        "libraries",
        await bLibraries(),
        "b-60mb, b-30mb, b-30mb-third (hidden), b-50mb-fourth (hidden)",
      );
      equal(
        "the owner can read two",
        (
          await readableLibraryIds(h.db, {
            type: "user",
            id: b.userId,
            organizationId: b.organizationId,
          })
        ).length,
        2,
      );
      note(
        `ended ${iso(endedAt)} (Stripe: ${row!.stripeStatus}); hidden from ${iso(hideAt)}; email "${mail[0]!.subject}"`,
      );
    },
  );

  await step("30 days unpaid: the hidden libraries are deleted, the rest stays", async (note) => {
    const deleteAt = Math.max(bFailedAt + 30 * DAY, endedAt + 7 * DAY);
    await h.advanceTo(deleteAt - HOUR);
    await h.pump();
    equal("an hour before: nothing is deleted", (await h.tick()).nonPaymentDeletions, 0);
    await h.advanceTo(deleteAt + HOUR);
    await h.pump();
    const tick = await h.tick();
    equal("the tick asks for two deletions", tick.nonPaymentDeletions, 2);
    // The worker deletes in the background; the tick repeats a request that is still open.
    const deadline = Date.now() + 60_000;
    while ((await h.libraries(b)).length > 2) {
      check("the two libraries are deleted", Date.now() < deadline, await bLibraries());
      await new Promise((r) => setTimeout(r, 1000));
      await h.tick();
    }
    equal("libraries left", await bLibraries(), "b-60mb, b-30mb");
    const row = await h.subscription(b);
    equal("still on the free plan", `${row!.plan}/${row!.state}`, "free/canceled");
    note(`deleted after ${iso(deleteAt)}`);
  });

  await step("Meanwhile the organization that subscribed again is untouched", async () => {
    await h.pump();
    const row = await h.subscription(a);
    checkPaidActive(row, "A at the end");
    equal("A's libraries", (await h.libraries(a)).length, 3);
  });

  await step(
    "Deleting a paying organization: the final invoice charges its usage, not another $5",
    async (note) => {
      const row = await h.subscription(a);
      const subscription = await h.stripe.subscriptions.retrieve(row!.stripeSubscriptionId!);
      const item = subscription.items.data[0]!;
      // The steps above jumped over most days of this period: let the worker see each of
      // them, as it would have in production. Stripe then adds the meter events up a little
      // later: read its total until three readings in a row agree.
      const now = await h.clockTime();
      await tickEveryDay(h, item.current_period_start, now);
      const metered = async () => {
        const summaries = await h.stripe.billing.meters.listEventSummaries(h.objects.meterId, {
          customer: a.customerId!,
          start_time: Math.ceil(item.current_period_start / HOUR) * HOUR,
          end_time: Math.ceil(h.appNow() / 1000 / HOUR) * HOUR,
          limit: 100,
        });
        return summaries.data.reduce((sum, s) => sum + s.aggregated_value, 0);
      };
      // At least the whole days of the period must be there (its first day is shared with
      // the subscription that was cancelled that morning).
      const U = schema.usageDays;
      const [whole] = await h.db
        .select({ units: sql<string>`coalesce(sum(${U.reportedUnits}), 0)::text` })
        .from(U)
        .where(
          sql`${U.organizationId} = ${a.organizationId} and ${U.reportedToStripeAt} is not null and ${U.day} > ${iso(item.current_period_start).slice(0, 10)}`,
        );
      const atLeast = Number(whole!.units) - 1e-5;
      const readings: number[] = [await metered()];
      while (
        readings.at(-1)! < atLeast ||
        readings.length < 3 ||
        new Set(readings.slice(-3)).size > 1
      ) {
        check(
          `Stripe's meter shows the period's usage (at least ${whole!.units})`,
          readings.length < 100,
          readings.slice(-3),
        );
        await new Promise((r) => setTimeout(r, 3000));
        readings.push(await metered());
      }
      const before = readings.at(-1)!;
      check(
        "the period has usage above the included 30 GB-days",
        usageLineCents(before) > 0,
        before,
      );

      const { context, page } = await h.signedIn(a);
      try {
        await page.goto(`${h.web}/app/settings`);
        const form = page.locator("form").filter({ hasText: "Delete organization" });
        await form.locator("input").first().fill(a.organizationName);
        await form.getByRole("button", { name: "Delete organization" }).click();
        await page.waitForURL(/no-organization|sign-in/, { timeout: 60_000 });
      } catch (error) {
        await evidence(h, page, "delete-paying-organization", note);
        throw error;
      } finally {
        await context.close();
      }
      const ended = await h.stripe.subscriptions.retrieve(subscription.id);
      equal("the Stripe subscription", ended.status, "canceled");
      equal(
        "Stripe knows why",
        ended.cancellation_details?.comment,
        "Organization deleted in Shoko",
      );
      // The final invoice is a draft for an hour, then charged like any other.
      await h.advanceTo((await h.clockTime()) + 2 * HOUR);
      await h.pump();
      const final = (await invoicesOf(h, a.customerId!)).at(-1)!;
      check(
        "the final invoice does not charge another minimum",
        final.lines.data.every((l) => lineProduct(l) !== STRIPE_IDS.minimumProductId),
        describeInvoice(final),
      );
      const usageCents = final.lines.data
        .filter((l) => lineProduct(l) === STRIPE_IDS.productId)
        .reduce((sum, l) => sum + l.amount, 0);
      // The last, partial day is sent just before the cancellation and may miss the invoice
      // (kb/decisions.md, D18): the invoice has at least what was metered before.
      check(
        `the final invoice charges the usage metered before the deletion (${before} GB-days, ${usageLineCents(before)} cents) and at most one day more`,
        usageCents >= usageLineCents(before) &&
          usageCents <= usageLineCents(before + A_UNITS_PER_DAY),
        describeInvoice(final),
      );
      equal("the final invoice is only usage", final.total, usageCents);
      equal("the final invoice is paid", final.status, "paid");
      note(`final invoice ${describeInvoice(final)}`);
      const gone = async () => {
        const [left] = await h.db
          .select({ id: schema.organizations.id })
          .from(schema.organizations)
          .where(eq(schema.organizations.id, a.organizationId));
        return !left;
      };
      const until = Date.now() + 60_000;
      while (!(await gone())) {
        check("the organization and everything in it is deleted", Date.now() < until);
        await h.tick();
        await new Promise((r) => setTimeout(r, 1000));
      }
    },
  );
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

function summary(seconds: number, left: string[]): boolean {
  out("\nResult");
  let current = "";
  for (const r of results) {
    if (r.scenario !== current) out(`  ${(current = r.scenario)}`);
    const issue = r.issue ? ` (issue #${r.issue})` : "";
    out(`    ${r.status.padEnd(16)} ${r.seconds.toFixed(1).padStart(6)} s  ${r.name}${issue}`);
  }
  const failed = results.filter((r) => r.status === "FAILED");
  const fixed = results.filter((r) => r.status === "UNEXPECTED PASS");
  const known = results.filter((r) => r.status === "expected failure");
  out("");
  for (const r of failed) out(`FAILED: ${r.name}: ${r.error}`);
  for (const r of fixed) {
    out(
      `UNEXPECTED PASS: "${r.name}" states what issue #${r.issue} asks for and now holds. Remove its knownIssue mark in apps/mcp/scripts/stripe-e2e.ts so it is required from now on.`,
    );
  }
  // This block is pasted into pull requests: no word GitHub reads as closing an issue
  // ("fixed", "closes", "resolved") may stand before an issue number here.
  for (const r of known) out(`Known and still open (issue #${r.issue}): ${r.name}: ${r.error}`);
  out(
    left.length
      ? `LEFT IN STRIPE: ${left.join(", ")}. They are this run's own: scripts/e2e-stripe-test.sh --cleanup removes them once they are two hours old; --cleanup --all removes them now, together with the objects of any run going on elsewhere.`
      : "Left in Stripe test mode: no customer, live subscription, test clock or endpoint. Stripe keeps what cannot be deleted: events, meter events, and the cancelled subscriptions and invoices of the three deleted customers that were on no test clock.",
  );
  const ok = failed.length === 0 && fixed.length === 0 && left.length === 0;
  out(
    `${ok ? "PASSED" : "NOT PASSED"}: ${results.filter((r) => r.status === "ok").length} steps ok, ${failed.length} failed, ${known.length} known issue, ${fixed.length} unexpectedly passing, in ${Math.round(seconds)} s.`,
  );
  return ok;
}

async function main(): Promise<number> {
  const started = Date.now();
  // Before the key is read or anything is started.
  const command = parseArguments(process.argv.slice(2));
  if (command.kind === "help") {
    out(USAGE);
    return 0;
  }
  if (command.kind === "refused") {
    process.stderr.write(`${command.message}\n\n${USAGE}\n`);
    return 2;
  }
  const h = (harness = new Harness(out));
  out(`Stripe test mode, key from ${h.keySource}.`);
  await h.preflight();
  out(
    `Account ${h.objects.account}; standing objects found (prices, meter, portal configuration).`,
  );

  if (command.kind === "cleanup") {
    const swept = await sweep(h.stripe, cleanupAgeLimit(command, STALE_AFTER_SECONDS));
    const left = await findLeftovers(h.stripe);
    out(
      `Deleted ${swept.clocks} test clocks and ${swept.customers} customers ${command.all ? "carrying the run's marks, whatever their age" : "left by runs that started more than two hours ago"}.`,
    );
    if (left.clocks.length || left.customers.length) {
      out(
        `Still there: ${left.clocks.length} test clocks and ${left.customers.length} customers younger than two hours. A run may be going on with them; they are swept by any run or --cleanup once they are two hours old. --cleanup --all deletes them now and ends that run.`,
      );
    }
    return 0;
  }
  const stale = await sweep(h.stripe, { olderThanSeconds: STALE_AFTER_SECONDS });
  if (stale.clocks || stale.customers) {
    out(
      `Deleted leftovers of an earlier run: ${stale.clocks} test clocks, ${stale.customers} customers.`,
    );
  }
  const before = await standingInventory(h.stripe);

  /** Delete the run's Stripe objects, stop the stack, and say what is still there. */
  let cleaned: Promise<string[]> | null = null;
  const cleanUp = (keepStack: boolean) =>
    (cleaned ??= (async () => {
      out("\nCleaning up");
      const left: string[] = [];
      for (const problem of await h.deleteOwnObjects()) out(`  could not delete ${problem}`);
      if (keepStack) {
        out("  E2E_KEEP_STACK=1: the stack keeps running (pnpm stack status, pnpm stack down).");
      } else if (h.stackStarted) {
        await h.stopStack().catch((e: unknown) => out(`  the stack did not stop: ${String(e)}`));
      }
      const remaining = await findLeftovers(h.stripe);
      left.push(...remaining.clocks.filter((c) => h.owns(c)).map((c) => c.id));
      left.push(...remaining.customers.filter((c) => h.owns(c)).map((c) => c.id));
      const others = remaining.clocks.length + remaining.customers.length - left.length;
      if (others)
        out(
          `  ${others} marked objects of another run are there and were left alone: a run going on elsewhere, or one that died (swept once two hours old).`,
        );
      const after = await standingInventory(h.stripe);
      for (const [kind, n] of Object.entries(after)) {
        if (before[kind] !== n) left.push(`${kind}: ${before[kind]} before, ${n} after`);
      }
      out(`  standing objects before and after: ${JSON.stringify(after)}`);
      return left;
    })());

  // Ctrl-C: first stop the scenarios (every wait and every new step looks at the flag), so
  // nothing is created while the cleanup deletes; the cleanup then runs in `finally`.
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (h.interrupted) return;
      h.interrupted = true;
      out(`\n${signal}: stopping at the next step or wait, then cleaning up.`);
    });
  }

  let left: string[];
  try {
    out(`Starting a stack with Stripe test mode in ${ROOT} (it replaces this worktree's stack).`);
    h.startStack();
    for (const [name, body] of [
      ["1. Bank debit: a payment that confirms later", () => bankDebit(h)],
      [
        PAID_PLANS_ON_SALE
          ? "2. Upgrade from nothing, then delete the organization"
          : "2. Checkout closed (#350), a plan made in Stripe, then delete the organization",
        () => upgradeAndDelete(h),
      ],
      ["3. A subscription's life on a test clock", () => lifecycle(h)],
    ] as const) {
      if (!h.interrupted) await runScenario(name, body);
    }
    if (h.interrupted) throw new Interrupted();
    await runScenario("4. Across the run", () =>
      step("Every webhook delivered was accepted and handled", async (note) => {
        const refused = h.deliveries.filter((d) => d.status !== 200);
        equal("deliveries not answered 200", refused.length, 0);
        const E = schema.stripeEvents;
        const [open] = await h.db
          .select({ n: sql<number>`count(*)::int` })
          .from(E)
          .where(eq(E.outcome, "processing"));
        equal("events left half handled", open!.n, 0);
        const byOutcome = new Map<string, number>();
        for (const d of h.deliveries) byOutcome.set(d.outcome, (byOutcome.get(d.outcome) ?? 0) + 1);
        note(
          `${h.deliveries.length} deliveries: ${[...byOutcome].map(([k, n]) => `${n} ${k}`).join(", ")}`,
        );
      }),
    );
  } catch (error) {
    if (!(error instanceof Interrupted)) throw error;
  } finally {
    left = await cleanUp(process.env.E2E_KEEP_STACK === "1" && !h.interrupted);
  }
  if (h.interrupted) {
    out(
      left.length
        ? `Interrupted. LEFT IN STRIPE: ${left.join(", ")}`
        : "Interrupted: the run's Stripe objects are deleted and the stack is stopped.",
    );
    return 130;
  }
  return summary((Date.now() - started) / 1000, left) ? 0 : 1;
}

try {
  process.exit(await main());
} catch (error) {
  if (error instanceof StripeTestKeyError || error instanceof StripeStackError) {
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  }
  throw error;
}
