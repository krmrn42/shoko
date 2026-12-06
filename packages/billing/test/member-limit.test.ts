/**
 * #375 (D33): members an organization may have, by plan and by the switch. The switch is
 * off until the Team plan and the public text exist (#379, #381).
 */
import { describe, expect, it } from "vitest";
import { FREE_MEMBER_LIMIT, FREE_MEMBER_LIMIT_ON, memberLimitFor } from "../src/units";

describe("memberLimitFor", () => {
  it.each([
    { paid: false, on: true, limit: 2 },
    { paid: true, on: true, limit: null },
    { paid: false, on: false, limit: null },
    { paid: true, on: false, limit: null },
  ])("paid $paid, switch on $on: $limit", ({ paid, on, limit }) => {
    expect(memberLimitFor(paid, on)).toBe(limit);
  });

  it("is 2 on Free, owner included, and ships switched off", () => {
    expect(FREE_MEMBER_LIMIT).toBe(2);
    expect(FREE_MEMBER_LIMIT_ON).toBe(false);
    expect(memberLimitFor(false)).toBeNull();
  });
});
