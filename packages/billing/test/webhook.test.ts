import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  SUSPENDED_MESSAGE,
  handleStripeEvent,
  loadBillingState,
  loadOrgLimits,
  loadVolumeLimits,
} from "../src/index";
import {
  checkoutCompleted,
  fakeEvent,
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

describe("Stripe webhook handling", () => {
  /**
   * The property (D33; #379 review, L1 and M1): a subscription makes its organization paid
   * (Team) only while it is Team's (one item: a licensed monthly price of product
   * `shoko_team`, quantity 1), and every event about the organization's own subscription
   * applies what Stripe says of it now: its status, its period and its ending. A subscription
   * that is not Team's is never cancelled by Shoko.
   */
  describe("only Team's product makes an organization Team; its own subscription always ends (D33)", () => {
    type Items = NonNullable<Parameters<typeof fakeSubscription>[0]["items"]>;
    const TEAM = { product: "shoko_team", lookupKey: "shoko_team_monthly_v1", unitAmount: 2000 };
    const D5_MINIMUM = {
      product: "shoko_minimum",
      lookupKey: "shoko_minimum_monthly_v1",
      unitAmount: 500,
    };
    const D5_USAGE = {
      product: "shoko_index",
      lookupKey: "shoko_weighted_gb_days_v2",
      usageType: "metered" as const,
    };
    const notTeam: Array<[string, Items]> = [
      ["D5's two prices (minimum and metered)", [D5_MINIMUM, D5_USAGE]],
      ["D5's minimum alone", [D5_MINIMUM]],
      [
        "another product's price, made in the Dashboard",
        [{ product: "prod_other", lookupKey: null, unitAmount: 0 }],
      ],
      ["Team's product, metered", [{ ...TEAM, usageType: "metered" }]],
      ["Team's product, yearly", [{ ...TEAM, interval: "year" }]],
      ["Team's price, quantity 0", [{ ...TEAM, quantity: 0 }]],
      ["Team's price, quantity 2", [{ ...TEAM, quantity: 2 }]],
      ["Team's price and another item", [TEAM, D5_USAGE]],
      ["no item", []],
    ];

    it.each(notTeam)(
      "%s, not the organization's own subscription: nothing written, not cancelled",
      async (_, items) => {
        const org = await fixtures(t.db).organization();
        const api = fakeStripeApi();
        await t.db
          .insert(schema.subscriptions)
          .values({ organizationId: org.id, stripeCustomerId: "cus_x" });
        api.subscriptions.set(
          "sub_x",
          fakeSubscription({
            id: "sub_x",
            customer: "cus_x",
            status: "active",
            organizationId: org.id,
            items,
          }),
        );
        const before = await subscriptionOf(t.db, org.id);
        for (const e of [
          fakeEvent(
            "checkout.session.completed",
            checkoutCompleted({ organizationId: org.id, customer: "cus_x", subscription: "sub_x" }),
          ),
          fakeEvent("invoice.paid", invoiceFor("sub_x")),
        ]) {
          expect(await handleStripeEvent(t.db, e, api.deps)).toEqual({
            outcome: "other_price",
            organizationId: org.id,
          });
        }
        expect(await subscriptionOf(t.db, org.id)).toEqual(before);
        expect((await loadVolumeLimits(t.db, org.id, new Date())).plan).toBe("free");
        expect(api.calls.cancelled).toEqual([]);
      },
    );

    it.each(notTeam)(
      "%s, the organization's own D5 subscription paid again: still Free, not cancelled",
      async (_, items) => {
        const org = await fixtures(t.db).organization();
        const api = fakeStripeApi();
        // An unpaid D5 subscription is recorded as free; its owner pays its open invoice.
        await t.db.insert(schema.subscriptions).values({
          organizationId: org.id,
          plan: "free",
          state: "canceled",
          stripeStatus: "unpaid",
          stripeCustomerId: "cus_d5",
          stripeSubscriptionId: "sub_d5",
        });
        api.subscriptions.set(
          "sub_d5",
          fakeSubscription({
            id: "sub_d5",
            customer: "cus_d5",
            status: "active",
            organizationId: org.id,
            items,
          }),
        );
        expect(
          await handleStripeEvent(t.db, fakeEvent("invoice.paid", invoiceFor("sub_d5")), api.deps),
        ).toEqual({ outcome: "other_price", organizationId: org.id });
        expect(await subscriptionOf(t.db, org.id)).toMatchObject({
          plan: "free",
          stripeStatus: "active",
        });
        expect((await loadVolumeLimits(t.db, org.id, new Date())).plan).toBe("free");
        expect(api.calls.cancelled).toEqual([]);
      },
    );

    it("a new price for Team (setup moved the lookup key) is still Team: renewals apply", async () => {
      const { org, api } = await paidOrg();
      const P2 = new Date("2026-12-10T09:30:00Z");
      const P3 = new Date("2027-01-10T09:30:00Z");
      api.subscriptions.set(
        "sub_1",
        fakeSubscription({
          id: "sub_1",
          customer: "cus_1",
          status: "active",
          organizationId: org.id,
          periodStart: P2,
          periodEnd: P3,
          items: [{ product: "shoko_team", lookupKey: null, unitAmount: 2000 }],
        }),
      );
      expect(
        (await handleStripeEvent(t.db, fakeEvent("invoice.paid", invoiceFor("sub_1")), api.deps))
          .outcome,
      ).toBe("applied");
      expect(await subscriptionOf(t.db, org.id)).toMatchObject({
        plan: "paid",
        currentPeriodEnd: P3,
      });
      expect((await loadVolumeLimits(t.db, org.id, P2)).plan).toBe("team");
    });

    /**
     * Every sequence of up to two events after a Team plan started through Checkout, over the
     * states Stripe can put the same subscription in: after each event the row is what the
     * property says of the subscription as Stripe has it then. Covers "applied as Team, then
     * no longer Team's, then it ends" (#379 review, M1) in each of its forms.
     */
    describe("every short sequence of one Team subscription's states", () => {
      const P1 = { start: new Date("2026-11-10T09:30:00Z"), end: new Date("2026-12-10T09:30:00Z") };
      const P2 = { start: P1.end, end: new Date("2027-01-10T09:30:00Z") };
      const ENDED = new Date("2027-01-10T09:30:00Z");
      type State = {
        status: "active" | "past_due" | "unpaid" | "canceled";
        items: Items;
        period: typeof P1;
        team: boolean;
        reason?: "cancellation_requested" | "payment_failed";
      };
      const states: Record<string, State> = {
        renewed: { status: "active", items: [TEAM], period: P2, team: true },
        "new Team price": {
          status: "active",
          items: [{ ...TEAM, lookupKey: null, unitAmount: 2500 }],
          period: P2,
          team: true,
        },
        "quantity 2": {
          status: "active",
          items: [{ ...TEAM, quantity: 2 }],
          period: P2,
          team: false,
        },
        "moved to D5's price": { status: "active", items: [D5_MINIMUM], period: P2, team: false },
        "past due": { status: "past_due", items: [TEAM], period: P2, team: true },
        "past due, quantity 2": {
          status: "past_due",
          items: [{ ...TEAM, quantity: 2 }],
          period: P2,
          team: false,
        },
        unpaid: { status: "unpaid", items: [TEAM], period: P2, team: true },
        "unpaid, D5's price": { status: "unpaid", items: [D5_MINIMUM], period: P2, team: false },
        "cancelled by the owner": {
          status: "canceled",
          items: [TEAM],
          period: P2,
          team: true,
          reason: "cancellation_requested",
        },
        "cancelled by the owner, quantity 2": {
          status: "canceled",
          items: [{ ...TEAM, quantity: 2 }],
          period: P2,
          team: false,
          reason: "cancellation_requested",
        },
        "cancelled for non-payment": {
          status: "canceled",
          items: [TEAM],
          period: P2,
          team: true,
          reason: "payment_failed",
        },
        "cancelled for non-payment, new Team price": {
          status: "canceled",
          items: [{ ...TEAM, lookupKey: null }],
          period: P2,
          team: true,
          reason: "payment_failed",
        },
        "cancelled for non-payment, D5's price": {
          status: "canceled",
          items: [D5_MINIMUM],
          period: P2,
          team: false,
          reason: "payment_failed",
        },
      };
      const names = Object.keys(states);
      // A cancelled subscription stays cancelled in Stripe.
      const sequences = [
        ...names.map((a) => [a]),
        ...names.flatMap((a) =>
          states[a]!.status === "canceled"
            ? names.filter((b) => states[b]!.status === "canceled").map((b) => [a, b])
            : names.map((b) => [a, b]),
        ),
      ];

      it(`holds after every event (${sequences.length} sequences)`, async () => {
        for (const sequence of sequences) {
          await t.truncateAll();
          const { org, api } = await paidOrg();
          for (const name of sequence) {
            const st = states[name]!;
            api.subscriptions.set(
              "sub_1",
              fakeSubscription({
                id: "sub_1",
                customer: "cus_1",
                status: st.status,
                organizationId: org.id,
                start: P1.start,
                periodStart: st.period.start,
                periodEnd: st.period.end,
                items: st.items,
                ...(st.status === "canceled"
                  ? { endedAt: ENDED, cancellationReason: st.reason }
                  : {}),
              }),
            );
            const type =
              st.status === "canceled"
                ? "customer.subscription.deleted"
                : "customer.subscription.updated";
            const r = await handleStripeEvent(
              t.db,
              fakeEvent(type, { id: "sub_1", object: "subscription" }),
              api.deps,
            );
            const where = `${sequence.join(" -> ")}, after "${name}"`;
            expect(r.outcome, where).toBe(st.team ? "applied" : "other_price");
            const row = (await subscriptionOf(t.db, org.id))!;
            const paid = st.team && (st.status === "active" || st.status === "past_due");
            expect(row.plan, where).toBe(paid ? "paid" : "free");
            expect(row.stripeStatus, where).toBe(st.status);
            expect(row.currentPeriodEnd, where).toEqual(st.period.end);
            const nonPayment = st.status === "unpaid" || st.reason === "payment_failed";
            expect(row.endedForNonpaymentAt !== null, where).toBe(nonPayment);
            expect(row.endedAt, where).toEqual(st.status === "canceled" ? ENDED : null);
            const later = new Date(ENDED.getTime() + 20 * DAY);
            expect((await loadVolumeLimits(t.db, org.id, later)).plan, where).toBe(
              paid ? "team" : "free",
            );
            if (nonPayment) {
              expect((await loadBillingState(t.db, org.id, later)).ending?.reason, where).toBe(
                "nonpayment",
              );
            }
            expect(api.calls.cancelled, where).toEqual([]);
          }
        }
      }, 120_000);
    });
  });

  it("marks the organization paid (Team) on checkout completion, with no spending limit", async () => {
    const { org } = await paidOrg();
    const row = await subscriptionOf(t.db, org.id);
    expect(row).toMatchObject({
      plan: "paid",
      state: "active",
      stripeStatus: "active",
      stripeCustomerId: "cus_1",
      stripeSubscriptionId: "sub_1",
      spendCeilingCents: null,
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
