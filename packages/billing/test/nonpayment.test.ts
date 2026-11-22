import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  WITHHELD_MESSAGE,
  endedForNonPayment,
  handleStripeEvent,
  librariesOverFreeAllowance,
  loadBillingState,
  loadOrgLimits,
  nonPaymentSchedule,
} from "../src/index";
import {
  checkoutCompleted,
  fakeEvent,
  fakeStripeApi,
  fakeSubscription,
  invoiceFor,
  subscriptionOf,
} from "./support";

/** Security review N7: what happens when a paid plan ends because it was not paid. */

let t: Awaited<ReturnType<typeof setupTestDatabase>>;
beforeAll(async () => {
  t = await setupTestDatabase();
});
afterAll(async () => t.close());
beforeEach(async () => t.truncateAll());

const DAY = 24 * 60 * 60_000;
const failedAt = new Date("2026-12-10T10:00:00Z");

async function paidOrg() {
  const org = await fixtures(t.db).organization();
  const api = fakeStripeApi();
  api.subscriptions.set(
    "sub_1",
    fakeSubscription({ id: "sub_1", customer: "cus_1", status: "active", organizationId: org.id }),
  );
  await t.db
    .insert(schema.subscriptions)
    .values({ organizationId: org.id, stripeCustomerId: "cus_1" });
  await handleStripeEvent(
    t.db,
    fakeEvent(
      "checkout.session.completed",
      checkoutCompleted({ organizationId: org.id, customer: "cus_1", subscription: "sub_1" }),
    ),
    api.deps,
  );
  return { org, api };
}

/** Payment fails at `failedAt`, then Stripe ends the subscription at `endedAt`. */
async function failThenEnd(
  api: ReturnType<typeof fakeStripeApi>,
  endedAt: Date,
  end: { status: "canceled" | "unpaid"; reason?: "payment_failed" | "cancellation_requested" },
) {
  api.subscriptions.set(
    "sub_1",
    fakeSubscription({ id: "sub_1", customer: "cus_1", status: "past_due" }),
  );
  await handleStripeEvent(t.db, fakeEvent("invoice.payment_failed", invoiceFor("sub_1")), {
    ...api.deps,
    now: () => failedAt,
  });
  api.subscriptions.set(
    "sub_1",
    fakeSubscription({
      id: "sub_1",
      customer: "cus_1",
      status: end.status,
      cancellationReason: end.reason ?? null,
      endedAt: end.status === "canceled" ? endedAt : null,
    }),
  );
  await handleStripeEvent(
    t.db,
    fakeEvent(
      end.status === "canceled" ? "customer.subscription.deleted" : "customer.subscription.updated",
      { id: "sub_1" },
    ),
    { ...api.deps, now: () => endedAt },
  );
}

