import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  FREE_TIER,
  addDays,
  loadOrgLimits,
  recordStorageSnapshot,
  reportFinalDays,
  reportFinalUsage,
  reportUsage,
  invoiceCents,
  usageDay,
  type MeterEventInput,
} from "../src/index";

let t: Awaited<ReturnType<typeof setupTestDatabase>>;
beforeAll(async () => {
  t = await setupTestDatabase();
});
afterAll(async () => t.close());
beforeEach(async () => t.truncateAll());

const GB = 1_000_000_000;

async function library(
  orgId: string,
  storedBytes: number,
  syncFrequency: "daily" | "hourly" | "live" = "daily",
) {
  const l = await fixtures(t.db).library(orgId);
  await t.db
    .update(schema.libraries)
    .set({ storedBytes, syncFrequency })
    .where(eq(schema.libraries.id, l.id));
  return l;
}

async function paid(orgId: string, extra: Partial<typeof schema.subscriptions.$inferInsert> = {}) {
  await t.db.insert(schema.subscriptions).values({
    organizationId: orgId,
    plan: "paid",
    state: "active",
    stripeCustomerId: `cus_${orgId.slice(0, 8)}`,
    stripeSubscriptionId: `sub_${orgId.slice(0, 8)}`,
    paidSince: new Date("2026-11-10T09:30:00Z"),
    currentPeriodStart: new Date("2026-11-10T09:30:00Z"),
    currentPeriodEnd: new Date("2026-12-10T09:30:00Z"),
    ...extra,
  });
}

async function day(orgId: string, d: string, units: string) {
  await t.db
    .insert(schema.usageDays)
    .values({ organizationId: orgId, day: d, weightedGbDays: units });
}

describe("storage snapshot", () => {
  it("keeps each library's peak for the day and sums them for the organization", async () => {
    const org = await fixtures(t.db).organization();
    await paid(org.id);
    const a = await library(org.id, GB, "hourly");
    const b = await library(org.id, GB / 2, "daily");
    const at = new Date("2026-11-21T10:00:00Z");
    expect(await recordStorageSnapshot(t.db, org.id, { at })).toEqual({
      storedBytes: 1.5 * GB,
      weightedGbDays: 2.1,
    });
    // Later the same day: a is deleted, b grows. a keeps its peak; b takes its new peak.
    await t.db.delete(schema.libraries).where(eq(schema.libraries.id, a.id));
    await t.db
      .update(schema.libraries)
      .set({ storedBytes: GB })
      .where(eq(schema.libraries.id, b.id));
    await recordStorageSnapshot(t.db, org.id, { at: new Date("2026-11-21T20:00:00Z") });
    const [u] = await t.db
      .select()
      .from(schema.usageDays)
      .where(eq(schema.usageDays.organizationId, org.id));
    expect(Number(u!.weightedGbDays)).toBeCloseTo(2.6);
    expect(u!.storedBytes).toBe(1.5 * GB);
    const perLib = await t.db
      .select()
      .from(schema.libraryUsageDays)
      .where(eq(schema.libraryUsageDays.organizationId, org.id));
    expect(
      perLib.map((r) => [r.libraryId, r.syncFrequency, Number(r.weightedGbDays)]).sort(),
    ).toEqual(
      [
        [a.id, "hourly", 1.6],
        [b.id, "daily", 1],
      ].sort(),
    );
  });

  it("bills a free organization at daily weight whatever the library says", async () => {
    const org = await fixtures(t.db).organization();
    await library(org.id, 50_000_000, "live");
    const r = await recordStorageSnapshot(t.db, org.id, {
      at: new Date("2026-11-21T10:00:00Z"),
      effectiveFrequency: () => "daily",
    });
    expect(r.weightedGbDays).toBeCloseTo(0.05);
  });

  it("bills small hourly and 5-minute libraries at their floor, never free ones", async () => {
    const org = await fixtures(t.db).organization();
    await paid(org.id);
    const hourly = await library(org.id, 1_000_000, "hourly");
    await library(org.id, 0, "live");
    await library(org.id, 1_000_000, "daily");
    const r = await recordStorageSnapshot(t.db, org.id, {
      at: new Date("2026-11-21T10:00:00Z"),
      effectiveFrequency: (f) => f,
    });
    // 10 MB x 1.6 + 20 MB x 2.4 + 1 MB x 1, in GB.
    expect(r.weightedGbDays).toBeCloseTo(0.016 + 0.048 + 0.001, 6);
    const [row] = await t.db
      .select()
      .from(schema.libraryUsageDays)
      .where(eq(schema.libraryUsageDays.libraryId, hourly.id));
    expect(row).toMatchObject({ storedBytes: 1_000_000, weightedGbDays: "0.016000" });

    const free = await fixtures(t.db).organization();
    await library(free.id, 1_000_000, "hourly");
    const f = await recordStorageSnapshot(t.db, free.id, {
      at: new Date("2026-11-21T10:00:00Z"),
      effectiveFrequency: () => "daily",
    });
    expect(f.weightedGbDays).toBeCloseTo(0.001, 6);
  });

  it("never changes a day already reported to Stripe", async () => {
    const org = await fixtures(t.db).organization();
    await library(org.id, GB);
    await t.db.insert(schema.usageDays).values({
      organizationId: org.id,
      day: "2026-11-21",
      weightedGbDays: "0.5",
      reportedToStripeAt: new Date(),
    });
    await recordStorageSnapshot(t.db, org.id, { at: new Date("2026-11-21T23:00:00Z") });
    const [u] = await t.db
      .select()
      .from(schema.usageDays)
      .where(eq(schema.usageDays.organizationId, org.id));
    expect(u!.weightedGbDays).toBe("0.500000");
  });
});

