import { describe, expect, it } from "vitest";
import {
  BYTES_PER_GB,
  FREE_TIER,
  MAX_FILE_BYTES,
  MIN_BILLABLE_BYTES,
  MIN_BILLABLE_BYTES_HOURLY,
  MIN_BILLABLE_BYTES_LIVE,
  METER_UNIT_PRICE_CENTS_DECIMAL,
  MINIMUM_UNITS,
  addDays,
  billableBytes,
  billingWindow,
  calendarMonthWindow,
  ceilingAllowanceBytes,
  closedDays,
  dailyUnits,
  dayCloseInstant,
  effectiveFrequency,
  formatBytes,
  frequencyWeight,
  invoiceCents,
  meterIdentifier,
  meterValue,
  projectWindow,
  remainingDays,
  unitsForCeiling,
  usageCents,
  usageLineCents,
  weightedGbDays,
  PAID_MINIMUM_CENTS,
} from "../src/index";

const GB = 1_000_000_000;

describe("units: decimal everywhere (D5, D6)", () => {
  it("defines 1 GB as 10^9 bytes, the free tier as 10^8 and the file cap as 10^6", () => {
    expect(BYTES_PER_GB).toBe(1_000_000_000);
    expect(FREE_TIER.maxStoredBytes).toBe(100_000_000);
    expect(MAX_FILE_BYTES).toBe(1_000_000);
  });

  it("formats bytes in decimal units", () => {
    expect(formatBytes(0)).toBe("0 MB");
    expect(formatBytes(999)).toBe("999 bytes");
    expect(formatBytes(1_000)).toBe("1 KB");
    expect(formatBytes(1_000_000)).toBe("1 MB");
    expect(formatBytes(100_000_000)).toBe("100 MB");
    expect(formatBytes(1_500_000_000)).toBe("1.5 GB");
    expect(formatBytes(1_000_000_000)).toBe("1 GB");
    // 1 GiB is 1.07 GB, not "1 GB".
    expect(formatBytes(1024 ** 3)).toBe("1.1 GB");
  });
});

describe("sync frequency by plan (D6, D33, #377)", () => {
  it("syncs a free organization every 5 minutes whatever is stored, a paid one as stored", () => {
    for (const stored of ["daily", "hourly", "live"] as const) {
      expect(effectiveFrequency(false, stored)).toBe("live");
      expect(effectiveFrequency(true, stored)).toBe(stored);
    }
    expect(FREE_TIER.allowedFrequencies).toEqual(["live"]);
  });
});

describe("weights and GB-days", () => {
  it("weights hourly and live relative to daily", () => {
    expect(frequencyWeight("daily")).toBe(1);
    expect(frequencyWeight("hourly")).toBe(1.6);
    expect(frequencyWeight("live")).toBe(2.4);
  });

  it("sums weighted GB-days in decimal GB", () => {
    expect(
      weightedGbDays([
        { storedBytes: GB, syncFrequency: "daily" },
        { storedBytes: GB / 2, syncFrequency: "live" },
      ]),
    ).toBeCloseTo(2.2);
    expect(dailyUnits(250_000_000, "hourly")).toBeCloseTo(0.4);
  });
});

describe("billable-size floor for frequent syncs", () => {
  it("bills hourly libraries for at least 10 MB and 5-minute ones for 20 MB; daily has none", () => {
    expect(MIN_BILLABLE_BYTES_HOURLY).toBe(10_000_000);
    expect(MIN_BILLABLE_BYTES_LIVE).toBe(20_000_000);
    expect(MIN_BILLABLE_BYTES.daily).toBe(0);
    expect(billableBytes(1_000, "daily")).toBe(1_000);
    expect(billableBytes(1_000, "hourly")).toBe(10_000_000);
    expect(billableBytes(0, "live")).toBe(20_000_000);
    expect(billableBytes(50_000_000, "hourly")).toBe(50_000_000);
  });

  it("applies the floor in daily units and weighted GB-days", () => {
    // 1 MB hourly is billed as 10 MB: 0.01 GB x 1.6.
    expect(dailyUnits(1_000_000, "hourly")).toBeCloseTo(0.016, 9);
    // An empty 5-minute library still costs 0.02 GB x 2.4 a day.
    expect(dailyUnits(0, "live")).toBeCloseTo(0.048, 9);
    expect(dailyUnits(1_000_000, "daily")).toBeCloseTo(0.001, 9);
    expect(
      weightedGbDays([
        { storedBytes: 1_000_000, syncFrequency: "hourly" },
        { storedBytes: 0, syncFrequency: "live" },
        { storedBytes: 0, syncFrequency: "daily" },
      ]),
    ).toBeCloseTo(0.064, 9);
    // Above the floor nothing changes.
    expect(dailyUnits(GB, "hourly")).toBeCloseTo(1.6, 9);
  });
});

