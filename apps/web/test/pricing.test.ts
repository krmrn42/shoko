import { describe, expect, it } from "vitest";
import { monthlyPrice } from "../app/(marketing)/_lib/pricing";

describe("monthlyPrice", () => {
  it("is free inside the free tier with daily sync", () => {
    expect(monthlyPrice(0.1, "daily")).toMatchObject({ total: 0, free: true });
    expect(monthlyPrice(0, "daily").total).toBe(0);
  });

  it("applies the $5 minimum", () => {
    expect(monthlyPrice(0.5, "daily")).toMatchObject({ total: 5, minimumApplied: true });
    expect(monthlyPrice(0.05, "hourly")).toMatchObject({ total: 5, minimumApplied: true });
  });

  it("multiplies by rate above the minimum", () => {
    expect(monthlyPrice(10, "daily").total).toBe(50);
    expect(monthlyPrice(10, "hourly").total).toBe(80);
    expect(monthlyPrice(10, "live").total).toBe(120);
  });

  it("is not free above 100 MB or with faster sync", () => {
    expect(monthlyPrice(0.2, "daily").free).toBe(false);
    expect(monthlyPrice(0.05, "live").free).toBe(false);
  });

  it("bills hourly as at least 10 MB and every 5 minutes as at least 20 MB", () => {
    expect(monthlyPrice(0.001, "hourly").usage).toBeCloseTo(0.01 * 8, 9);
    expect(monthlyPrice(0, "live").usage).toBeCloseTo(0.02 * 12, 9);
    expect(monthlyPrice(0.05, "hourly").usage).toBeCloseTo(0.05 * 8, 9);
    expect(monthlyPrice(0.001, "daily").usage).toBe(0); // free tier
  });

  it("treats invalid sizes as zero", () => {
    expect(monthlyPrice(Number.NaN, "daily").total).toBe(0);
    expect(monthlyPrice(-3, "daily").total).toBe(0);
  });
});
