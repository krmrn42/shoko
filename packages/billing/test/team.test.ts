/**
 * D33, issue #379: the Team plan, $20 a team a month paid in advance. An organization on
 * the Team price is on Team the moment Stripe says it paid: 1 GB of text stored and 1 GB of
 * updates a billing period, enforced. No spending limit, no credit tiers, no billing
 * threshold, no usage invoice. A cancelled team returns to Free at the end of the paid month;
 * the schedule that then hides and deletes what is over the free plan ships switched off.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  CANCELLED_SEARCHABLE_DAYS,
  FREE_TIER,
  SUSPENDED_MESSAGE,
  recordIngestedBytes,
  CANCELLED_TEAM_SCHEDULE_FROM,
  TEAM_PRICE_CENTS,
  TEAM_VOLUME_BYTES,
  cancelledTeamSchedule,
  endingSchedule,
  handleStripeEvent,
  loadBillingState,
  loadOrgLimits,
  loadVolumeLimits,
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

let t: Awaited<ReturnType<typeof setupTestDatabase>>;
beforeAll(async () => {
  t = await setupTestDatabase();
});
afterAll(async () => t.close());
beforeEach(async () => t.truncateAll());

const DAY = 24 * 60 * 60_000;
const GB = 1_000_000_000;
const MB = 1_000_000;
const periodStart = new Date("2026-12-05T09:30:00Z");
const periodEnd = new Date("2027-01-05T09:30:00Z");

async function library(organizationId: string, storedBytes: number) {
  const lib = await fixtures(t.db).library(organizationId);
  await t.db.update(schema.libraries).set({ storedBytes }).where(eq(schema.libraries.id, lib.id));
  return lib;
}

/** An organization that subscribed to the Team price: the webhook, not a fixture, makes it. */
async function teamOrg() {
  const org = await fixtures(t.db).organization();
  const api = fakeStripeApi();
  api.subscriptions.set(
    "sub_team",
    fakeSubscription({
      id: "sub_team",
      customer: "cus_team",
      status: "active",
      organizationId: org.id,
      start: periodStart,
      periodEnd,
    }),
  );
  await t.db
    .insert(schema.subscriptions)
    .values({ organizationId: org.id, stripeCustomerId: "cus_team" });
  const r = await handleStripeEvent(
    t.db,
    fakeEvent(
      "checkout.session.completed",
      checkoutCompleted({ organizationId: org.id, customer: "cus_team", subscription: "sub_team" }),
    ),
    api.deps,
  );
  expect(r).toEqual({ outcome: "applied", organizationId: org.id });
  return { org, api };
}

describe("the Team price (D33)", () => {
  it("is $20 a month", () => {
    expect(TEAM_PRICE_CENTS).toBe(2_000);
    expect(TEAM_VOLUME_BYTES).toBe(GB);
  });
});

