/**
 * Issue #201: what the spending limit does to a sync, one row per case of the rule, on the
 * first day, in the middle and on the last day of a 31-day period (the clock is fixed).
 *
 * The rule (D5, the owner's decision of 2026-12-01): on the paid plan the limit is a budget
 * that alerts and does not block. Only the N7 hold stops growth: until the organization has
 * paid one invoice that charged for usage, and while a payment is failing. Under the hold a
 * library may grow only as far as keeps both this period's projected bill and a 30-day
 * period at today's size within the limit. The free plan's 100 MB does not change (D6).
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schema, type Database } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  FREE_TIER,
  budgetStatus,
  ceilingMessage,
  ceilingTier,
  dailyUnits,
  embedBudgetPeriod,
  holdAllowanceBytes,
  holdEmbedBudget,
  holdEmbedBytes,
  invoiceCents,
  limitStopsGrowth,
  loadOrgLimits,
  nextPeriodUnits,
  projectWindow,
  remainingDays,
  spendingLimitPhrase,
} from "../src/index";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;
beforeAll(async () => {
  ({ db, close, truncateAll } = await setupTestDatabase());
});
beforeEach(() => truncateAll());
afterEach(() => vi.useRealTimers());
afterAll(() => close());

const GB = 1_000_000_000;
const periodStart = new Date("2026-12-01T00:00:00Z");
const periodEnd = new Date("2027-01-01T00:00:00Z");
const period = { start: periodStart, end: periodEnd };
const DAYS = [
  ["the first day", new Date("2026-12-01T10:00:00Z"), 31],
  ["the middle", new Date("2026-12-16T12:00:00Z"), 16],
  ["the last day", new Date("2026-12-31T22:00:00Z"), 1],
] as const;

type Standing = "established" | "new" | "established, payment failing";

async function paidOrg(standing: Standing, bytes: number, frequency = "daily" as const) {
  const f = fixtures(db);
  const org = await f.organization("Acme");
  await db.insert(schema.subscriptions).values({
    organizationId: org.id,
    plan: "paid",
    state: standing === "established, payment failing" ? "past_due" : "active",
    pastDueSince: standing === "established, payment failing" ? periodStart : null,
    spendCeilingCents: 5_000,
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
  });
  if (standing !== "new") {
    // One invoice that charged for usage, paid in full: the hold has ended (N7, F5).
    await db.insert(schema.billingPaidInvoices).values({
      stripeInvoiceId: `in_${org.id.slice(0, 8)}`,
      organizationId: org.id,
      amountPaidCents: 600,
      paidAt: new Date("2026-11-30T00:00:00Z"),
    });
  }
  const lib = await f.library(org.id);
  await db
    .update(schema.libraries)
    .set({ storedBytes: bytes, syncFrequency: frequency })
    .where(eq(schema.libraries.id, lib.id));
  return { org, lib };
}

describe("limitStopsGrowth: the N7 hold", () => {
  it("holds until one invoice that charged for usage is paid, and again while a payment fails", () => {
    expect(limitStopsGrowth(ceilingTier(0))).toBe(true);
    expect(limitStopsGrowth(ceilingTier(1))).toBe(false);
    expect(limitStopsGrowth(ceilingTier(3))).toBe(false);
    expect(limitStopsGrowth({ ...ceilingTier(3), pastDue: true })).toBe(true);
  });
});

describe.each(DAYS)("the spending limit on %s of a period", (_, now, daysLeft) => {
  it("an established paid organization: no byte limit; content past the limit is indexed and counted", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now });
    // 40 GB daily: $200 for 30 days against a $50 limit.
    const { org, lib } = await paidOrg("established", 40 * GB);
    expect(remainingDays(period, now)).toBe(daysLeft);
    const limits = await loadOrgLimits(db, org.id, lib.id, now);
    expect(limits).toMatchObject({ plan: "paid", maxOrgBytes: null, blocked: null });
    // The bill counts every byte, and the limit says so without stopping anything.
    const status = await budgetStatus(db, org.id, now);
    expect(status).toMatchObject({
      stopsGrowth: false,
      nextPeriodCents: 20_000,
      nextPeriodReached: true,
      cappedLibraries: 0,
      reached: true,
    });
    expect(status!.projectedCents).toBe(invoiceCents(40 * daysLeft));
  });

  it("a new paid organization (the N7 hold): grows only as far as this period and the next 30 days stay within the limit", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now });
    const { org, lib } = await paidOrg("new", 0);
    const limits = await loadOrgLimits(db, org.id, lib.id, now);
    // $50 buys 300 GB-days: 10 GB daily for 30 days. With 31 days left the period binds.
    const allowance = limits.maxOrgBytes!;
    expect(allowance).toBe(Math.floor((300 / Math.max(daysLeft, 30)) * GB));
    // At the allowance, neither bill passes $50 (N7): this period, and 30 days at that size.
    const units = dailyUnits(allowance, "daily");
    expect(
      projectWindow({ accruedUnits: 0, dailyUnits: units, remainingDays: daysLeft }).cents,
    ).toBeLessThanOrEqual(5_000);
    expect(invoiceCents(nextPeriodUnits(units))).toBeLessThanOrEqual(5_000);
    expect(limits.capMessage(2)).toBe(ceilingMessage(5_000, 2, ceilingTier(0)));
  });

  it("a paid organization whose payment is failing is held again, at the first tier", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now });
    const { org, lib } = await paidOrg("established, payment failing", 0);
    const limits = await loadOrgLimits(db, org.id, lib.id, now);
    expect(limits.maxOrgBytes).toBe(Math.floor((300 / Math.max(daysLeft, 30)) * GB));
    expect(limits.capMessage(1)).toContain("While a payment is failing");
  });

  it("the free plan still stops at 100 MB (D6)", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now });
    const f = fixtures(db);
    const org = await f.organization("Free");
    const lib = await f.library(org.id);
    const limits = await loadOrgLimits(db, org.id, lib.id, now);
    expect(limits).toMatchObject({ plan: "free", maxOrgBytes: FREE_TIER.maxStoredBytes });
  });
});

describe("the hold's allowance (holdAllowanceBytes)", () => {
  const base = { ceilingCents: 5_000, accruedUnits: 0, otherDailyUnits: 0 } as const;

  it("gives growth on a period's last day no more room than a full period's (#201: was 300 GB)", () => {
    expect(holdAllowanceBytes({ ...base, remainingDays: 1, frequency: "daily" })).toBe(10 * GB);
    expect(holdAllowanceBytes({ ...base, remainingDays: 1, frequency: "hourly" })).toBe(6.25 * GB);
    expect(holdAllowanceBytes({ ...base, remainingDays: 5, frequency: "daily" })).toBe(10 * GB);
  });

  it("is bound by this period when it has accrued more, or has more than 30 days left", () => {
    // 150 GB-days accrued, 16 days left: (300 - 150) / 16 = 9.375 GB.
    expect(
      holdAllowanceBytes({ ...base, accruedUnits: 150, remainingDays: 16, frequency: "daily" }),
    ).toBe(9.375 * GB);
    expect(holdAllowanceBytes({ ...base, remainingDays: 31, frequency: "daily" })).toBe(
      Math.floor((300 / 31) * GB),
    );
  });

  it("counts the other libraries in both bills, and is zero when they use it up", () => {
    // Others at 4 GB daily: (300 - 4 x 30) / 30 = 6 GB.
    expect(
      holdAllowanceBytes({ ...base, otherDailyUnits: 4, remainingDays: 2, frequency: "daily" }),
    ).toBe(6 * GB);
    expect(
      holdAllowanceBytes({ ...base, otherDailyUnits: 10, remainingDays: 2, frequency: "daily" }),
    ).toBe(0);
  });
});

describe("the sync's message under the hold", () => {
  it("names the limit, why it stops growth, and when it no longer will", () => {
    const m = ceilingMessage(5_000, 2);
    expect(m).toContain(spendingLimitPhrase(5_000));
    expect(m).toContain("this period or in 30 days at today's size");
    expect(m).toContain(
      "Until its first monthly invoice is paid, a new paid organization's limit is at most $50 and stops growth; after that, content past the limit is indexed and billed.",
    );
    expect(m).toContain("Until then, delete a library or narrow this one to index the rest.");
    // An owner's limit under the tier can still be raised.
    expect(ceilingMessage(2_000, 2)).toContain("raise the limit in Settings, Billing");
  });
});

describe("what the hold lets a period embed (review of #345)", () => {
  it("is what the limit pays to store at daily sync for 30 days, and the message says so", () => {
    expect(holdEmbedBytes(5_000)).toBe(10 * GB);
    expect(holdEmbedBytes(500)).toBe(1 * GB);
    expect(holdEmbedBytes(400)).toBe(0);
    const m = ceilingMessage(5_000, 1);
    expect(m).toContain(
      "or past the 10 GB of text it may send for indexing in a period (changed documents, titles and paths included)",
    );
    expect(m).toContain("so this sync did not add 1 new or changed document.");
  });

  it("is counted per Stripe period, and never by a calendar month before the renewal arrives", () => {
    const start = new Date("2026-12-15T10:00:00Z");
    const end = new Date("2027-01-15T10:00:00Z");
    const row = { currentPeriodStart: start, currentPeriodEnd: end };
    const at = (iso: string) => embedBudgetPeriod(row, new Date(iso));
    // Inside the period: the period, whatever the calendar month.
    for (const iso of ["2026-12-15T10:00:00Z", "2026-12-31T23:59:59Z", "2027-01-15T09:59:59Z"])
      expect(at(iso), iso).toEqual({ start, end });
    // Past its end, before the renewal's webhook: the next period, from where this one ended.
    const next = at("2027-01-15T10:00:00Z");
    expect(next.start).toEqual(end);
    expect(next.end.getTime() - next.start.getTime()).toBe(end.getTime() - start.getTime());
    expect(at("2027-01-16T00:00:00Z")).toEqual(next);
    // Its key is the one the renewal's period will have, so the budget does not restart.
    const org = "00000000-0000-0000-0000-000000000001";
    expect(holdEmbedBudget(org, next, 5_000).key).toBe(
      holdEmbedBudget(org, { start: end, end: new Date("2027-02-15T10:00:00Z") }, 5_000).key,
    );
    // No period at all (no subscription row): the calendar month.
    expect(embedBudgetPeriod(null, new Date("2027-01-20T00:00:00Z")).start).toEqual(
      new Date("2027-01-01T00:00:00Z"),
    );
  });
});