describe("invoice arithmetic (the Stripe graduated price)", () => {
  it("prices one GB-day at $5/30 with 12 decimals", () => {
    expect(METER_UNIT_PRICE_CENTS_DECIMAL).toBe("16.666666666667");
    expect(MINIMUM_UNITS).toBe(30);
  });

  it("charges exactly $5.00 for 1 GB at daily sync over a 30-day month", () => {
    expect(invoiceCents(30 * dailyUnits(GB, "daily"))).toBe(500);
  });

  it("splits a period into the $5 in advance and a usage line after it, never $5 twice (N7)", () => {
    // 1 GB daily for 30 days: $5.00 at the start of the period, $0.00 of usage after it.
    expect(PAID_MINIMUM_CENTS).toBe(500);
    expect(usageLineCents(30 * dailyUnits(GB, "daily"))).toBe(0);
    expect(invoiceCents(30)).toBe(PAID_MINIMUM_CENTS + usageLineCents(30));
    // Zero usage: only the minimum, already paid in advance.
    expect(usageLineCents(0)).toBe(0);
    // 31 days: one unit above the 30 included = 16.67 cents, rounded once: $0.17.
    expect(usageLineCents(31)).toBe(17);
    expect(invoiceCents(31)).toBe(517);
    // 10 GB hourly for 30 days = 480 units: $5 + 450 x $5/30 = $80.
    expect(usageLineCents(480)).toBe(7500);
    expect(invoiceCents(480)).toBe(8000);
  });

  it("applies the $5 minimum below 30 units, including zero", () => {
    expect(invoiceCents(0)).toBe(500);
    expect(invoiceCents(-3)).toBe(500);
    expect(invoiceCents(12.5)).toBe(500);
    // 1 GB daily in a 28-day month would be $4.67: the minimum applies.
    expect(invoiceCents(28)).toBe(500);
  });

  it("bills months of different lengths by their days", () => {
    expect(invoiceCents(31)).toBe(517); // 500 + 16.67 rounded to the cent
    expect(invoiceCents(30 * 2)).toBe(1000);
    // 10 GB hourly for 30 days = $80; live = $120.
    expect(invoiceCents(30 * dailyUnits(10 * GB, "hourly"))).toBe(8000);
    expect(invoiceCents(30 * dailyUnits(10 * GB, "live"))).toBe(12_000);
    // 2.5 GB daily for 31 days = 77.5 units = $12.92.
    expect(invoiceCents(77.5)).toBe(1292);
  });

  it("keeps usage without the minimum for per-library cost so far", () => {
    expect(usageCents(3)).toBeCloseTo(50, 6);
    expect(usageCents(0)).toBe(0);
  });

  it("inverts the invoice for a spending limit", () => {
    expect(unitsForCeiling(500)).toBe(30);
    expect(unitsForCeiling(5000)).toBeCloseTo(300, 6);
    expect(unitsForCeiling(499)).toBe(0);
    expect(invoiceCents(unitsForCeiling(5000))).toBe(5000);
  });
});