describe("usage reporting to the meter", () => {
  const now = new Date("2026-11-22T00:07:00Z");

  function sink(fail?: (e: MeterEventInput) => boolean) {
    const sent: MeterEventInput[] = [];
    return {
      sent,
      send: async (e: MeterEventInput) => {
        if (fail?.(e)) throw new Error("stripe unavailable");
        sent.push(e);
      },
    };
  }

  it("reports each closed day once, from the day the subscription started, with its close as timestamp", async () => {
    const org = await fixtures(t.db).organization();
    await paid(org.id);
    await day(org.id, "2026-11-09", "1"); // before the subscription: free
    await day(org.id, "2026-11-10", "1.6"); // the day it started
    await day(org.id, "2026-11-20", "0"); // nothing stored
    await day(org.id, "2026-11-21", "2.4"); // yesterday
    await day(org.id, "2026-11-22", "9"); // today: not closed
    const s = sink();
    expect(await reportUsage(t.db, s, { now })).toEqual({ reported: 2, empty: 1, failed: 0 });
    expect(s.sent).toEqual([
      {
        identifier: `shoko_${org.id}_2026-11-10`,
        customerId: `cus_${org.id.slice(0, 8)}`,
        // I-7: the first day counts from 09:30, the start: 1.6 x 14.5/24.
        value: "0.966667",
        timestamp: Date.parse("2026-11-11T00:00:00Z") / 1000,
      },
      {
        identifier: `shoko_${org.id}_2026-11-21`,
        customerId: `cus_${org.id.slice(0, 8)}`,
        value: "2.4",
        timestamp: Date.parse("2026-11-22T00:00:00Z") / 1000,
      },
    ]);
    const rows = await t.db
      .select()
      .from(schema.usageDays)
      .where(eq(schema.usageDays.organizationId, org.id));
    const byDay = Object.fromEntries(rows.map((r) => [r.day, r]));
    expect(byDay["2026-11-09"]!.reportedToStripeAt).toBeNull();
    expect(byDay["2026-11-10"]!.reportedUnits).toBe("0.966667");
    expect(byDay["2026-11-20"]!.reportedToStripeAt).not.toBeNull();
    expect(byDay["2026-11-22"]!.reportedToStripeAt).toBeNull();

    // Running again sends nothing.
    const again = sink();
    expect(await reportUsage(t.db, again, { now })).toEqual({ reported: 0, empty: 0, failed: 0 });
    expect(again.sent).toHaveLength(0);
  });

  it("retries a failed day on the next run", async () => {
    const org = await fixtures(t.db).organization();
    await paid(org.id);
    await day(org.id, "2026-11-20", "1");
    await day(org.id, "2026-11-21", "1");
    const flaky = sink((e) => e.identifier.endsWith("2026-11-20"));
    expect(await reportUsage(t.db, flaky, { now })).toEqual({ reported: 1, empty: 0, failed: 1 });
    const ok = sink();
    expect(await reportUsage(t.db, ok, { now })).toEqual({ reported: 1, empty: 0, failed: 0 });
    expect(ok.sent.map((e) => e.identifier)).toEqual([`shoko_${org.id}_2026-11-20`]);
  });

  it("reports nothing for free, cancelled or never-subscribed organizations, or days Stripe would refuse", async () => {
    const free = await fixtures(t.db).organization();
    await day(free.id, "2026-11-21", "1");
    const cancelled = await fixtures(t.db).organization();
    await paid(cancelled.id, { plan: "free", state: "canceled" });
    await day(cancelled.id, "2026-11-21", "1");
    const old = await fixtures(t.db).organization();
    await paid(old.id, { paidSince: new Date("2026-09-01T00:00:00Z") });
    await day(old.id, addDays(usageDay(now), -35), "1");
    await day(old.id, addDays(usageDay(now), -34), "1");
    const s = sink();
    expect(await reportUsage(t.db, s, { now })).toEqual({ reported: 1, empty: 0, failed: 0 });
    expect(s.sent[0]!.identifier).toBe(`shoko_${old.id}_${addDays(usageDay(now), -34)}`);
  });

  it("keeps reporting while a payment is past due", async () => {
    const org = await fixtures(t.db).organization();
    await paid(org.id, { state: "past_due", pastDueSince: new Date("2026-11-15T00:00:00Z") });
    await day(org.id, "2026-11-21", "1");
    expect((await reportUsage(t.db, sink(), { now })).reported).toBe(1);
  });
});