describe("an organization that subscribed to the Team price is on Team at once", () => {
  it("gets 1 GB of text stored and 1 GB of updates over its billing period, enforced", async () => {
    const { org } = await teamOrg();
    const now = new Date("2026-12-20T12:00:00Z");
    expect((await loadBillingState(t.db, org.id, now)).plan).toBe("paid");
    const v = await loadVolumeLimits(t.db, org.id, now);
    expect(v.plan).toBe("team");
    expect(v.stored).toMatchObject({ limitBytes: GB, usedBytes: 0, shared: false });
    expect(v.updates).toMatchObject({ limitBytes: GB, usedBytes: 0, enforced: true });
    expect(v.updates.period).toEqual({ start: periodStart, end: periodEnd });
  });

  it("the sync may store 1 GB across the organization's libraries, and says so when full", async () => {
    const { org } = await teamOrg();
    await library(org.id, 900 * MB);
    const self = await library(org.id, 50 * MB);
    const now = new Date("2026-12-20T12:00:00Z");
    const limits = await loadOrgLimits(t.db, org.id, self.id, now);
    expect(limits.plan).toBe("paid");
    expect(limits.blocked).toBeNull();
    expect(limits.maxOrgBytes).toBe(GB);
    expect(limits.otherLibrariesBytes).toBe(900 * MB);
    expect(limits.capMessage(3)).toBe(
      "The Team plan's 1 GB of indexed text is full for your organization, so this sync did not add 3 new or grown documents. " +
        "Everything already indexed stays searchable, and deletions and changes that fit are still applied. " +
        "To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams. The next sync adds what fits.",
    );
    expect(limits.capMessage(1)).toMatch(/did not add 1 new or grown document\./);
    expect(limits.capMessage(3)).not.toMatch(/spending limit|upgrade/i);
  });

  it("keeps any number of libraries syncing (no library limit on Team)", async () => {
    const { org } = await teamOrg();
    const libs = [];
    for (let i = 0; i < 5; i++) libs.push(await library(org.id, MB));
    const limits = await loadOrgLimits(t.db, org.id, libs[4]!.id);
    expect(limits.blocked).toBeNull();
  });

  it("writes no spending limit, credit tier or billing threshold; a paid renewal changes none", async () => {
    const { org, api } = await teamOrg();
    let row = await subscriptionOf(t.db, org.id);
    expect(row!.spendCeilingCents).toBeNull();
    expect("setBillingThreshold" in api.deps).toBe(false);
    expect("retrieveInvoice" in api.deps).toBe(false);
    await handleStripeEvent(t.db, fakeEvent("invoice.paid", invoiceFor("sub_team")), api.deps);
    row = await subscriptionOf(t.db, org.id);
    expect(row).toMatchObject({ plan: "paid", state: "active", spendCeilingCents: null });
    expect(await t.db.select().from(schema.billingPaidInvoices)).toEqual([]);
  });
});

describe("what one sync may store, by plan", () => {
  const now = new Date("2026-12-20T12:00:00Z");

  it("Free: 100,000,000 bytes and three libraries", async () => {
    const org = await fixtures(t.db).organization();
    const lib = await library(org.id, 60 * MB);
    const limits = await loadOrgLimits(t.db, org.id, lib.id, now);
    expect(limits).toMatchObject({
      plan: "free",
      maxOrgBytes: FREE_TIER.maxStoredBytes,
      blocked: null,
    });
    expect(limits.capMessage(1)).toMatch(/free plan.s 100 MB/);
  });

  it("Team: only this organization's libraries count, and not those being deleted", async () => {
    const { org } = await teamOrg();
    const other = await fixtures(t.db).organization();
    await library(other.id, 700 * MB);
    const leaving = await library(org.id, 300 * MB);
    await t.db
      .update(schema.libraries)
      .set({ deletionRequestedAt: now })
      .where(eq(schema.libraries.id, leaving.id));
    await library(org.id, 200 * MB);
    const self = await library(org.id, 10 * MB);
    const limits = await loadOrgLimits(t.db, org.id, self.id, now);
    expect(limits.otherLibrariesBytes).toBe(200 * MB);
    expect(limits.maxOrgBytes).toBe(GB);
  });

  it("Team: nothing syncs once a failed payment is 7 days old (D18)", async () => {
    const { org, api } = await teamOrg();
    const failed = new Date("2026-12-10T10:00:00Z");
    api.subscriptions.set(
      "sub_team",
      fakeSubscription({ id: "sub_team", customer: "cus_team", status: "past_due" }),
    );
    await handleStripeEvent(t.db, fakeEvent("invoice.payment_failed", invoiceFor("sub_team")), {
      ...api.deps,
      now: () => failed,
    });
    const lib = await library(org.id, MB);
    const day = 24 * 60 * 60_000;
    expect(
      (await loadOrgLimits(t.db, org.id, lib.id, new Date(failed.getTime() + 7 * day - 1000)))
        .blocked,
    ).toBeNull();
    expect(
      (await loadOrgLimits(t.db, org.id, lib.id, new Date(failed.getTime() + 7 * day + 1000)))
        .blocked,
    ).toBe(SUSPENDED_MESSAGE);
  });
});