describe("days and periods", () => {
  it("bills a day in the period containing its close", () => {
    expect(dayCloseInstant("2026-11-30").toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });

  it("uses the Stripe period when it contains now, else the calendar month", () => {
    const now = new Date("2026-11-22T12:00:00Z");
    const period = {
      start: new Date("2026-11-10T09:30:00Z"),
      end: new Date("2026-12-10T09:30:00Z"),
    };
    expect(billingWindow(now, period)).toEqual(period);
    expect(billingWindow(now, { start: null, end: null })).toEqual(calendarMonthWindow(now));
    expect(calendarMonthWindow(now)).toEqual({
      start: new Date("2026-11-01T00:00:00Z"),
      end: new Date("2026-12-01T00:00:00Z"),
    });
  });

  it("counts closed and remaining days of a period", () => {
    const now = new Date("2026-11-22T12:00:00Z");
    const w = { start: new Date("2026-11-10T09:30:00Z"), end: new Date("2026-12-10T09:30:00Z") };
    // Days 10..21 have closed (the 10th closes on the 11th, after the start).
    expect(closedDays(w, now)).toEqual({ firstDay: "2026-11-10", lastDay: "2026-11-21" });
    // Today (22nd) through Dec 9th close before Dec 10 09:30: 18 days.
    expect(remainingDays(w, now)).toBe(18);
    // A period ending before today closes leaves nothing in it.
    expect(remainingDays({ start: w.start, end: new Date("2026-11-22T20:00:00Z") }, now)).toBe(0);
    // November: days 1..21 closed, 22..30 remaining.
    const m = calendarMonthWindow(now);
    expect(closedDays(m, now)).toEqual({ firstDay: "2026-11-01", lastDay: "2026-11-21" });
    expect(remainingDays(m, now)).toBe(9);
  });
});

describe("projection and the spending limit", () => {
  it("projects closed days plus today's size for each remaining day", () => {
    expect(projectWindow({ accruedUnits: 12, dailyUnits: 1, remainingDays: 18 })).toEqual({
      units: 30,
      cents: 500,
    });
    expect(projectWindow({ accruedUnits: 20, dailyUnits: 2.4, remainingDays: 10 }).cents).toBe(
      invoiceCents(44),
    );
  });

  it("turns the remaining limit into a byte allowance for one library", () => {
    // $50 limit = 300 units. Nothing accrued, 30 days left, no other library: 10 GB daily.
    expect(
      ceilingAllowanceBytes({
        ceilingCents: 5000,
        accruedUnits: 0,
        otherDailyUnits: 0,
        remainingDays: 30,
        frequency: "daily",
      }),
    ).toBe(10 * GB);
    // The same limit at live sync buys 10 / 2.4 GB.
    expect(
      ceilingAllowanceBytes({
        ceilingCents: 5000,
        accruedUnits: 0,
        otherDailyUnits: 0,
        remainingDays: 30,
        frequency: "live",
      }),
    ).toBe(Math.floor((10 / 2.4) * GB));
    // 150 units already used and another library using 2 units a day for 15 days: 120 left
    // over 15 days = 8 GB daily.
    expect(
      ceilingAllowanceBytes({
        ceilingCents: 5000,
        accruedUnits: 150,
        otherDailyUnits: 2,
        remainingDays: 15,
        frequency: "daily",
      }),
    ).toBe(8 * GB);
    // Over the limit already, or a limit under the minimum: nothing may grow.
    expect(
      ceilingAllowanceBytes({
        ceilingCents: 5000,
        accruedUnits: 400,
        otherDailyUnits: 0,
        remainingDays: 5,
        frequency: "daily",
      }),
    ).toBe(0);
    expect(
      ceilingAllowanceBytes({
        ceilingCents: 0,
        accruedUnits: 0,
        otherDailyUnits: 0,
        remainingDays: 30,
        frequency: "daily",
      }),
    ).toBe(0);
  });
});

describe("meter events", () => {
  it("uses a stable identifier per organization and day, and a compact value", () => {
    expect(meterIdentifier("org1", "2026-11-21")).toBe("shoko_org1_2026-11-21");
    expect(meterIdentifier("x".repeat(120), "2026-11-21").length).toBeLessThanOrEqual(100);
    expect(meterValue("1.600000")).toBe("1.6");
    expect(meterValue("2.000000")).toBe("2");
    expect(meterValue("0.000001")).toBe("0.000001");
  });
});