describe("the final partial day (I-7)", () => {
  const start = new Date("2026-11-10T09:30:00Z");
  const end = new Date("2026-12-10T09:30:00Z");

  function sink(fail = false) {
    const sent: MeterEventInput[] = [];
    return {
      sent,
      send: async (e: MeterEventInput) => {
        if (fail) throw new Error("stripe unavailable");
        sent.push(e);
      },
    };
  }

  /** 1 GB at daily sync on every day from the start to the end. */
  async function oneGbDaily(orgId: string) {
    for (let d = usageDay(start); d <= usageDay(end); d = addDays(d, 1)) await day(orgId, d, "1");
  }

  const total = (sent: MeterEventInput[]) =>
    Math.round(sent.reduce((s, e) => s + Number(e.value), 0) * 1e6) / 1e6;

  it("reports the last day up to the end, before it, and 30 days of 1 GB daily make $5.00", async () => {
    const org = await fixtures(t.db).organization();
    await paid(org.id, { cancelAtPeriodEnd: true, cancelAt: end });
    await oneGbDaily(org.id);
    const s = sink();
    // 20 minutes before the end: every closed day, then the final partial day.
    const at = new Date(end.getTime() - 20 * 60_000);
    await reportUsage(t.db, s, { now: at });
    expect(s.sent.find((e) => e.identifier.endsWith("2026-12-10"))).toBeUndefined();
    // Not yet: the final day goes within 15 minutes of the end.
    expect((await reportFinalDays(t.db, s, { now: at })).reported).toBe(0);
    const near = new Date(end.getTime() - 10 * 60_000);
    expect((await reportFinalDays(t.db, s, { now: near })).reported).toBe(1);
    const last = s.sent.at(-1)!;
    expect(last).toMatchObject({
      identifier: `shoko_${org.id}_2026-12-10`,
      value: "0.395833", // 00:00 to 09:30
      timestamp: Math.floor(near.getTime() / 1000), // inside the last period
    });
    // First day 14.5/24 + 29 full days + last day 9.5/24 = 30 units: $5.00.
    expect(s.sent[0]!.value).toBe("0.604167");
    expect(total(s.sent)).toBe(30);
    expect(invoiceCents(total(s.sent))).toBe(500);
    // Nothing is reported twice, by either path, before or after the end.
    const again = sink();
    await reportFinalDays(t.db, again, { now: near });
    await reportUsage(t.db, again, { now: new Date("2026-12-11T00:07:00Z") });
    await reportFinalDays(t.db, again, { now: new Date("2026-12-11T00:07:00Z") });
    expect(again.sent).toEqual([]);
  });

  it("still reports days up to an end it learnt of late, timestamped inside the period", async () => {
    const org = await fixtures(t.db).organization();
    const endedAt = new Date("2026-12-10T00:02:00Z");
    await paid(org.id, { plan: "free", state: "canceled", endedAt });
    await day(org.id, "2026-12-09", "1"); // its close (midnight) came before the webhook
    await day(org.id, "2026-12-10", "2.4");
    const s = sink();
    await reportFinalDays(t.db, s, { now: new Date("2026-12-10T01:00:00Z") });
    expect(s.sent).toEqual([
      expect.objectContaining({
        identifier: `shoko_${org.id}_2026-12-09`,
        value: "1",
        timestamp: Date.parse("2026-12-10T00:00:00Z") / 1000,
      }),
      expect.objectContaining({
        identifier: `shoko_${org.id}_2026-12-10`,
        value: "0.003333", // 2.4 x 2 minutes
        timestamp: Date.parse("2026-12-10T00:01:59Z") / 1000,
      }),
    ]);
  });

  it("reports nothing past an end at midnight, and nothing for an ending for non-payment", async () => {
    const a = await fixtures(t.db).organization();
    await paid(a.id, {
      plan: "free",
      state: "canceled",
      endedAt: new Date("2026-12-10T00:00:00Z"),
    });
    await day(a.id, "2026-12-10", "1");
    const b = await fixtures(t.db).organization();
    await paid(b.id, {
      plan: "free",
      state: "canceled",
      endedAt: new Date("2026-12-10T09:30:00Z"),
      endedForNonpaymentAt: new Date("2026-12-10T09:30:00Z"),
    });
    await day(b.id, "2026-12-10", "1");
    const s = sink();
    await reportFinalDays(t.db, s, { now: new Date("2026-12-10T10:00:00Z") });
    expect(s.sent).toEqual([]);
  });

  it("reports everything up to now before Shoko cancels, and fails loudly if it cannot", async () => {
    const org = await fixtures(t.db).organization();
    await paid(org.id);
    await day(org.id, "2026-11-23", "1");
    await day(org.id, "2026-11-24", "1");
    await day(org.id, "2026-11-25", "2");
    const deletedAt = new Date("2026-11-25T15:00:00Z");
    await expect(
      reportFinalUsage(t.db, sink(true), { organizationId: org.id, endsAt: deletedAt }),
    ).rejects.toThrow(/could not be reported/);
    const s = sink();
    await reportFinalUsage(t.db, s, { organizationId: org.id, endsAt: deletedAt });
    expect(s.sent.map((e) => [e.identifier.slice(-10), e.value])).toEqual([
      ["2026-11-23", "1"],
      ["2026-11-24", "1"],
      ["2026-11-25", "1.25"], // 2 x 15/24
    ]);
  });
});

