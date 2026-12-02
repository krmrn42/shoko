import { describe, expect, it } from "vitest";
import { createTokenBucket } from "../src/rate-limit";

describe("createTokenBucket", () => {
  it("allows a burst of `capacity`, then says how many seconds until the next token", () => {
    const bucket = createTokenBucket({ capacity: 3, refillPerSecond: 0.5 });
    expect([0, 0, 0].map(() => bucket.take("a", 0))).toEqual([0, 0, 0]);
    expect(bucket.take("a", 0)).toBe(2);
    expect(bucket.take("b", 0)).toBe(0);
  });

  it("refills at `refillPerSecond`, never past `capacity`", () => {
    const bucket = createTokenBucket({ capacity: 2, refillPerSecond: 1 });
    bucket.take("a", 0);
    bucket.take("a", 0);
    expect(bucket.take("a", 999)).toBe(1);
    expect(bucket.take("a", 1999)).toBe(0);
    expect(bucket.take("a", 100_000)).toBe(0);
    expect(bucket.take("a", 100_000)).toBe(0);
    expect(bucket.take("a", 100_000)).toBe(1);
  });

  it("forgets the least recently used key beyond `maxKeys`", () => {
    const bucket = createTokenBucket({ capacity: 1, refillPerSecond: 0.001, maxKeys: 2 });
    bucket.take("a", 0);
    bucket.take("b", 0);
    bucket.take("c", 0);
    // "a" was dropped, so it starts with a full bucket again; "c" is still spent.
    expect(bucket.take("a", 0)).toBe(0);
    expect(bucket.take("c", 0)).toBeGreaterThan(0);
  });
});