describe("non-payment ending (N7)", () => {
  it("recognises Stripe's endings for non-payment, and not a voluntary cancel", () => {
    const end = (status: string, reason: string | null) =>
      endedForNonPayment({ status, cancellation_details: { reason } } as never);
    expect(end("canceled", "payment_failed")).toBe(true);
    expect(end("canceled", "payment_disputed")).toBe(true);
    expect(end("unpaid", null)).toBe(true);
    expect(end("canceled", "cancellation_requested")).toBe(false);
    expect(end("canceled", null)).toBe(false);
    expect(end("past_due", "payment_failed")).toBe(false);
  });

  it("records the first failed payment and the ending, and dates the steps from them", async () => {
    const { org, api } = await paidOrg();
    const endedAt = new Date(failedAt.getTime() + 10 * DAY);
    await failThenEnd(api, endedAt, { status: "canceled", reason: "payment_failed" });
    const row = await subscriptionOf(t.db, org.id);
    expect(row).toMatchObject({ plan: "free", state: "canceled" });
    expect(row!.paymentFailedAt).toEqual(failedAt);
    expect(row!.endedForNonpaymentAt).toEqual(endedAt);
    expect(nonPaymentSchedule(row!)).toEqual({
      ended: true,
      hideAt: new Date(failedAt.getTime() + 14 * DAY),
      deleteAt: new Date(failedAt.getTime() + 30 * DAY),
    });
    expect((await loadBillingState(t.db, org.id)).nonPayment?.ended).toBe(true);
  });

  it("never hides before the ending, and deletes no sooner than 7 days after it", async () => {
    const { org, api } = await paidOrg();
    // Stripe retried for 28 days before giving up.
    const endedAt = new Date(failedAt.getTime() + 28 * DAY);
    await failThenEnd(api, endedAt, { status: "canceled", reason: "payment_failed" });
    expect(nonPaymentSchedule((await subscriptionOf(t.db, org.id))!)).toEqual({
      ended: true,
      hideAt: endedAt,
      deleteAt: new Date(endedAt.getTime() + 7 * DAY),
    });
  });

  it("treats a subscription Stripe left unpaid as ended, and paying it as recovery", async () => {
    const { org, api } = await paidOrg();
    const lib = await fixtures(t.db).library(org.id);
    await failThenEnd(api, new Date(failedAt.getTime() + 12 * DAY), { status: "unpaid" });
    expect(await subscriptionOf(t.db, org.id)).toMatchObject({ plan: "free", state: "canceled" });
    expect((await subscriptionOf(t.db, org.id))!.endedForNonpaymentAt).not.toBeNull();
    // The tick withheld the library meanwhile; then the open invoice is paid.
    await t.db
      .update(schema.libraries)
      .set({ withheldForNonpaymentAt: new Date() })
      .where(eq(schema.libraries.id, lib.id));
    api.subscriptions.set(
      "sub_1",
      fakeSubscription({ id: "sub_1", customer: "cus_1", status: "active" }),
    );
    await handleStripeEvent(t.db, fakeEvent("invoice.paid", invoiceFor("sub_1")), api.deps);
    const row = await subscriptionOf(t.db, org.id);
    expect(row).toMatchObject({
      plan: "paid",
      paymentFailedAt: null,
      endedForNonpaymentAt: null,
      nonpaymentNoticeSentAt: null,
    });
    const [l] = await t.db.select().from(schema.libraries).where(eq(schema.libraries.id, lib.id));
    expect(l!.withheldForNonpaymentAt).toBeNull();
  });

  it("keeps the current rule for a voluntary cancellation: nothing withheld or deleted", async () => {
    const { org, api } = await paidOrg();
    await failThenEnd(api, new Date(failedAt.getTime() + 3 * DAY), {
      status: "canceled",
      reason: "cancellation_requested",
    });
    const row = await subscriptionOf(t.db, org.id);
    expect(row!.endedForNonpaymentAt).toBeNull();
    expect(nonPaymentSchedule(row!)).toBeNull();
  });

  it("shows the steps beforehand while payment is only failing", async () => {
    const { org, api } = await paidOrg();
    api.subscriptions.set(
      "sub_1",
      fakeSubscription({ id: "sub_1", customer: "cus_1", status: "past_due" }),
    );
    await handleStripeEvent(t.db, fakeEvent("invoice.payment_failed", invoiceFor("sub_1")), {
      ...api.deps,
      now: () => failedAt,
    });
    expect((await loadBillingState(t.db, org.id)).nonPayment).toEqual({
      ended: false,
      hideAt: new Date(failedAt.getTime() + 14 * DAY),
      deleteAt: new Date(failedAt.getTime() + 30 * DAY),
    });
  });

  it("finds the libraries over the free allowance: 3 oldest, 100 MB, oldest first", async () => {
    const org = await fixtures(t.db).organization();
    const sizes = [150_000_000, 40_000_000, 50_000_000, 5_000_000, 1_000];
    const libs = [];
    for (const [i, size] of sizes.entries()) {
      const l = await fixtures(t.db).library(org.id, `lib-${i}`);
      await t.db
        .update(schema.libraries)
        .set({ storedBytes: size, createdAt: new Date(Date.now() - (100 - i) * 60_000) })
        .where(eq(schema.libraries.id, l.id));
      libs.push(l);
    }
    const over = await librariesOverFreeAllowance(t.db, org.id, new Date());
    // lib-0 (150 MB) does not fit; lib-1 and lib-2 do (90 MB); lib-3 and lib-4 are the
    // 4th and 5th library.
    expect(over.map((l) => l.name)).toEqual(["lib-0", "lib-3", "lib-4"]);
    // Libraries created after the ending are never over by this rule.
    const before = new Date(Date.now() - 97.5 * 60_000);
    expect((await librariesOverFreeAllowance(t.db, org.id, before)).map((l) => l.name)).toEqual([
      "lib-0",
    ]);
  });

  it("stops a withheld library from syncing", async () => {
    const org = await fixtures(t.db).organization();
    const lib = await fixtures(t.db).library(org.id);
    await t.db
      .update(schema.libraries)
      .set({ withheldForNonpaymentAt: new Date() })
      .where(eq(schema.libraries.id, lib.id));
    expect((await loadOrgLimits(t.db, org.id, lib.id)).blocked).toBe(WITHHELD_MESSAGE);
  });
});