describe("limits", () => {
  const now = new Date("2026-11-22T12:00:00Z");

  it("stops a paid organization's growth where the projected month would pass the limit", async () => {
    const org = await fixtures(t.db).organization();
    // $50 limit = 300 units. 12 closed days used 10 units a day = 120; 18 days remain.
    await paid(org.id, { spendCeilingCents: 5000 });
    for (let i = 10; i <= 21; i++) await day(org.id, `2026-11-${i}`, "10");
    await day(org.id, "2026-11-09", "1000"); // before the period: not counted
    const other = await library(org.id, 2 * GB, "hourly"); // 3.2 units a day
    const self = await library(org.id, 0, "daily");
    const limits = await loadOrgLimits(t.db, org.id, self.id, now);
    // 300 - 120 - 18 * 3.2 = 122.4 units over 18 days at weight 1 = 6.8 GB.
    expect(limits.plan).toBe("paid");
    expect(limits.otherLibrariesBytes).toBe(2 * GB);
    expect(limits.maxOrgBytes! - 2 * GB).toBe(6.8 * GB);
    expect(limits.capMessage(1)).toMatch(/spending limit of \$50\.00/);
    expect(limits.blocked).toBeNull();
    // The other library at its own price: hourly, 1.6 per GB-day.
    const forOther = await loadOrgLimits(t.db, org.id, other.id, now);
    expect(forOther.maxOrgBytes).toBe(Math.floor(((300 - 120) / 18 / 1.6) * GB));
  });

  it("caps a paid plan without a spending limit at its tier (N7: $50 until an invoice is paid)", async () => {
    const org = await fixtures(t.db).organization();
    await paid(org.id);
    const lib = await library(org.id, 5 * GB);
    // $50 = 300 units, nothing accrued, 18 days left: 300 / 18 GB at daily sync for this
    // period, but a 30-day period at that size must fit too (#201): 300 / 30 GB.
    expect((await loadOrgLimits(t.db, org.id, lib.id, now)).maxOrgBytes).toBe(10 * GB);
  });

  it("gives the free plan 100,000,000 bytes and three libraries", async () => {
    const org = await fixtures(t.db).organization();
    const lib = await library(org.id, 60_000_000);
    const limits = await loadOrgLimits(t.db, org.id, lib.id, now);
    expect(limits).toMatchObject({
      plan: "free",
      maxOrgBytes: FREE_TIER.maxStoredBytes,
      blocked: null,
    });
    expect(limits.capMessage(1)).toMatch(/free plan.s 100 MB/);
  });

  it("counts closed days only from usage of this organization", async () => {
    const a = await fixtures(t.db).organization();
    const b = await fixtures(t.db).organization();
    await paid(a.id, { spendCeilingCents: 500 });
    await paid(b.id);
    for (let i = 10; i <= 21; i++) await day(b.id, `2026-11-${i}`, "100");
    const lib = await library(a.id, 0);
    // $5 limit = 30 units: 30/18 GB over the 18 remaining days for a, and 30/30 GB for a
    // 30-day period (#201). b's 1,200 units would leave a nothing.
    expect((await loadOrgLimits(t.db, a.id, lib.id, now)).maxOrgBytes).toBe(GB);
    const rows = await t.db
      .select()
      .from(schema.usageDays)
      .where(and(eq(schema.usageDays.organizationId, a.id)));
    expect(rows).toHaveLength(0);
  });
});