describe("what was indexed is still recorded, for the operators' counts (#350), not billed", () => {
  it("adds the day's indexed bytes per organization and UTC day", async () => {
    const org = await fixtures(t.db).organization();
    await recordIngestedBytes(t.db, org.id, 0, new Date("2026-12-01T10:00:00Z"));
    await recordIngestedBytes(t.db, org.id, 300, new Date("2026-12-01T10:00:00Z"));
    await recordIngestedBytes(t.db, org.id, 200, new Date("2026-12-01T23:59:59Z"));
    await recordIngestedBytes(t.db, org.id, 50, new Date("2026-12-02T00:00:00Z"));
    const rows = await t.db
      .select({
        day: schema.usageDays.day,
        ingested: schema.usageDays.ingestedBytes,
        units: schema.usageDays.weightedGbDays,
      })
      .from(schema.usageDays)
      .where(eq(schema.usageDays.organizationId, org.id))
      .orderBy(schema.usageDays.day);
    expect(rows).toEqual([
      { day: "2026-12-01", ingested: 500, units: "0.000000" },
      { day: "2026-12-02", ingested: 50, units: "0.000000" },
    ]);
  });
});

describe("cancelling: Free at the end of the paid month (D33)", () => {
  async function cancelledAt(endedAt: Date) {
    const { org, api } = await teamOrg();
    api.subscriptions.set(
      "sub_team",
      fakeSubscription({
        id: "sub_team",
        customer: "cus_team",
        status: "active",
        start: periodStart,
        periodEnd,
        cancelAtPeriodEnd: true,
      }),
    );
    await handleStripeEvent(t.db, fakeEvent("customer.subscription.updated", { id: "sub_team" }), {
      ...api.deps,
      now: () => new Date(endedAt.getTime() - 10 * DAY),
    });
    const ending = await loadBillingState(t.db, org.id, new Date(endedAt.getTime() - DAY));
    expect(ending.plan).toBe("paid");
    expect(ending.row!.cancelAt).toEqual(periodEnd);
    api.subscriptions.set(
      "sub_team",
      fakeSubscription({
        id: "sub_team",
        customer: "cus_team",
        status: "canceled",
        start: periodStart,
        periodEnd,
        cancellationReason: "cancellation_requested",
        endedAt,
      }),
    );
    await handleStripeEvent(t.db, fakeEvent("customer.subscription.deleted", { id: "sub_team" }), {
      ...api.deps,
      now: () => endedAt,
    });
    return { org, row: (await subscriptionOf(t.db, org.id))! };
  }

  it("ships switched off: the cancelled team keeps everything searchable", async () => {
    expect(CANCELLED_TEAM_SCHEDULE_FROM).toBeNull();
    const { org, row } = await cancelledAt(periodEnd);
    const state = await loadBillingState(t.db, org.id, new Date(periodEnd.getTime() + 60 * DAY));
    expect(state.plan).toBe("free");
    expect(row).toMatchObject({ state: "canceled", endedForNonpaymentAt: null });
    expect(row.endedAt).toEqual(periodEnd);
    expect(cancelledTeamSchedule(row)).toBeNull();
    expect(endingSchedule(row)).toBeNull();
    expect(state.ending).toBeNull();
  });

  it.each<[string, Date | null, Date, { hideAt: Date; deleteAt: Date } | null]>([
    ["switched off", null, periodEnd, null],
    // Only teams whose last paid month started once the switch is on: a change of terms
    // applies from the next billing period (terms.md; #379 review, L3).
    [
      "the switch set during the last paid month (the owners' email went out then)",
      new Date(periodStart.getTime() + 10 * DAY),
      periodEnd,
      null,
    ],
    [
      "the last month started a second before the switch",
      new Date(periodStart.getTime() + 1000),
      periodEnd,
      null,
    ],
    [
      "the last month started at the switch",
      periodStart,
      periodEnd,
      {
        hideAt: new Date(periodEnd.getTime() + 30 * DAY),
        deleteAt: new Date(periodEnd.getTime() + 46 * DAY),
      },
    ],
    [
      "the last month started after the switch",
      new Date("2026-12-01T00:00:00Z"),
      periodEnd,
      {
        hideAt: new Date("2027-02-04T09:30:00Z"),
        deleteAt: new Date("2027-02-20T09:30:00Z"),
      },
    ],
  ])(
    "%s: searchable for 30 days, then the non-payment schedule's hide and delete",
    async (_, from, endedAt, expected) => {
      const { row } = await cancelledAt(endedAt);
      const schedule = cancelledTeamSchedule(row, from);
      if (!expected) {
        expect(schedule).toBeNull();
        return;
      }
      expect(schedule).toEqual({ reason: "cancelled", ended: true, endedAt, ...expected });
      expect(CANCELLED_SEARCHABLE_DAYS).toBe(30);
      expect(endingSchedule(row, from)).toEqual(schedule);
    },
  );

  it("is never the schedule of an ending for non-payment, nor of a plan still on", async () => {
    const from = new Date("2026-01-01T00:00:00Z");
    const { row } = await cancelledAt(periodEnd);
    expect(cancelledTeamSchedule({ ...row, endedForNonpaymentAt: periodEnd }, from)).toBeNull();
    expect(cancelledTeamSchedule({ ...row, plan: "paid", state: "active" }, from)).toBeNull();
    // No known last month: nothing to measure the switch against, so nothing is deleted.
    expect(cancelledTeamSchedule({ ...row, currentPeriodStart: null }, from)).toBeNull();
    // A Checkout that was never paid expires; it was never a Team plan.
    expect(cancelledTeamSchedule({ ...row, stripeStatus: "incomplete_expired" }, from)).toBeNull();
  });

  it("a team that subscribes again leaves the schedule", async () => {
    const from = new Date("2026-01-01T00:00:00Z");
    const { org, row } = await cancelledAt(periodEnd);
    expect(cancelledTeamSchedule(row, from)).not.toBeNull();
    const api = fakeStripeApi();
    api.subscriptions.set(
      "sub_again",
      fakeSubscription({
        id: "sub_again",
        customer: "cus_team",
        status: "active",
        start: new Date(periodEnd.getTime() + 5 * DAY),
        periodEnd: new Date(periodEnd.getTime() + 36 * DAY),
      }),
    );
    await handleStripeEvent(
      t.db,
      fakeEvent(
        "checkout.session.completed",
        checkoutCompleted({
          organizationId: org.id,
          customer: "cus_team",
          subscription: "sub_again",
        }),
      ),
      api.deps,
    );
    const again = (await subscriptionOf(t.db, org.id))!;
    expect(again).toMatchObject({ plan: "paid", endedAt: null });
    expect(cancelledTeamSchedule(again, from)).toBeNull();
  });

  it("an ending for non-payment keeps D18's schedule, whatever the cancel switch says", async () => {
    const { org, api } = await teamOrg();
    const failed = new Date("2027-01-05T10:00:00Z");
    const ended = new Date("2027-01-19T10:00:00Z");
    api.subscriptions.set(
      "sub_team",
      fakeSubscription({ id: "sub_team", customer: "cus_team", status: "past_due" }),
    );
    await handleStripeEvent(t.db, fakeEvent("invoice.payment_failed", invoiceFor("sub_team")), {
      ...api.deps,
      now: () => failed,
    });
    api.subscriptions.set(
      "sub_team",
      fakeSubscription({
        id: "sub_team",
        customer: "cus_team",
        status: "canceled",
        cancellationReason: "payment_failed",
        endedAt: ended,
      }),
    );
    await handleStripeEvent(t.db, fakeEvent("customer.subscription.deleted", { id: "sub_team" }), {
      ...api.deps,
      now: () => ended,
    });
    const row = (await subscriptionOf(t.db, org.id))!;
    const d18 = {
      reason: "nonpayment",
      ended: true,
      endedAt: ended,
      hideAt: new Date(failed.getTime() + 14 * DAY),
      deleteAt: new Date(failed.getTime() + 30 * DAY),
    };
    expect(endingSchedule(row, null)).toEqual(d18);
    expect(endingSchedule(row, new Date("2026-01-01T00:00:00Z"))).toEqual(d18);
    expect(nonPaymentSchedule(row)).toMatchObject({ ended: true, hideAt: d18.hideAt });
    expect(cancelledTeamSchedule(row, new Date("2026-01-01T00:00:00Z"))).toBeNull();
    const [lib] = await t.db
      .select()
      .from(schema.libraries)
      .where(eq(schema.libraries.organizationId, org.id));
    expect(lib).toBeUndefined();
  });
});
