/**
 * Issue #277: when a paid organization's projected bill for the period reaches its spending
 * limit. One row per case of the rule, with the date fixed: the period's first day, a day
 * in the middle and its last day.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema, type Database } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  budgetStatus,
  ceilingAllowanceBytes,
  ceilingMessage,
  MIN_SPEND_CEILING_CENTS,
  SPENDING_LIMIT_MARK,
  spendingLimitPhrase,
} from "../src/index";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;
beforeAll(async () => {
  ({ db, close, truncateAll } = await setupTestDatabase());
});
beforeEach(() => truncateAll());
afterAll(() => close());

const GB = 1_000_000_000;
const periodStart = new Date("2026-12-01T00:00:00Z");
const periodEnd = new Date("2027-01-01T00:00:00Z");
/** The first day: 31 days still to close (today included). */
const firstDay = new Date("2026-12-01T10:00:00Z");

async function paidOrg(
  values: Partial<typeof schema.subscriptions.$inferInsert> = {},
  libraries: Array<{ bytes: number; frequency?: "daily" | "hourly" | "live" }> = [],
) {
  const f = fixtures(db);
  const org = await f.organization("Acme");
  await db.insert(schema.subscriptions).values({
    organizationId: org.id,
    plan: "paid",
    state: "active",
    spendCeilingCents: 5_000,
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    ...values,
  });
  const libs = [];
  for (const l of libraries) {
    const lib = await f.library(org.id);
    await db
      .update(schema.libraries)
      .set({ storedBytes: l.bytes, syncFrequency: l.frequency ?? "daily" })
      .where(eq(schema.libraries.id, lib.id));
    libs.push(lib);
  }
  return { org, libs };
}

