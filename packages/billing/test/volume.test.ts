/**
 * D33, issue #374: an organization's two volume limits from its plan, one row per plan and
 * switch; the period they are counted over, on a period's last day and its first; their use
 * from Postgres; and the words a held sync says. The engine's rows are in
 * apps/worker/test/volume-rules.test.ts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  billingStateFromRow,
  FREE_TIER,
  formatResetDay,
  loadOrgLimits,
  loadVolumeLimits,
  storedPeakCounter,
  TEAM_VOLUME_BYTES,
  updatesCounter,
  updatesHeldMessage,
  updatesPeriod,
  VOLUME_SWITCHES,
  volumeAmounts,
  volumePlan,
  type VolumeLimits,
  type VolumePlan,
  type VolumeSwitches,
} from "../src/index";

let t: Awaited<ReturnType<typeof setupTestDatabase>>;
beforeAll(async () => {
  t = await setupTestDatabase();
});
afterAll(async () => t.close());
beforeEach(async () => t.truncateAll());
afterEach(() => {
  vi.useRealTimers();
});

const MB = 1_000_000;
const GB = 1_000_000_000;
const OFF: VolumeSwitches = { freeUpdatesEnforced: false };
const ON: VolumeSwitches = { freeUpdatesEnforced: true };

describe("the two limits of each plan (D33)", () => {
  it("ships with Free's updates limit switched off", () => {
    expect(VOLUME_SWITCHES).toEqual(OFF);
  });

  it.each<[VolumePlan, VolumeSwitches, ReturnType<typeof volumeAmounts>]>([
    ["free", OFF, { storedBytes: 100 * MB, updatesBytes: 100 * MB, updatesEnforced: false }],
    ["free", ON, { storedBytes: 100 * MB, updatesBytes: 100 * MB, updatesEnforced: true }],
    // Team's applies always (#379), whatever the switch says.
    ["team", OFF, { storedBytes: GB, updatesBytes: GB, updatesEnforced: true }],
    ["team", ON, { storedBytes: GB, updatesBytes: GB, updatesEnforced: true }],
  ])("%s, switches %j", (plan, switches, expected) => {
    expect(volumeAmounts(plan, switches)).toEqual(expected);
  });

  it("Free's updates are the same volume as its text stored, Team's 1 GB", () => {
    expect(volumeAmounts("free").updatesBytes).toBe(FREE_TIER.maxStoredBytes);
    expect(TEAM_VOLUME_BYTES).toBe(GB);
  });

  it.each([
    ["free", "free"],
    ["paid", "team"],
  ] as const)("a %s organization is on %s (#379)", (plan, expected) => {
    expect(volumePlan({ plan })).toBe(expected);
  });
});

describe("the period updates are counted over", () => {
  const paidRow = (start: string, end: string) =>
    ({
      plan: "paid",
      state: "active",
      pastDueSince: null,
      currentPeriodStart: new Date(start),
      currentPeriodEnd: new Date(end),
    }) as unknown as Parameters<typeof billingStateFromRow>[0];

  it.each([
    ["the last instant of a 30-day month", "2026-11-30T23:59:59Z", "2026-11-01", "2026-12-01"],
    ["the first instant of the next", "2026-12-01T00:00:00Z", "2026-12-01", "2027-01-01"],
    ["the last day of a 28-day month", "2027-02-28T12:00:00Z", "2027-02-01", "2027-03-01"],
  ])("free: the UTC calendar month, on %s", (_, at, start, end) => {
    const now = new Date(at);
    expect(updatesPeriod(billingStateFromRow(null, now), now)).toEqual({
      start: new Date(`${start}T00:00:00Z`),
      end: new Date(`${end}T00:00:00Z`),
    });
  });

  it("free after a cancel: the calendar month, not the old subscription's period", () => {
    const now = new Date("2026-11-20T00:00:00Z");
    const row = { ...paidRow("2026-11-05T09:30:00Z", "2026-12-05T09:30:00Z"), plan: "free" };
    expect(updatesPeriod(billingStateFromRow(row as never, now), now).start).toEqual(
      new Date("2026-11-01T00:00:00Z"),
    );
  });

  it.each([
    ["its last minute", "2026-12-05T09:29:00Z", "2026-11-05T09:30:00Z"],
    ["its first minute", "2026-11-05T09:30:00Z", "2026-11-05T09:30:00Z"],
  ])("paid: the subscription's period, on %s", (_, at, start) => {
    const now = new Date(at);
    const row = paidRow("2026-11-05T09:30:00Z", "2026-12-05T09:30:00Z");
    expect(updatesPeriod(billingStateFromRow(row, now), now).start).toEqual(new Date(start));
  });

  it("one counter per scope and period, whose window outlasts the period", () => {
    const nov = { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") };
    const dec = { start: new Date("2026-12-01T00:00:00Z"), end: new Date("2027-01-01T00:00:00Z") };
    expect(updatesCounter("user:u1", nov).key).not.toBe(updatesCounter("user:u1", dec).key);
    expect(updatesCounter("user:u1", nov).key).not.toBe(updatesCounter("org:o1", nov).key);
    expect(updatesCounter("user:u1", nov).windowMs).toBe(30 * 24 * 60 * 60_000);
  });

  it("#393: the highest stored total has its own counter per scope and period", () => {
    const nov = { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") };
    const dec = { start: new Date("2026-12-01T00:00:00Z"), end: new Date("2027-01-01T00:00:00Z") };
    expect(storedPeakCounter("org:o1", nov).key).not.toBe(updatesCounter("org:o1", nov).key);
    expect(storedPeakCounter("org:o1", nov).key).not.toBe(storedPeakCounter("org:o1", dec).key);
    expect(storedPeakCounter("org:o1", nov).key).not.toBe(storedPeakCounter("free:o1", nov).key);
    expect(storedPeakCounter("org:o1", nov).windowMs).toBe(30 * 24 * 60 * 60_000);
  });
});

describe("loadVolumeLimits: an organization's limits and their use", () => {
  const f = () => fixtures(t.db);
  async function library(orgId: string, storedBytes: number) {
    const l = await f().library(orgId);
    await t.db.update(schema.libraries).set({ storedBytes }).where(eq(schema.libraries.id, l.id));
    return l;
  }
  async function take(v: VolumeLimits, bytes: number, now: Date) {
    await consumeCounter(t.db, {
      key: v.updates.counter.key,
      windowMs: v.updates.counter.windowMs,
      max: Number.MAX_SAFE_INTEGER,
      amount: bytes,
      now,
    });
  }

  it("free: text stored and updates over the person's pool (D6)", async () => {
    const now = new Date("2026-11-20T12:00:00Z");
    const [a, b, other] = [
      await f().organization(),
      await f().organization(),
      await f().organization(),
    ];
    for (const [org, owner] of [
      [a, "u1"],
      [b, "u1"],
      [other, "u2"],
    ] as const) {
      await t.db
        .insert(schema.organizationStates)
        .values({ organizationId: org.id, createdByUserId: owner });
    }
    await library(a.id, 30 * MB);
    await library(b.id, 20 * MB);
    await library(other.id, 5 * MB);
    await take(await loadVolumeLimits(t.db, a.id, now), 7 * MB, now);

    const v = await loadVolumeLimits(t.db, b.id, now, ON);
    expect(v).toMatchObject({
      plan: "free",
      stored: { limitBytes: 100 * MB, usedBytes: 50 * MB, shared: true },
      updates: { limitBytes: 100 * MB, usedBytes: 7 * MB, enforced: true, shared: true },
    });
    expect(v.updates.period.end).toEqual(new Date("2026-12-01T00:00:00Z"));
    expect(await loadVolumeLimits(t.db, other.id, now)).toMatchObject({
      stored: { usedBytes: 5 * MB, shared: false },
      updates: { usedBytes: 0, enforced: false, shared: false },
    });
    // The next month starts at zero.
    const december = new Date("2026-12-01T00:00:00Z");
    expect((await loadVolumeLimits(t.db, a.id, december)).updates.usedBytes).toBe(0);
    // The sync's limits carry the same volume.
    const lib = await library(a.id, 0);
    expect((await loadOrgLimits(t.db, a.id, lib.id, now, ON)).volume).toEqual(v);
  });

  it("#393: the highest stored total recorded in the period, per scope; 0 before its first check", async () => {
    const now = new Date("2026-11-20T12:00:00Z");
    const [a, b] = [await f().organization(), await f().organization()];
    for (const org of [a, b]) {
      await t.db
        .insert(schema.organizationStates)
        .values({ organizationId: org.id, createdByUserId: "u9" });
    }
    await library(a.id, 30 * MB);
    const v = await loadVolumeLimits(t.db, a.id, now);
    expect(v.updates.storedPeak.recordedBytes).toBe(0);
    await consumeCounter(t.db, {
      ...v.updates.storedPeak.counter,
      max: Number.MAX_SAFE_INTEGER,
      amount: 42 * MB,
      now,
    });
    // One pool: the other free organization of the same person reads the same row.
    expect((await loadVolumeLimits(t.db, b.id, now)).updates.storedPeak.recordedBytes).toBe(
      42 * MB,
    );
    // The next month starts again.
    const december = new Date("2026-12-01T00:00:00Z");
    expect((await loadVolumeLimits(t.db, a.id, december)).updates.storedPeak.recordedBytes).toBe(0);
  });

  it("team: per organization over its subscription's period, 1 GB each, enforced", async () => {
    const now = new Date("2026-11-20T12:00:00Z");
    const org = await f().organization();
    await t.db.insert(schema.subscriptions).values({
      organizationId: org.id,
      plan: "paid",
      state: "active",
      currentPeriodStart: new Date("2026-11-05T09:30:00Z"),
      currentPeriodEnd: new Date("2026-12-05T09:30:00Z"),
    });
    await library(org.id, 1.2 * GB);
    // What it stored before is no longer read: Team's limits are 1 GB whatever it stores.
    await t.db
      .insert(schema.usageDays)
      .values({ organizationId: org.id, day: "2026-11-12", storedBytes: 3 * GB });
    const v = await loadVolumeLimits(t.db, org.id, now, OFF);
    expect(v).toMatchObject({
      plan: "team",
      stored: { limitBytes: GB, usedBytes: 1.2 * GB, shared: false },
      updates: { limitBytes: GB, usedBytes: 0, enforced: true, shared: false },
    });
    expect(v.updates.period).toEqual({
      start: new Date("2026-11-05T09:30:00Z"),
      end: new Date("2026-12-05T09:30:00Z"),
    });
  });
});

describe("what a held sync says (wording: shoko-docs)", () => {
  const volume = (
    plan: VolumePlan,
    extra: Partial<VolumeLimits["updates"]> = {},
  ): VolumeLimits => ({
    plan,
    stored: { limitBytes: plan === "free" ? 100 * MB : GB, usedBytes: 0, shared: false },
    updates: {
      limitBytes: plan === "free" ? 100 * MB : GB,
      usedBytes: plan === "free" ? 99.5 * MB : GB,
      enforced: true,
      shared: false,
      period: {
        start: new Date("2026-11-01T00:00:00Z"),
        end: new Date("2026-12-01T00:00:00Z"),
      },
      counter: { key: "k", windowMs: 1 },
      storedPeak: { recordedBytes: 0, counter: { key: "p", windowMs: 1 } },
      ...extra,
    },
  });

  it("free: the limit, its use, that search goes on, the reset day and the upgrade", () => {
    expect(updatesHeldMessage(volume("free"), 1, true)).toBe(
      "The updates limit held back 1 document: the free plan's updates are used up, 99.5 MB of 100 MB so far this month. Updates are changed documents, and new text that replaces text deleted this month, such as renamed or moved files or a library deleted and added back. Of the documents held back, changed ones stay searchable as they were; the others are not searchable yet. Deletions are applied. The documents held back go in by themselves within a day after the limit resets on 1 December 2026, or sooner once an owner upgrades in Settings, Billing.",
    );
    expect(updatesHeldMessage(volume("free", { shared: true }), 2)).toMatch(
      /^The updates limit held back 2 documents: the free plan's updates are used up, .* so far this month across the free organizations created by the same person\. Updates/,
    );
  });

  it("free while paid plans are not on sale (#350): no upgrade offered", () => {
    const closed = updatesHeldMessage(volume("free"), 1);
    expect(closed).toBe(updatesHeldMessage(volume("free"), 1, false));
    expect(closed).toMatch(/ after the limit resets on 1 December 2026\.$/);
    expect(closed).not.toMatch(/upgrade/i);
  });

  it("team: the period's reset only, never an upgrade", () => {
    expect(updatesHeldMessage(volume("team"), 3, true)).not.toMatch(/upgrade/i);
    expect(updatesHeldMessage(volume("team"), 3)).toMatch(
      /^The updates limit held back 3 documents: the Team plan's updates are used up, 1 GB of 1 GB so far this billing period\. .* deleted this billing period, .* resets on 1 December 2026\.$/,
    );
  });

  it("names the reset day in UTC", () => {
    expect(formatResetDay(new Date("2027-01-01T00:00:00Z"))).toBe("1 January 2027");
    expect(formatResetDay(new Date("2026-12-05T23:30:00Z"))).toBe("5 December 2026");
  });
});
