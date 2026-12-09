import { describe, expect, it } from "vitest";
import { monthlyPrice } from "../app/(marketing)/_lib/pricing";

describe("monthlyPrice", () => {
  // #377: the free plan syncs every 5 minutes, so 100 MB or less is free at every frequency.
  it.each(["daily", "hourly", "live"] as const)("is free up to 100 MB: %s", (f) => {
    expect(monthlyPrice(0.1, f)).toMatchObject({ total: 0, usage: 0, free: true });
    expect(monthlyPrice(0.05, f)).toMatchObject({ total: 0, free: true });
    expect(monthlyPrice(0, f).total).toBe(0);
    expect(monthlyPrice(0.101, f)).toMatchObject({ total: 5, minimumApplied: true, free: false });
  });

  it("applies the $5 minimum", () => {
    expect(monthlyPrice(0.5, "daily")).toMatchObject({ total: 5, minimumApplied: true });
    expect(monthlyPrice(0.5, "hourly")).toMatchObject({ total: 5, minimumApplied: true });
  });

  it("multiplies by rate above the minimum", () => {
    expect(monthlyPrice(10, "daily").total).toBe(50);
    expect(monthlyPrice(10, "hourly").total).toBe(80);
    expect(monthlyPrice(10, "live").total).toBe(120);
  });

  it("is not free above 100 MB", () => {
    expect(monthlyPrice(0.2, "daily").free).toBe(false);
    expect(monthlyPrice(0.2, "live")).toMatchObject({ free: false, total: 5 });
    expect(monthlyPrice(0.2, "live").usage).toBeCloseTo(0.2 * 12, 9);
  });

  it("treats invalid sizes as zero", () => {
    expect(monthlyPrice(Number.NaN, "daily").total).toBe(0);
    expect(monthlyPrice(-3, "daily").total).toBe(0);
  });
});
