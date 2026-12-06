/**
 * D33, #374: what the page of a library a limit holds says about the organization's two
 * limits (`volumeFacts`): each with its number and its use, updates with the day they
 * reset, and nothing about an updates limit that is only counted.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { loadVolumeLimits, VOLUME_SWITCHES } from "@shoko/billing";
import { volumeFacts } from "../lib/dashboard/plan";

let t: Awaited<ReturnType<typeof setupTestDatabase>>;
beforeAll(async () => {
  t = await setupTestDatabase();
});
afterAll(async () => t.close());
beforeEach(async () => t.truncateAll());

const MB = 1_000_000;
const NOW = new Date("2026-11-20T12:00:00Z");

async function org(owner: string | null, stored: number) {
  const o = await fixtures(t.db).organization();
  if (owner) {
    await t.db
      .insert(schema.organizationStates)
      .values({ organizationId: o.id, createdByUserId: owner });
  }
  const l = await fixtures(t.db).library(o.id);
  await t.db
    .update(schema.libraries)
    .set({ storedBytes: stored })
    .where(eq(schema.libraries.id, l.id));
  return o.id;
}

describe("volumeFacts", () => {
  it("free: text stored with its use; updates are counted but not shown while switched off", async () => {
    const id = await org(null, 100 * MB);
    const v = await loadVolumeLimits(t.db, id, NOW);
    await consumeCounter(t.db, {
      key: v.updates.counter.key,
      windowMs: v.updates.counter.windowMs,
      max: Number.MAX_SAFE_INTEGER,
      amount: 250 * MB,
      now: NOW,
    });
    expect((await loadVolumeLimits(t.db, id, NOW)).updates.usedBytes).toBe(250 * MB);
    expect(await volumeFacts(t.db, id, NOW)).toEqual([
      { label: "Text stored", value: "100 MB of 100 MB, full" },
    ]);
  });

  it("free, updates switched on: their use and the day they reset", async () => {
    const id = await org("u2", 20 * MB);
    const on = { ...VOLUME_SWITCHES, freeUpdatesEnforced: true };
    const v = await loadVolumeLimits(t.db, id, NOW, on);
    await consumeCounter(t.db, {
      key: v.updates.counter.key,
      windowMs: v.updates.counter.windowMs,
      max: Number.MAX_SAFE_INTEGER,
      amount: 99.5 * MB,
      now: NOW,
    });
    expect(await volumeFacts(t.db, id, NOW, on)).toEqual([
      { label: "Text stored", value: "20 MB of 100 MB" },
      { label: "Updates this month", value: "99.5 MB of 100 MB, resets on 1 December 2026" },
    ]);
  });

  it("metered, updates switched on: the billing period's", async () => {
    const id = await org(null, 3 * MB);
    await t.db.insert(schema.subscriptions).values({
      organizationId: id,
      plan: "paid",
      state: "active",
      currentPeriodStart: new Date("2026-11-05T09:30:00Z"),
      currentPeriodEnd: new Date("2026-12-05T09:30:00Z"),
    });
    const on = { ...VOLUME_SWITCHES, meteredUpdatesEnforced: true };
    expect(await volumeFacts(t.db, id, NOW, on)).toEqual([
      { label: "Updates this billing period", value: "0 MB of 1 GB, resets on 5 December 2026" },
    ]);
  });

  it("free, shared by the same person's organizations: says so", async () => {
    const a = await org("u1", 40 * MB);
    await org("u1", 10 * MB);
    expect(await volumeFacts(t.db, a, NOW)).toEqual([
      {
        label: "Text stored",
        value: "50 MB of 100 MB across the free organizations created by the same person",
      },
    ]);
  });

  it("metered: the spending limit decides text stored, and updates switched off show nothing", async () => {
    const id = await org(null, 3 * MB);
    await t.db.insert(schema.subscriptions).values({
      organizationId: id,
      plan: "paid",
      state: "active",
      currentPeriodStart: new Date("2026-11-05T09:30:00Z"),
      currentPeriodEnd: new Date("2026-12-05T09:30:00Z"),
    });
    const off = { ...VOLUME_SWITCHES, meteredUpdatesEnforced: false };
    expect(await volumeFacts(t.db, id, NOW, off)).toEqual([]);
  });

  it("metered, as production runs it (#350): updates with the larger of 1 GB and the most stored", async () => {
    const id = await org(null, 1.5 * 1000 * MB);
    await t.db.insert(schema.subscriptions).values({
      organizationId: id,
      plan: "paid",
      state: "active",
      currentPeriodStart: new Date("2026-11-05T09:30:00Z"),
      currentPeriodEnd: new Date("2026-12-05T09:30:00Z"),
    });
    expect(await volumeFacts(t.db, id, NOW)).toEqual([
      { label: "Updates this billing period", value: "0 MB of 1.5 GB, resets on 5 December 2026" },
    ]);
  });
});
