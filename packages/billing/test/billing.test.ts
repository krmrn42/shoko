import { describe, expect, it } from "vitest";
import { frequencyWeight, weightedGbDays } from "../src/index";

describe("billing weights (D5)", () => {
  it("weights hourly and live relative to daily", () => {
    expect(frequencyWeight("daily")).toBe(1);
    expect(frequencyWeight("hourly")).toBe(1.6);
    expect(frequencyWeight("live")).toBe(2.4);
  });

  it("sums weighted GB-days", () => {
    const GB = 1024 ** 3;
    expect(
      weightedGbDays([
        { storedBytes: GB, syncFrequency: "daily" },
        { storedBytes: GB / 2, syncFrequency: "live" },
      ]),
    ).toBeCloseTo(2.2);
  });
});
