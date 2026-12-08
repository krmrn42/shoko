import { describe, expect, it } from "vitest";
import {
  BYTES_PER_GB,
  FREE_TIER,
  MAX_FILE_BYTES,
  billingWindow,
  calendarMonthWindow,
  formatBytes,
  usageDay,
} from "../src/index";

describe("units: decimal everywhere (D6, D33)", () => {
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

describe("days and periods", () => {
  it("names the UTC day", () => {
    expect(usageDay(new Date("2026-11-30T23:59:59Z"))).toBe("2026-11-30");
    expect(usageDay(new Date("2026-12-01T00:00:00Z"))).toBe("2026-12-01");
  });

  it("uses the Stripe period when it contains now, else the calendar month", () => {
    const now = new Date("2026-11-22T12:00:00Z");
    const period = {
      start: new Date("2026-11-10T09:30:00Z"),
      end: new Date("2026-12-10T09:30:00Z"),
    };
    expect(billingWindow(now, period)).toEqual(period);
    expect(billingWindow(now, { start: null, end: null })).toEqual(calendarMonthWindow(now));
    expect(billingWindow(now, null)).toEqual(calendarMonthWindow(now));
    expect(calendarMonthWindow(now)).toEqual({
      start: new Date("2026-11-01T00:00:00Z"),
      end: new Date("2026-12-01T00:00:00Z"),
    });
  });

  it("on a period's first instant and its last, the period; at its end, the calendar month", () => {
    const period = {
      start: new Date("2026-11-10T09:30:00Z"),
      end: new Date("2026-12-10T09:30:00Z"),
    };
    expect(billingWindow(period.start, period)).toEqual(period);
    expect(billingWindow(new Date(period.end.getTime() - 1), period)).toEqual(period);
    expect(billingWindow(period.end, period)).toEqual(calendarMonthWindow(period.end));
  });
});