describe("budgetStatus: has the projected bill reached the spending limit (issue #277)", () => {
  it("is null for a free organization, whatever it stores", async () => {
    const f = fixtures(db);
    const org = await f.organization();
    const lib = await f.library(org.id);
    await db
      .update(schema.libraries)
      .set({ storedBytes: 500 * GB })
      .where(eq(schema.libraries.id, lib.id));
    expect(await budgetStatus(db, org.id, firstDay)).toBeNull();
    // A paid plan that ended is free again.
    await db.insert(schema.subscriptions).values({
      organizationId: org.id,
      plan: "free",
      state: "canceled",
      spendCeilingCents: 500,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    });
    expect(await budgetStatus(db, org.id, firstDay)).toBeNull();
  });

  it("is null while the Stripe period is unknown or over (the renewal has not arrived yet)", async () => {
    const { org } = await paidOrg({ currentPeriodStart: null, currentPeriodEnd: null }, [
      { bytes: 100 * GB },
    ]);
    expect(await budgetStatus(db, org.id, firstDay)).toBeNull();
    await db
      .update(schema.subscriptions)
      .set({ currentPeriodStart: periodStart, currentPeriodEnd: periodEnd })
      .where(eq(schema.subscriptions.organizationId, org.id));
    expect(await budgetStatus(db, org.id, periodEnd)).toBeNull();
    expect(await budgetStatus(db, org.id, firstDay)).not.toBeNull();
  });

  it("first day, under the limit: 9 GB daily for 31 days is $46.50 of $50", async () => {
    const { org } = await paidOrg({}, [{ bytes: 9 * GB }]);
    const s = await budgetStatus(db, org.id, firstDay);
    expect(s).toMatchObject({
      period: { start: periodStart, end: periodEnd },
      ceilingCents: 5_000,
      tierLimited: null,
      projectedCents: 4_650,
      // 30 days at 9 GB daily.
      nextPeriodCents: 4_500,
      cappedLibraries: 0,
      reached: false,
    });
  });

  it("first day, the projection reaches the limit: 12 GB daily is $62.00, next period $60.00", async () => {
    const { org } = await paidOrg({}, [{ bytes: 12 * GB }]);
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({
      projectedCents: 6_200,
      nextPeriodCents: 6_000,
      reached: true,
    });
  });

  it("the boundary: a projection exactly at the limit has reached it, a cent under has not", async () => {
    // 5 GB-days a day for 31 days, plus the minimum: 500 + (155 - 30) x 16.67 = $25.83.
    const { org } = await paidOrg({ spendCeilingCents: 2_583 }, [{ bytes: 5 * GB }]);
    const at = await budgetStatus(db, org.id, firstDay);
    expect(at).toMatchObject({ projectedCents: 2_583, reached: true });
    await db
      .update(schema.subscriptions)
      .set({ spendCeilingCents: 2_584 })
      .where(eq(schema.subscriptions.organizationId, org.id));
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({ reached: false });
  });

  it("at the $5 floor, the minimum alone has not reached it: only past the 30 GB-days it includes, where the sync stops (review of #307)", async () => {
    // A 30-day period, so the minimum's 30 GB-days are exactly 1 GB daily from the first day.
    const end = new Date("2026-12-31T00:00:00Z");
    const { org, libs } = await paidOrg(
      { spendCeilingCents: MIN_SPEND_CEILING_CENTS, currentPeriodEnd: end },
      [{ bytes: 0 }],
    );
    const setBytes = (bytes: number) =>
      db
        .update(schema.libraries)
        .set({ storedBytes: bytes })
        .where(eq(schema.libraries.id, libs[0]!.id));
    // The sync's stop: the library may grow to exactly 1 GB.
    expect(
      ceilingAllowanceBytes({
        ceilingCents: MIN_SPEND_CEILING_CENTS,
        accruedUnits: 0,
        otherDailyUnits: 0,
        remainingDays: 30,
        frequency: "daily",
      }),
    ).toBe(GB);
    // Nothing indexed: the bill is the $5 minimum, which is the limit, and it is not reached.
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({
      ceilingCents: 500,
      projectedCents: 500,
      projectionReached: false,
      reached: false,
    });
    // A byte under what the sync allows: still $5, still not reached.
    await setBytes(GB - 1);
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({
      projectedCents: 500,
      reached: false,
    });
    // At what the sync allows: no room left, so reached, with the bill still $5.
    await setBytes(GB);
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({
      projectedCents: 500,
      projectionReached: true,
      reached: true,
    });
  });

  it("in the middle: closed days count as recorded, the rest at today's size", async () => {
    const { org } = await paidOrg({}, [{ bytes: 2 * GB }]);
    // Fifteen closed days of 20 GB-days each: 300 units so far.
    for (let d = 1; d <= 15; d++) {
      await db.insert(schema.usageDays).values({
        organizationId: org.id,
        day: `2026-12-${String(d).padStart(2, "0")}`,
        storedBytes: 20 * GB,
        weightedGbDays: "20",
      });
    }
    const mid = new Date("2026-12-16T12:00:00Z");
    // 300 + 2 x 16 days = 332 units: 500 + 302 x 16.67 = $55.33.
    expect(await budgetStatus(db, org.id, mid)).toMatchObject({
      projectedCents: 5_533,
      nextPeriodCents: 1_000,
      reached: true,
    });
  });

  it("last day: one day left, so only the closed days and today count", async () => {
    const { org } = await paidOrg({}, [{ bytes: 40 * GB }]);
    const lastDay = new Date("2026-12-31T22:00:00Z");
    // 40 units today alone: 500 + 10 x 16.67 = $6.67, under $50; the next period is $200.
    expect(await budgetStatus(db, org.id, lastDay)).toMatchObject({
      projectedCents: 667,
      nextPeriodCents: 20_000,
      reached: false,
    });
  });

  it("weights hourly and every-5-minutes libraries, and leaves out libraries being deleted", async () => {
    const { org, libs } = await paidOrg({ spendCeilingCents: 100_000 }, [
      { bytes: 1 * GB, frequency: "hourly" },
      { bytes: 1 * GB, frequency: "live" },
      { bytes: 50 * GB },
    ]);
    await db
      .update(schema.libraries)
      .set({ deletionRequestedAt: new Date(), status: "deleting" })
      .where(eq(schema.libraries.id, libs[2]!.id));
    // (1.6 + 2.4) x 30 = 120 units: 500 + 90 x 16.67 = $20.00.
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({ nextPeriodCents: 2_000 });
  });

  it("a library the limit left content out of this period has reached it, though the projection is under", async () => {
    const { org, libs } = await paidOrg({}, [{ bytes: 9 * GB }]);
    const capped = {
      status: "limit_reached" as const,
      lastError: ceilingMessage(5_000, 3),
      lastSyncedAt: new Date("2026-12-01T09:00:00Z"),
    };
    await db.update(schema.libraries).set(capped).where(eq(schema.libraries.id, libs[0]!.id));
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({
      projectedCents: 4_650,
      cappedLibraries: 1,
      projectionReached: false,
      reached: true,
    });
    // Review L2: held back under a $40 limit the owner has since raised to today's $50.
    await db
      .update(schema.libraries)
      .set({ lastError: ceilingMessage(4_000, 3) })
      .where(eq(schema.libraries.id, libs[0]!.id));
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({
      ceilingCents: 5_000,
      cappedLibraries: 0,
      reached: false,
    });
    await db
      .update(schema.libraries)
      .set({ lastError: capped.lastError })
      .where(eq(schema.libraries.id, libs[0]!.id));
    // Left out in the previous period, and not synced since: not this period's.
    await db
      .update(schema.libraries)
      .set({ lastSyncedAt: new Date("2026-11-30T23:00:00Z") })
      .where(eq(schema.libraries.id, libs[0]!.id));
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({
      cappedLibraries: 0,
      reached: false,
    });
    // Another cap's message is not the spending limit.
    await db
      .update(schema.libraries)
      .set({ lastSyncedAt: capped.lastSyncedAt, lastError: "The free plan's 100 MB is full" })
      .where(eq(schema.libraries.id, libs[0]!.id));
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({ reached: false });
  });

  it("uses the limit in force: the owner's, capped by the payment history's tier (N7)", async () => {
    const { org } = await paidOrg({ spendCeilingCents: 40_000 }, [{ bytes: 12 * GB }]);
    const s = await budgetStatus(db, org.id, firstDay);
    expect(s).toMatchObject({ ceilingCents: 5_000, reached: true });
    expect(s!.tierLimited).toMatchObject({ maxCents: 5_000, next: { paidInvoices: 1 } });
    // No limit set counts as the maximum, still capped by the tier.
    await db
      .update(schema.subscriptions)
      .set({ spendCeilingCents: null })
      .where(eq(schema.subscriptions.organizationId, org.id));
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({ ceilingCents: 5_000 });
  });

  it("covers a paid organization whose payment is failing (its limit is the first tier)", async () => {
    const { org } = await paidOrg(
      { state: "past_due", pastDueSince: new Date("2026-11-30T00:00:00Z") },
      [{ bytes: 12 * GB }],
    );
    expect(await budgetStatus(db, org.id, firstDay)).toMatchObject({
      ceilingCents: 5_000,
      reached: true,
    });
  });
});

describe("the spending limit's message", () => {
  it("carries the mark the alert looks for", () => {
    expect(ceilingMessage(5_000, 1)).toContain(SPENDING_LIMIT_MARK);
    // ...and names the limit, so a later, higher limit does not match it (review L2).
    expect(ceilingMessage(5_000, 1)).toContain(spendingLimitPhrase(5_000));
    expect(spendingLimitPhrase(5_000)).toBe("monthly spending limit of $50.00");
    expect(ceilingMessage(5_000, 1)).not.toContain(spendingLimitPhrase(50_000));
  });
});
