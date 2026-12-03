import { describe, expect, it } from "vitest";
import { formatCents } from "../lib/format";

describe("formatCents", () => {
  it("writes dollars with cents, and thousands grouped (journey-tester F3 on #345)", () => {
    expect(formatCents(500)).toBe("$5.00");
    expect(formatCents(1_234)).toBe("$12.34");
    expect(formatCents(10_000_000)).toBe("$100,000.00");
    expect(formatCents(1_234.6)).toBe("$12.35");
  });
});
