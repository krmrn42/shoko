/**
 * Security review N7: after a paid plan ends for non-payment, libraries over the free
 * allowance stop being searchable at the hide date and are deleted at the delete date,
 * through the tick. Before, a card that stopped paying kept everything indexed on free.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readableLibraryIds } from "@shoko/access";
import { createLogger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { runTick } from "../src/tick";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;
beforeAll(async () => {
  ({ db, close, truncateAll } = await setupTestDatabase());
});
beforeEach(() => truncateAll());
afterAll(() => close());

const DAY = 24 * 60 * 60_000;
const failedAt = new Date("2026-12-10T10:00:00Z");
const endedAt = new Date(failedAt.getTime() + 12 * DAY);
const logger = createLogger("test", "error", {}, () => {});

async function setup() {
  const f = fixtures(db);
  const org = await f.organization();
  const owner = await f.user("owner");
  await f.member(org.id, owner.id, "owner");
  // Five libraries created while paid; 60 MB + 30 MB fit the free plan, the rest do not.
  const libs: Array<{ id: string; name: string }> = [];
  for (const [i, size] of [60_000_000, 30_000_000, 20_000_000, 1_000, 2_000].entries()) {
    const l = await f.library(org.id, `lib-${i}`);
    await db
      .update(schema.libraries)
      .set({ storedBytes: size, createdAt: new Date(failedAt.getTime() - (10 - i) * DAY) })
      .where(eq(schema.libraries.id, l.id));
    libs.push(l);
  }
  await db.insert(schema.subscriptions).values({
    organizationId: org.id,
    plan: "free",
    state: "canceled",
    stripeCustomerId: "cus_np",
    stripeSubscriptionId: "sub_np",
    paymentFailedAt: failedAt,
    endedForNonpaymentAt: endedAt,
  });
  const deletions: Array<{ organizationId: string; libraryId: string }> = [];
  const tick = (at: Date) =>
    runTick({
      db,
      logger,
      enqueue: async () => {},
      enqueueDeletion: async (job) => {
        deletions.push(job);
      },
      sliceBudgetMs: 60_000,
      now: () => at.getTime(),
    });
  const owner_ = { type: "user" as const, id: owner.id, organizationId: org.id };
  const readable = async () => {
    const ids = await readableLibraryIds(db, owner_);
    return libs.filter((l) => ids.includes(l.id)).map((l) => l.name);
  };
  const statusOf = async (id: string) =>
    (await db.select().from(schema.libraries).where(eq(schema.libraries.id, id)))[0]!;
  return { org, libs, tick, deletions, readable, statusOf };
}

describe("non-payment steps in the tick (N7)", () => {
  it("withholds libraries over the free plan 14 days after the failed payment", async () => {
    const s = await setup();
    const all = ["lib-0", "lib-1", "lib-2", "lib-3", "lib-4"];
    // Between the ending and the hide date nothing changes.
    await s.tick(new Date(failedAt.getTime() + 13 * DAY));
    expect(await s.readable()).toEqual(all);
    const r = await s.tick(new Date(failedAt.getTime() + 14 * DAY));
    // lib-0 and lib-1 fit (90 MB); lib-2 would pass 100 MB; lib-3, lib-4 are 4th and 5th.
    expect(r.librariesWithheld).toBe(3);
    expect(await s.readable()).toEqual(["lib-0", "lib-1"]);
    expect(s.deletions).toEqual([]);
  });

  it("makes a library searchable again when the rest is deleted down to the free plan", async () => {
    const s = await setup();
    await s.tick(new Date(failedAt.getTime() + 14 * DAY));
    // The owner deletes lib-1 and lib-3: lib-2 now fits, lib-4 is the 3rd library.
    await db.delete(schema.libraries).where(eq(schema.libraries.id, s.libs[1]!.id));
    await db.delete(schema.libraries).where(eq(schema.libraries.id, s.libs[3]!.id));
    const r = await s.tick(new Date(failedAt.getTime() + 15 * DAY));
    expect(r.librariesRestored).toBe(2);
    expect(await s.readable()).toEqual(["lib-0", "lib-2", "lib-4"]);
  });

  it("deletes the libraries over the free plan 30 days after the failed payment", async () => {
    const s = await setup();
    await s.tick(new Date(failedAt.getTime() + 14 * DAY));
    await s.tick(new Date(failedAt.getTime() + 29 * DAY));
    expect(s.deletions).toEqual([]);
    const r = await s.tick(new Date(failedAt.getTime() + 30 * DAY));
    expect(r.nonPaymentDeletions).toBe(3);
    expect(s.deletions.map((d) => d.libraryId).sort()).toEqual(
      [s.libs[2]!.id, s.libs[3]!.id, s.libs[4]!.id].sort(),
    );
    for (const l of s.libs.slice(2)) expect((await s.statusOf(l.id)).status).toBe("deleting");
    for (const l of s.libs.slice(0, 2))
      expect((await s.statusOf(l.id)).status).not.toBe("deleting");
    // Asked once: the next tick does not ask again (the deletion retry handles stragglers).
    const again = await s.tick(new Date(failedAt.getTime() + 30 * DAY + 5 * 60_000));
    expect(again.nonPaymentDeletions).toBe(0);
  });

  it("does nothing after a voluntary cancellation", async () => {
    const s = await setup();
    await db
      .update(schema.subscriptions)
      .set({ endedForNonpaymentAt: null, paymentFailedAt: null })
      .where(eq(schema.subscriptions.organizationId, s.org.id));
    const r = await s.tick(new Date(failedAt.getTime() + 40 * DAY));
    expect(r).toMatchObject({ librariesWithheld: 0, nonPaymentDeletions: 0 });
    expect(await s.readable()).toHaveLength(5);
  });
});
