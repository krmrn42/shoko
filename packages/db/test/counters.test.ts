/** Shared fixed-window counters (security review H2). */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { consumeCounter, deleteExpiredCounters, peekCounter } from "../src/counters";
import { setupTestDatabase } from "../src/testing";

let t: Awaited<ReturnType<typeof setupTestDatabase>>;
beforeAll(async () => {
  t = await setupTestDatabase();
});
beforeEach(() => t.truncateAll());
afterAll(() => t.close());

describe("consumeCounter", () => {
  it("never lets concurrent callers pass the limit together", async () => {
    const results = await Promise.all(
      Array.from({ length: 40 }, () =>
        consumeCounter(t.db, { key: "k", windowMs: 60_000, max: 10 }),
      ),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
    expect((await peekCounter(t.db, "k", 60_000)).count).toBe(10);
  });

  it("counts amounts (a byte budget) and refuses one that would overshoot", async () => {
    const o = { key: "bytes", windowMs: 86_400_000, max: 1000 };
    expect((await consumeCounter(t.db, { ...o, amount: 600 })).allowed).toBe(true);
    expect((await consumeCounter(t.db, { ...o, amount: 500 })).allowed).toBe(false);
    expect((await consumeCounter(t.db, { ...o, amount: 400 })).count).toBe(1000);
    expect((await consumeCounter(t.db, { ...o, amount: 2000, key: "other" })).allowed).toBe(false);
  });

  it("starts a new window when the old one is over, and cleans up", async () => {
    const at = (ms: number) => new Date(Date.UTC(2026, 10, 22) + ms);
    const o = { key: "w", windowMs: 1000, max: 1 };
    expect((await consumeCounter(t.db, { ...o, now: at(0) })).allowed).toBe(true);
    const refused = await consumeCounter(t.db, { ...o, now: at(500) });
    expect(refused).toMatchObject({ allowed: false, resetAt: at(1000) });
    expect((await consumeCounter(t.db, { ...o, now: at(1000) })).allowed).toBe(true);
    expect(await deleteExpiredCounters(t.db, at(5000))).toBe(1);
  });
});
