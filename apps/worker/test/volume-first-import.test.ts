/**
 * Issue #393: new text counts as an update unless it is a first import. A document written
 * with no manifest row takes its bytes from the period's updates count, except the part
 * that raises the scope's stored total above the highest it reached in the period.
 *
 * The property, for a scope and a period, through the real engine, real Postgres and the
 * real limits (@shoko/billing), a fake source and the in-memory index:
 *
 *   embedded(period) <= highest stored total(period) + updates limit
 *
 * whatever the source does with ids (renames, deletes and re-adds) or the team does with
 * libraries (deletes and adds back). With the switch off, the bytes are counted and nothing
 * is held. Honest use is not charged: a first import up to the stored limit, growth above
 * the period's highest, and content added back in a later period count nothing.
 *
 * Team (#379) does not exist yet: its fixture is the real paid organization's limits with
 * Team's amounts (`volumeAmounts("team")`), through `SyncDeps.loadLimits`.
 *
 * `Date` is faked, so the engine, @shoko/billing and the counters see the same instant.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadOrgLimits,
  loadVolumeLimits,
  TEAM_VOLUME_BYTES,
  updatesHeldMessage,
  VOLUME_SWITCHES,
  volumeAmounts,
  type VolumeLimits,
  type VolumeSwitches,
} from "@shoko/billing";
import { schema, type Database } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { setupTestDatabase } from "@shoko/db/testing";
import { EmbeddingRateLimitedError } from "@shoko/search";
import { MemoryLibraryIndex } from "../src/memory-index";
import { runSyncSlice, updateCost, type SyncDeps } from "../src/sync/engine";
import { engineDeps, FakeSource, makeLibrary, makeOrg } from "./support";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;
beforeAll(async () => {
  ({ db, close, truncateAll } = await setupTestDatabase());
});
afterAll(async () => close());
beforeEach(async () => truncateAll());
afterEach(() => {
  vi.useRealTimers();
});

const MB = 1_000_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Both updates limits counted only: Free's as production runs it, metered's as before #350. */
const OFF: VolumeSwitches = {
  ...VOLUME_SWITCHES,
  freeUpdatesEnforced: false,
  meteredUpdatesEnforced: false,
};
const ON: VolumeSwitches = {
  ...VOLUME_SWITCHES,
  freeUpdatesEnforced: true,
  meteredUpdatesEnforced: true,
};

/** The paid organizations' period; past its end the period is December's calendar month. */
const START = Date.parse("2026-11-05T09:30:00Z");
const END = Date.parse("2026-12-05T09:30:00Z");

async function paidOrg() {
  const org = await makeOrg(db);
  await db.insert(schema.subscriptions).values({
    organizationId: org,
    plan: "paid",
    state: "active",
    currentPeriodStart: new Date(START),
    currentPeriodEnd: new Date(END),
  });
  return org;
}

async function freeOrg() {
  return makeOrg(db);
}

/** Team (#379): the real paid limits, with Team's amounts. */
const teamLimits: NonNullable<SyncDeps["loadLimits"]> = async (tx, org, lib, now, switches) => {
  const limits = await loadOrgLimits(tx, org, lib, now, switches);
  const team = volumeAmounts("team", { largestStoredBytes: 0 });
  const volume: VolumeLimits = {
    ...limits.volume,
    plan: "team",
    stored: { ...limits.volume.stored, limitBytes: team.storedBytes },
    updates: {
      ...limits.volume.updates,
      limitBytes: team.updatesBytes,
      enforced: team.updatesEnforced,
      risesWithStored: false,
    },
  };
  return {
    ...limits,
    maxOrgBytes: team.storedBytes,
    volume,
    updatesMessage: (n) => updatesHeldMessage(volume, n),
  };
};

/** The two plans whose updates limit is enforced: Team, and metered with its switch on. */
const PLANS = {
  team: { org: paidOrg, deps: { volumeSwitches: OFF, loadLimits: teamLimits } },
  "metered, switch on": { org: paidOrg, deps: { volumeSwitches: ON } },
} satisfies Record<string, { org: () => Promise<string>; deps: Partial<SyncDeps> }>;

const used = async (org: string, at = new Date()) =>
  (await loadVolumeLimits(db, org, at)).updates.usedBytes;

const library = async (id: string) =>
  (await db.select().from(schema.libraries).where(eq(schema.libraries.id, id)))[0]!;

/** One sync, every slice of it. */
async function drain(deps: ReturnType<typeof engineDeps>, req: Parameters<typeof runSyncSlice>[1]) {
  let o = await runSyncSlice(deps, req);
  while (o.outcome === "continued") o = await runSyncSlice(deps, deps.jobs.shift()!);
  return o;
}

/**
 * A GitHub-shaped source: a document's id is its path, and its deltas are complete (a rename
 * is a deletion of the old path and an addition of the new one). `count` files of `size`
 * bytes, all with the same text, under a folder named after the generation.
 */
function githubShaped(count: number, size: number) {
  const source = new FakeSource();
  source.pageSize = 1_000;
  const text = "x".repeat(size);
  let generation = 0;
  const put = () => {
    for (let i = 0; i < count; i++) {
      const path = `g${generation}/file-${i}.md`;
      source.put(path, text, "v1", path);
    }
  };
  put();
  return {
    source,
    /** Every file moved to a new folder: the same text under new ids. */
    rename: () => {
      source.docs.clear();
      generation++;
      put();
    },
    remove: () => source.docs.clear(),
    restore: put,
  };
}

/** Bytes the provider embedded, and the highest stored total seen at any write, by period. */
function meteredIndex(org: string) {
  const index = new MemoryLibraryIndex();
  const upsert = index.upsertDocuments.bind(index);
  const embedded = new Map<string, number>();
  const highest = new Map<string, number>();
  const period = () => (Date.now() < END ? "first" : "next");
  const sample = async () => {
    const stored = await scopeStored(org);
    highest.set(period(), Math.max(highest.get(period()) ?? 0, stored));
  };
  index.upsertDocuments = async (id, docs, options) => {
    const bytes = docs.reduce((s, d) => s + Buffer.byteLength(d.content), 0);
    embedded.set(period(), (embedded.get(period()) ?? 0) + bytes);
    // The engine reserved this batch's growth on the library before the write.
    await sample();
    return upsert(id, docs, options);
  };
  return { index, embedded, highest, sample };
}

/** The organization's stored total, as the limits count it (libraries not being deleted). */
async function scopeStored(org: string) {
  const libs = await db
    .select({ bytes: schema.libraries.storedBytes, gone: schema.libraries.deletionRequestedAt })
    .from(schema.libraries)
    .where(eq(schema.libraries.organizationId, org));
  return libs.filter((l) => !l.gone).reduce((s, l) => s + l.bytes, 0);
}

/** A library of `org` over `source`, its first sync done at the current time. */
async function indexed(org: string, source: FakeSource, deps: Partial<SyncDeps>) {
  const lib = await makeLibrary(db, org, { status: "pending", sourceType: "github" });
  const d = engineDeps(db, source, deps);
  const run = (trigger: "initial" | "scheduled" | "manual" = "scheduled") =>
    drain(d, { organizationId: org, libraryId: lib.id, trigger });
  expect((await run("initial")).outcome).toBe("succeeded");
  return { lib, deps: d, run };
}

/** Mark a library deleted as the dashboard does, and delete it as the worker does. */
async function deleteLibrary(libraryId: string, index: MemoryLibraryIndex) {
  await db
    .update(schema.libraries)
    .set({ deletionRequestedAt: new Date(), status: "deleting" })
    .where(eq(schema.libraries.id, libraryId));
  await index.deleteLibrary(libraryId);
  await db.delete(schema.libraries).where(eq(schema.libraries.id, libraryId));
}

// 25 files of 1 MB: 25 MB stored, so the 1 GB of updates is used up after 40 renames.
const FILES = 25;
const FILE = 1 * MB;
const STORED = FILES * FILE;

const WHOLE_PERIOD = process.env.SHOKO_VOLUME_WHOLE_PERIOD === "1";

/**
 * The rename loops: [cadence, span, every, from, to]. A sync through the engine costs tens of
 * milliseconds, so CI runs Team hourly for the whole period and two days into the next, and
 * metered every 5 minutes for 12 hours either side of the period's end;
 * `SHOKO_VOLUME_WHOLE_PERIOD=1` runs both hourly, and every 5 minutes for the whole period
 * and a day into the next (8,928 syncs each).
 */
function renameRuns(plan: string): Array<[string, string, number, number, number]> {
  const hourly: [string, string, number, number, number] = [
    "hour",
    "for the whole period and two days into the next",
    HOUR,
    START + HOUR,
    END + 2 * DAY,
  ];
  const fiveMinutes: [string, string, number, number, number] = [
    "5 minutes",
    "for the whole period and a day into the next",
    5 * MINUTE,
    START + HOUR,
    END + DAY,
  ];
  const acrossTheEnd: [string, string, number, number, number] = [
    "5 minutes",
    "for 12 hours either side of the period's end",
    5 * MINUTE,
    END - 12 * HOUR,
    END + 12 * HOUR,
  ];
  if (WHOLE_PERIOD) return [hourly, fiveMinutes];
  return plan === "team" ? [hourly] : [acrossTheEnd];
}

describe.each(Object.entries(PLANS))(
  "what a scope embeds in a period is at most its highest stored total plus its updates limit: %s",
  (name, plan) => {
    /**
     * Runs `step` then a scheduled sync every `every` from `from` to `to` (a delta, and a full
     * sync once a day), then checks the property in each period it ran in.
     */
    async function loop(opts: {
      from: number;
      to: number;
      every: number;
      step: (n: number) => Promise<void> | void;
      run: () => Promise<unknown>;
      meter: ReturnType<typeof meteredIndex>;
      org: string;
    }) {
      let n = 0;
      for (let t = opts.from; t < opts.to; t += opts.every) {
        vi.setSystemTime(t);
        await opts.step(n++);
        await opts.run();
        await opts.meter.sample();
      }
      for (const period of opts.meter.embedded.keys()) {
        const embedded = opts.meter.embedded.get(period)!;
        const highest = opts.meter.highest.get(period)!;
        expect(embedded, `${period} period`).toBeLessThanOrEqual(highest + TEAM_VOLUME_BYTES);
      }
      return n;
    }

    it.each(renameRuns(name))(
      "a GitHub-shaped library renamed at every sync, every %s %s, a full sync a day",
      async (_, __, every, from, to) => {
        vi.useFakeTimers({ toFake: ["Date"], now: from - HOUR });
        const org = await plan.org();
        const meter = meteredIndex(org);
        const g = githubShaped(FILES, FILE);
        const { lib, run } = await indexed(org, g.source, { ...plan.deps, index: meter.index });
        const syncs = await loop({ from, to, every, step: g.rename, run, meter, org });
        expect(syncs).toBe((to - from) / every);
        const first = meter.embedded.get("first")!;
        // Without #393 every rename is embedded: 25 MB a sync, 18 GB a month hourly.
        expect(first).toBeLessThan(2 * TEAM_VOLUME_BYTES);
        // The limit was used up: the import, and 1 GB of updates (and, if a full sync came
        // before the limit was, its one free re-add: it writes the new paths before it
        // deletes the old, so the stored total doubles for a moment).
        expect(first).toBeGreaterThan(TEAM_VOLUME_BYTES);
        expect([STORED, 2 * STORED]).toContain(meter.highest.get("first"));
        expect(await used(org, new Date(END - 1))).toBe(TEAM_VOLUME_BYTES);
        // The next period embeds again, within its own bound, and its limit is used up too.
        expect(meter.embedded.get("next")).toBeGreaterThan(TEAM_VOLUME_BYTES);
        const l = await library(lib.id);
        expect(l.status).toBe("limit_reached");
        expect(l.lastError).toMatch(/held back 25 documents:/);
      },
      3_600_000,
    );

    it("files deleted in one sync and added back in the next, hourly for four days", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
      const org = await plan.org();
      const meter = meteredIndex(org);
      const g = githubShaped(FILES, FILE);
      const { run } = await indexed(org, g.source, { ...plan.deps, index: meter.index });
      await loop({
        from: START + 2 * HOUR,
        to: START + 2 * HOUR + 4 * DAY,
        every: HOUR,
        step: (n) => (n % 2 === 0 ? g.remove() : g.restore()),
        run,
        meter,
        org,
      });
      // Without #393: 25 MB every two hours, 1.2 GB in four days and 9 GB in the period.
      expect(meter.embedded.get("first")).toBeGreaterThan(TEAM_VOLUME_BYTES);
      expect(meter.embedded.get("first")).toBeLessThanOrEqual(STORED + TEAM_VOLUME_BYTES);
    }, 600_000);

    it("a library deleted and added back every hour for two days", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
      const org = await plan.org();
      const meter = meteredIndex(org);
      const g = githubShaped(FILES, FILE);
      let current = await indexed(org, g.source, { ...plan.deps, index: meter.index });
      for (let t = START + 2 * HOUR; t < START + 2 * HOUR + 2 * DAY; t += HOUR) {
        vi.setSystemTime(t);
        await deleteLibrary(current.lib.id, meter.index);
        current = await indexed(org, g.source, { ...plan.deps, index: meter.index });
        await meter.sample();
      }
      // Without #393: 25 MB an hour, 1.2 GB in two days and 18 GB in the period.
      expect(meter.embedded.get("first")).toBeGreaterThan(TEAM_VOLUME_BYTES);
      expect(meter.embedded.get("first")).toBeLessThanOrEqual(STORED + TEAM_VOLUME_BYTES);
      const l = await library(current.lib.id);
      expect(l.status).toBe("limit_reached");
      expect(l.storedBytes).toBe(0);
    }, 600_000);

    it("a library whose settings change, so that it re-imports in full, every hour for two days", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
      const org = await plan.org();
      const meter = meteredIndex(org);
      const g = githubShaped(FILES, FILE);
      const { lib, run } = await indexed(org, g.source, { ...plan.deps, index: meter.index });
      let branch = 0;
      await loop({
        from: START + 2 * HOUR,
        to: START + 2 * HOUR + 2 * DAY,
        every: HOUR,
        step: async () => {
          // Another branch: the fingerprint changes, so the run is a full sync of new paths.
          await db
            .update(schema.libraries)
            .set({ sourceConfig: { branch: `b${++branch}` } })
            .where(eq(schema.libraries.id, lib.id));
          g.rename();
        },
        run,
        meter,
        org,
      });
      expect(meter.embedded.get("first")).toBeGreaterThan(TEAM_VOLUME_BYTES);
      expect(meter.highest.get("first")).toBe(2 * STORED);
    }, 600_000);
  },
);

describe("switch off (metered paid before #350): renamed text is counted, nothing is held", () => {
  it("a day of hourly renames: everything embedded, every rename counted, ready", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
    const org = await paidOrg();
    const meter = meteredIndex(org);
    const g = githubShaped(FILES, FILE);
    const { lib, deps, run } = await indexed(org, g.source, {
      index: meter.index,
      volumeSwitches: OFF,
    });
    for (let h = 1; h <= 23; h++) {
      vi.setSystemTime(START + HOUR + h * HOUR);
      g.rename();
      await run();
    }
    expect(meter.embedded.get("first")).toBe(24 * STORED);
    expect(await used(org)).toBe(23 * STORED); // all but the first import
    expect(await library(lib.id)).toMatchObject({ status: "ready", lastError: null });
    expect(deps.index.documents(lib.id)).toHaveLength(FILES);
  }, 120_000);
});

describe("a new document past an enforced updates limit waits (criterion 2)", () => {
  /** Team, three files of 40 bytes indexed, the period's updates used up. */
  async function atTheLimit() {
    vi.useFakeTimers({ toFake: ["Date"], now: END - 3 * DAY });
    const org = await paidOrg();
    const g = githubShaped(3, 40);
    const { lib, deps, run } = await indexed(org, g.source, { loadLimits: teamLimits });
    const { updates } = await loadVolumeLimits(db, org, new Date());
    await consumeCounter(db, {
      key: updates.counter.key,
      windowMs: updates.counter.windowMs,
      max: Number.MAX_SAFE_INTEGER,
      amount: TEAM_VOLUME_BYTES,
      now: new Date(),
    });
    return { org, lib, deps, run, g };
  }

  const manifest = async (libraryId: string) =>
    (
      await db
        .select({ sourceId: schema.documents.sourceId })
        .from(schema.documents)
        .where(eq(schema.documents.libraryId, libraryId))
    )
      .map((d) => d.sourceId)
      .sort();

  it("renamed on a delta: the deletions are applied, the new paths wait with no manifest row", async () => {
    const { lib, deps, run, g } = await atTheLimit();
    g.rename();
    vi.setSystemTime(END - 3 * DAY + HOUR);
    expect((await run()).outcome).toBe("succeeded");
    expect(deps.index.documents(lib.id)).toEqual([]);
    expect(await manifest(lib.id)).toEqual([]);
    const l = await library(lib.id);
    expect(l.status).toBe("limit_reached");
    expect(l.lastError).toBe(
      "The updates limit held back 3 documents: the Team plan's updates are used up, " +
        "1 GB of 1 GB so far this billing period. Updates are changed documents, and new text " +
        "that replaces text deleted this billing period, such as renamed or moved files or a " +
        "library deleted and added back. Of the documents held back, changed ones stay " +
        "searchable as they were; the others are not searchable yet. Deletions are applied. " +
        "The documents held back go in by themselves within a day after the limit resets on " +
        "5 December 2026.",
    );
    const [last] = await db
      .select()
      .from(schema.syncRuns)
      .where(eq(schema.syncRuns.libraryId, lib.id))
      .orderBy(schema.syncRuns.createdAt)
      .then((r) => r.slice(-1));
    expect(last).toMatchObject({ kind: "delta", documentsDeleted: 3, documentsSkipped: 3 });
  });

  it("the next full sync offers them again; after the period resets it adds them, no Sync now", async () => {
    const { lib, deps, run, g } = await atTheLimit();
    g.rename();
    vi.setSystemTime(END - 3 * DAY + HOUR);
    await run();
    // A day later, still in the period: the full sync offers them, and they wait again.
    vi.setSystemTime(END - 2 * DAY + 2 * MINUTE);
    await run();
    expect(g.source.fetched.filter((f) => f.startsWith("g1/"))).toHaveLength(6);
    expect(deps.index.documents(lib.id)).toEqual([]);
    expect((await library(lib.id)).status).toBe("limit_reached");
    // The period resets; the next full sync adds them.
    vi.setSystemTime(END + 4 * MINUTE);
    await run();
    expect(deps.index.documents(lib.id).map((d) => d.path)).toEqual([
      "g1/file-0.md",
      "g1/file-1.md",
      "g1/file-2.md",
    ]);
    expect(await library(lib.id)).toMatchObject({ status: "ready", lastError: null });
  });

  it("a held new document waits alongside a held changed one, both in one count", async () => {
    const { lib, deps, run, g } = await atTheLimit();
    g.source.put("g0/file-0.md", "y".repeat(40), "v2", "g0/file-0.md"); // changed
    g.source.docs.delete("g0/file-1.md");
    g.source.put("g0/moved-1.md", "x".repeat(40), "v1", "g0/moved-1.md"); // moved
    vi.setSystemTime(END - 3 * DAY + HOUR);
    await run();
    expect(deps.index.documents(lib.id).map((d) => `${d.path}:${d.content[0]}`)).toEqual([
      "g0/file-0.md:x", // its indexed version
      "g0/file-2.md:x",
    ]);
    expect((await library(lib.id)).lastError).toMatch(/held back 2 documents:/);
  });

  it("new text above the period's highest stored total still goes in at the limit", async () => {
    const { lib, deps, run, g } = await atTheLimit();
    g.source.put("g0/new.md", "n".repeat(40), "v1", "g0/new.md");
    vi.setSystemTime(END - 3 * DAY + HOUR);
    await run();
    expect(deps.index.documents(lib.id)).toHaveLength(4);
    expect(await library(lib.id)).toMatchObject({ status: "ready", lastError: null });
  });
});

describe("honest use is not charged (criterion 4)", () => {
  it("Team: a first import up to the stored limit, 1 GB, counts nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
    const org = await paidOrg();
    const g = githubShaped(TEAM_VOLUME_BYTES / MB, MB);
    const { lib, deps } = await indexed(org, g.source, {
      loadLimits: teamLimits,
      batchBytes: 64 * MB,
      batchDocs: 1_000,
    });
    expect(await library(lib.id)).toMatchObject({
      status: "ready",
      storedBytes: TEAM_VOLUME_BYTES,
    });
    expect(deps.index.documents(lib.id)).toHaveLength(1_000);
    expect(await used(org)).toBe(0);
  }, 120_000);

  it("Free: a first import of 100 MB, in slices, counts nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
    const org = await freeOrg();
    const g = githubShaped(100, MB);
    const { lib } = await indexed(org, g.source, { volumeSwitches: ON });
    expect(await library(lib.id)).toMatchObject({ status: "ready", storedBytes: 100 * MB });
    expect(await used(org)).toBe(0);
  }, 120_000);

  it.each(Object.entries(PLANS))(
    "%s: growth above the period's highest stored total counts nothing; new text below it counts",
    async (_, plan) => {
      vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
      const org = await plan.org();
      const source = new FakeSource();
      source.put("a", "a".repeat(40));
      source.put("b", "b".repeat(40));
      const { run } = await indexed(org, source, plan.deps);
      source.put("c", "c".repeat(40));
      vi.setSystemTime(START + 2 * HOUR);
      await run();
      expect(await used(org)).toBe(0); // 80 -> 120: growth
      // b (40) deleted and d (60) added: 40 bytes take b's place, 20 are growth.
      source.docs.delete("b");
      source.put("d", "d".repeat(60));
      vi.setSystemTime(START + 3 * HOUR);
      await run();
      expect(await used(org)).toBe(40);
      // Shrinking and growing back: the shrink of a is an update (its 10 bytes), and e takes
      // the 30 bytes of the room a left below the highest (140) before it grows past it.
      source.put("a", "a".repeat(10), "v2");
      source.put("e", "e".repeat(50));
      vi.setSystemTime(START + 4 * HOUR);
      await run();
      expect(await used(org)).toBe(40 + 10 + 30);
    },
  );

  it.each(Object.entries(PLANS))(
    "%s: content deleted on a period's last day and added back on the next one's first counts nothing",
    async (_, plan) => {
      // The paid period ends 5 December 09:30; the next one starts then.
      vi.useFakeTimers({ toFake: ["Date"], now: END - DAY });
      const org = await plan.org();
      const g = githubShaped(3, 40);
      const { lib, deps, run } = await indexed(org, g.source, plan.deps);
      g.remove();
      vi.setSystemTime(END - HOUR);
      await run();
      expect(deps.index.documents(lib.id)).toEqual([]);
      g.restore();
      vi.setSystemTime(END + HOUR);
      await run();
      expect(deps.index.documents(lib.id)).toHaveLength(3);
      expect(await used(org)).toBe(0);
      expect(await used(org, new Date(END - 1))).toBe(0);
      // The same within one period is an update.
      g.remove();
      vi.setSystemTime(END + 2 * HOUR);
      await run();
      g.restore();
      vi.setSystemTime(END + 3 * HOUR);
      await run();
      expect(await used(org)).toBe(120);
    },
  );

  it("Free: deleted on the last day of a month and added back on the first of the next counts nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-11-29T12:00:00Z") });
    const org = await freeOrg();
    const g = githubShaped(3, 40);
    const { run } = await indexed(org, g.source, { volumeSwitches: ON });
    g.remove();
    vi.setSystemTime(Date.parse("2026-11-30T23:00:00Z"));
    await run();
    g.restore();
    vi.setSystemTime(Date.parse("2026-12-01T00:30:00Z"));
    await run();
    expect(await used(org)).toBe(0);
  });

  it("two libraries of one organization importing at once count nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
    const org = await paidOrg();
    const sources = [githubShaped(10, 1_000), githubShaped(10, 1_000)];
    const libs = await Promise.all(
      sources.map(() => makeLibrary(db, org, { status: "pending", sourceType: "github" })),
    );
    await Promise.all(
      libs.map((lib, i) =>
        drain(engineDeps(db, sources[i]!.source, { loadLimits: teamLimits, batchDocs: 2 }), {
          organizationId: org,
          libraryId: lib.id,
          trigger: "initial",
        }),
      ),
    );
    expect(await used(org)).toBe(0);
    expect(await scopeStored(org)).toBe(20_000);
  });

  it("a first import refused before the embedder (free budget) and retried stays a first import", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
    const org = await freeOrg();
    const g = githubShaped(3, 40);
    let refusals = 1;
    const lib = await makeLibrary(db, org, { status: "pending", sourceType: "github" });
    const deps = engineDeps(db, g.source, {
      volumeSwitches: ON,
      reserveFreeEmbedBytes: async () =>
        refusals-- > 0
          ? { allowed: false, resumeAt: new Date(Date.now() + MINUTE), reason: "person" as const }
          : { allowed: true, resumeAt: new Date() },
    });
    const req = { organizationId: org, libraryId: lib.id, trigger: "initial" as const };
    expect((await runSyncSlice(deps, req)).outcome).not.toBe("succeeded");
    vi.setSystemTime(START + HOUR + 2 * MINUTE);
    expect((await drain(deps, { ...req, trigger: "scheduled" })).outcome).toBe("succeeded");
    expect(deps.index.documents(lib.id)).toHaveLength(3);
    expect(await used(org)).toBe(0);
  });

  it("a first import through an outage stays a first import", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
    const org = await paidOrg();
    const g = githubShaped(3, 40);
    const index = new MemoryLibraryIndex();
    index.failUpserts = 3;
    const lib = await makeLibrary(db, org, { status: "pending", sourceType: "github" });
    const deps = engineDeps(db, g.source, { loadLimits: teamLimits, index });
    for (let h = 0; h < 3; h++) {
      vi.setSystemTime(START + HOUR + h * HOUR);
      // The index refuses the write: the slice fails, and the run is retried later.
      await expect(
        drain(deps, {
          organizationId: org,
          libraryId: lib.id,
          trigger: h === 0 ? "initial" : "scheduled",
        }),
      ).rejects.toThrow(/index unavailable/);
    }
    vi.setSystemTime(START + 5 * HOUR);
    expect(
      (await drain(deps, { organizationId: org, libraryId: lib.id, trigger: "scheduled" })).outcome,
    ).toBe("succeeded");
    expect(index.documents(lib.id)).toHaveLength(3);
    expect(await used(org)).toBe(0);
  });
});

/** A deterministic random sequence (mulberry32). */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * An index whose calls can fail part-way: each document is split into 1 to 4 embedding
 * requests, reported as the real index does (`onEmbedded`); `fail(n)` picks the request that
 * fails (null: none; `n`: the write after every request was embedded) and how: the
 * provider's rate limit, or an unexpected error of ours. Counts the bytes embedded, and the
 * part not embedded of each document a failed call embedded in part. `before` runs at each
 * call, after the engine reserved the batch.
 */
function failingIndex(
  rand: () => number,
  fail: (requests: number) => { at: number; kind: "rate" | "error" } | null,
  before: () => Promise<void> = async () => {},
) {
  const index = new MemoryLibraryIndex();
  const upsert = index.upsertDocuments.bind(index);
  const stats = { embedded: 0, partial: 0, failures: { rate: 0, error: 0, afterEmbedding: 0 } };
  index.upsertDocuments = async (id, docs, options) => {
    await before();
    const requests = docs.flatMap((d) => {
      const bytes = Buffer.byteLength(d.content);
      const n = 1 + Math.floor(rand() * 4);
      return Array.from({ length: n }, (_, k) => ({
        id: d.sourceId,
        bytes: Math.floor((bytes * (k + 1)) / n) - Math.floor((bytes * k) / n),
      }));
    });
    const failure = fail(requests.length);
    const done = new Map<string, number>();
    for (const [i, r] of requests.entries()) {
      if (failure && i === failure.at) {
        for (const d of docs) {
          const got = done.get(d.sourceId) ?? 0;
          const total = Buffer.byteLength(d.content);
          if (got > 0 && got < total) stats.partial += total - got;
        }
        stats.failures[failure.kind]++;
        if (failure.kind === "rate") throw new EmbeddingRateLimitedError("slow down", 1_000);
        throw new Error("index unavailable (injected)");
      }
      stats.embedded += r.bytes;
      done.set(r.id, (done.get(r.id) ?? 0) + r.bytes);
      options?.onEmbedded?.([r.id]);
    }
    if (failure && failure.at >= requests.length) {
      stats.failures.afterEmbedding++;
      throw new Error("index write failed after embedding (injected)");
    }
    return upsert(id, docs, options);
  };
  return { index, stats };
}

describe("capToLimits' invariant across reserve, embed, store and fail", () => {
  // The invariant (see capToLimits): every write to the scope's stored bytes and counters is
  // in a transaction under the scope's lock; each accepted document keeps a share of the
  // updates count and of the highest stored total that covers its bytes, taken after the room
  // check and before anything is embedded; a share is given back only for a document of which
  // the provider embedded nothing, and a failed batch gives back the growth it reserved. So,
  // in every order of failure:
  // - embedded ≤ updates counted + highest stored total recorded, and counted ≤ the limit
  //   when enforced: a retry of text embedded and not stored is charged and held past it;
  // - an honest first import is counted only for what a failed call embedded and did not
  //   store, whatever another library of the scope does at the same time.

  const storedRows = async (org: string) => {
    const libs = await db
      .select({ id: schema.libraries.id, row: schema.libraries.storedBytes })
      .from(schema.libraries)
      .where(eq(schema.libraries.organizationId, org));
    const docs = await db
      .select({ lib: schema.documents.libraryId, bytes: schema.documents.bytes })
      .from(schema.documents)
      .where(eq(schema.documents.organizationId, org));
    return libs.map((l) => ({
      row: l.row,
      documents: docs.filter((d) => d.lib === l.id).reduce((s, d) => s + d.bytes, 0),
    }));
  };

  it("the reviewer's PoC B: A's first write fails unexpectedly, B imports, A's retry counts nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
    const org = await paidOrg();
    const index = new MemoryLibraryIndex();
    const [a, b] = [githubShaped(10, 1_000), githubShaped(10, 1_000)];
    const libs = await Promise.all(
      [a, b].map(() => makeLibrary(db, org, { status: "pending", sourceType: "github" })),
    );
    const deps = [a, b].map((g) =>
      engineDeps(db, g.source, { loadLimits: teamLimits, index, batchDocs: 10 }),
    );
    const req = (i: number, trigger: "initial" | "scheduled") => ({
      organizationId: org,
      libraryId: libs[i]!.id,
      trigger,
    });
    index.failUpserts = 1;
    await expect(drain(deps[0]!, req(0, "initial"))).rejects.toThrow(/index unavailable/);
    // Nothing of A is stored, and nothing of it is reserved any more.
    expect(await storedRows(org)).toContainEqual({ row: 0, documents: 0 });
    expect((await drain(deps[1]!, req(1, "initial"))).outcome).toBe("succeeded");
    vi.setSystemTime(START + 2 * HOUR);
    expect((await drain(deps[0]!, req(0, "scheduled"))).outcome).toBe("succeeded");
    expect(await used(org)).toBe(0);
    const v = await loadVolumeLimits(db, org, new Date());
    expect(v.updates.storedPeak.recordedBytes).toBe(20_000);
  });

  it("a failure after the manifest holds the batch keeps it stored: its raise stays, and a re-add counts", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
    const org = await paidOrg();
    const g = githubShaped(5, 1_000);
    const lib = await makeLibrary(db, org, { status: "pending", sourceType: "github" });
    const deps = engineDeps(db, g.source, { loadLimits: teamLimits, batchDocs: 5 });
    const req = (trigger: "initial" | "scheduled") => ({
      organizationId: org,
      libraryId: lib.id,
      trigger,
    });
    // The day's usage row is written after the manifest: make that write fail once. (Dropped
    // first too: a run that timed out never reached its `finally`.)
    const dropFailUsage =
      "drop trigger if exists fail_usage on usage_days; drop function if exists fail_usage();";
    try {
      await db.execute(
        sql.raw(`${dropFailUsage}
        create function fail_usage() returns trigger language plpgsql as
        $$ begin raise exception 'usage unavailable (injected)'; end $$;
        create trigger fail_usage before insert on usage_days
        for each row execute function fail_usage();`),
      );
      await expect(drain(deps, req("initial"))).rejects.toThrow(/usage_days/);
    } finally {
      await db.execute(sql.raw(dropFailUsage));
    }
    const v = await loadVolumeLimits(db, org, new Date());
    expect(await scopeStored(org)).toBe(5_000);
    expect(v.updates.storedPeak.recordedBytes).toBe(5_000);
    expect(v.updates.usedBytes).toBe(0);
    // The run carries on and ends; then four files go and come back. The stored total they
    // bring back was reached, so they count. (One stays: a sync that lists nothing deletes
    // nothing.)
    let hour = 1;
    const sync = async () => {
      vi.setSystemTime(START + ++hour * HOUR);
      expect((await drain(deps, req("scheduled"))).outcome).toBe("succeeded");
    };
    await sync();
    for (let i = 0; i < 4; i++) g.source.docs.delete(`g0/file-${i}.md`);
    await sync();
    expect(await scopeStored(org)).toBe(1_000);
    g.restore();
    await sync();
    expect(await scopeStored(org)).toBe(5_000);
    expect(await used(org)).toBe(4_000);
  });

  /** Fills the updates count of the paid organization's period up to `left` below the limit. */
  const fillUpdates = async (org: string, left: number) => {
    const v = await loadVolumeLimits(db, org, new Date());
    await consumeCounter(db, {
      ...v.updates.counter,
      max: Number.MAX_SAFE_INTEGER,
      amount: TEAM_VOLUME_BYTES - left,
      now: new Date(),
    });
    return TEAM_VOLUME_BYTES - left;
  };

  it("the reviewer's PoC D: updates used up, a new file embedded then failed is held at every retry", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
    const org = await paidOrg();
    const g = githubShaped(3, 1_000);
    const index = new MemoryLibraryIndex();
    const upsert = index.upsertDocuments.bind(index);
    let embeddedNew = 0;
    let failNew = true;
    index.upsertDocuments = async (id, docs, options) => {
      const fresh = docs.filter((d) => d.sourceId === "new.md");
      for (const d of fresh) {
        embeddedNew += Buffer.byteLength(d.content);
        options?.onEmbedded?.([d.sourceId]);
      }
      if (fresh.length && failNew) throw new Error("index write failed after embedding (injected)");
      return upsert(id, docs, options);
    };
    const lib = await makeLibrary(db, org, { status: "pending", sourceType: "github" });
    const deps = engineDeps(db, g.source, { loadLimits: teamLimits, index });
    const req = (trigger: "initial" | "scheduled") => ({
      organizationId: org,
      libraryId: lib.id,
      trigger,
    });
    expect((await drain(deps, req("initial"))).outcome).toBe("succeeded");
    await fillUpdates(org, 0);
    g.source.put("new.md", "n".repeat(1_000), "v1", "new.md");
    vi.setSystemTime(START + 2 * HOUR);
    await expect(drain(deps, req("scheduled"))).rejects.toThrow(/after embedding/);
    // It stays failing or not: either way it is never embedded again past the limit.
    for (let h = 3; h <= 12; h++) {
      failNew = h % 2 === 1;
      vi.setSystemTime(START + h * HOUR);
      await drain(deps, req("scheduled")).catch(() => null);
    }
    expect(embeddedNew).toBe(1_000);
    expect(await used(org)).toBe(TEAM_VOLUME_BYTES);
    expect(deps.index.documents(lib.id)).not.toContain("new.md");
    // A sync that listed it held it (a delta lists it once; the next full sync again).
    const runs = await db
      .select({ skipped: schema.syncRuns.documentsSkipped })
      .from(schema.syncRuns)
      .where(eq(schema.syncRuns.libraryId, lib.id));
    expect(runs.some((r) => r.skipped > 0)).toBe(true);
  });

  // The reviewer's PoC E and E2: A's first write fails before anything is embedded, and B's
  // check of the same scope meets A's give-back. E: B's check starts while the give-back is
  // under way. E2: the give-back commits between B's read of the highest stored total and its
  // read of the libraries' bytes. Only the scope's lock in `failed` keeps E2 consistent.
  it.each([
    ["E: B's check starts during A's give-back", false],
    ["E2: A's give-back commits between two reads of B's check", true],
  ])(
    "the reviewer's PoC %s: B's first import counts nothing",
    async (_, betweenReads) => {
      vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
      const org = await paidOrg();
      const [a, b] = [githubShaped(10, 1_000), githubShaped(15, 1_000)];
      const index = new MemoryLibraryIndex();
      const upsert = index.upsertDocuments.bind(index);
      const [libA, libB] = await Promise.all(
        [a, b].map(() => makeLibrary(db, org, { status: "pending", sourceType: "github" })),
      );
      let failA = 1;
      index.upsertDocuments = async (id, docs, options) => {
        if (id === libA!.id && failA-- > 0) throw new Error("index unavailable (injected)");
        return upsert(id, docs, options);
      };
      let aDone: Promise<string> = Promise.resolve("");
      let stalled = false;
      // E2: B's check under capToLimits' transaction (not the slice's first read, on `db`)
      // waits, after reading the highest stored total, until A's slice has ended.
      const stallB: NonNullable<SyncDeps["loadLimits"]> = (tx, ...rest) => {
        if (!betweenReads || (tx as unknown) === db) return teamLimits(tx, ...rest);
        const proxied = new Proxy(tx, {
          get(target, prop, receiver) {
            const v = Reflect.get(target, prop, receiver);
            if (prop !== "execute") return typeof v === "function" ? v.bind(target) : v;
            return async (q: unknown) => {
              const r = await (v as (q: unknown) => Promise<unknown>).call(target, q);
              const text = JSON.stringify((q as { queryChunks?: unknown }).queryChunks ?? "");
              if (!stalled && text.includes("volume-stored-peak")) {
                stalled = true;
                await aDone;
              }
              return r;
            };
          },
        });
        return teamLimits(proxied, ...rest);
      };
      const depsA = engineDeps(db, a.source, { loadLimits: teamLimits, index });
      const depsB = engineDeps(db, b.source, { loadLimits: stallB, index });
      // Any decrement of a counter sleeps, so B's check falls inside A's give-back. (Dropped
      // first too: a run that timed out never reached its `finally`.)
      const dropSlowRefund =
        "drop trigger if exists slow_refund on counters; drop function if exists slow_refund();";
      try {
        await db.execute(
          sql.raw(`${dropSlowRefund}
        create function slow_refund() returns trigger language plpgsql as
        $$ begin if new.count < old.count then perform pg_sleep(1.5); end if; return new; end $$;
        create trigger slow_refund before update on counters
        for each row execute function slow_refund();`),
        );
        aDone = drain(depsA, {
          organizationId: org,
          libraryId: libA!.id,
          trigger: "initial",
        }).then(
          (o) => o.outcome,
          (e: Error) => e.message,
        );
        let inGiveBack = false;
        for (let i = 0; i < 300 && !inGiveBack; i++) {
          const { rows } = await db.execute<{ n: string }>(
            // A's own give-back: its refund, asleep, in this database (only A refunds here,
            // and B has not started). Under the lock, which A then holds.
            sql`select count(*)::text as n from pg_stat_activity
                 where datname = current_database() and pid <> pg_backend_pid()
                   and wait_event = 'PgSleep' and query like '%UPDATE counters SET count = GREATEST%'`,
          );
          inGiveBack = Number(rows[0]!.n) > 0;
          if (!inGiveBack) await new Promise((r) => setTimeout(r, 10));
        }
        expect(inGiveBack).toBe(true);
        const bDone = await drain(depsB, {
          organizationId: org,
          libraryId: libB!.id,
          trigger: "initial",
        });
        expect(await aDone).toMatch(/index unavailable/);
        expect(bDone.outcome).toBe("succeeded");
        expect(stalled).toBe(betweenReads);
      } finally {
        await db.execute(sql.raw(dropSlowRefund));
      }
      const v = await loadVolumeLimits(db, org, new Date());
      expect(await scopeStored(org)).toBe(15_000);
      expect(v.updates.usedBytes).toBe(0);
      expect(v.updates.storedPeak.recordedBytes).toBe(15_000);
    },
    30_000,
  );

  it("over random failures, renames and re-adds of two libraries, enforced near the limit, the bound holds after every slice", async () => {
    const LEFT = 5_000;
    const seen = { rate: 0, error: 0, afterEmbedding: 0, held: 0 };
    for (let seed = 1; seed <= 10; seed++) {
      await truncateAll();
      vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
      const rand = seeded(1_000 + seed);
      const org = await paidOrg();
      let highest = 0;
      const sample = async () => {
        highest = Math.max(highest, await scopeStored(org));
      };
      const { index, stats } = failingIndex(
        rand,
        (n) =>
          rand() < 0.4
            ? { at: Math.floor(rand() * (n + 1)), kind: rand() < 0.5 ? "rate" : "error" }
            : null,
        sample,
      );
      const sources = [githubShaped(6, 1_000), githubShaped(6, 1_000)];
      const libs = await Promise.all(
        sources.map(() => makeLibrary(db, org, { status: "pending", sourceType: "github" })),
      );
      const deps = sources.map((g) =>
        engineDeps(db, g.source, { loadLimits: teamLimits, index, batchDocs: 3 }),
      );
      // The updates are filled once the libraries' first sync started: near the limit.
      let filled = 0;
      for (let round = 0; round < 24; round++) {
        for (const i of [0, 1]) {
          const g = sources[i]!;
          if (round > 0) {
            const act = rand();
            if (act < 0.3) g.rename();
            else if (act < 0.5) {
              for (const k of [...g.source.docs.keys()].slice(0, 3)) g.source.docs.delete(k);
            } else if (act < 0.7) g.restore();
          }
          vi.setSystemTime(START + HOUR + round * HOUR + i * MINUTE);
          await drain(deps[i]!, {
            organizationId: org,
            libraryId: libs[i]!.id,
            trigger: round === 0 ? "initial" : "scheduled",
          }).catch(() => null);
          if (round === 0 && i === 1) filled = await fillUpdates(org, LEFT);
          await sample();
          // After every slice: the bound, in the counters and against the stored totals.
          const v = await loadVolumeLimits(db, org, new Date());
          const counted = v.updates.usedBytes - filled;
          const at = `seed ${seed}, round ${round}, library ${i}`;
          expect(v.updates.usedBytes, at).toBeLessThanOrEqual(TEAM_VOLUME_BYTES);
          expect(stats.embedded, at).toBeLessThanOrEqual(
            v.updates.storedPeak.recordedBytes + counted,
          );
          expect(stats.embedded, at).toBeLessThanOrEqual(highest + counted);
          expect(v.updates.storedPeak.recordedBytes, at).toBeGreaterThanOrEqual(
            await scopeStored(org),
          );
          for (const r of await storedRows(org)) expect(r.row, at).toBe(r.documents);
        }
      }
      for (const lib of libs) {
        if ((await library(lib.id)).status === "limit_reached") seen.held++;
      }
      seen.rate += stats.failures.rate;
      seen.error += stats.failures.error;
      seen.afterEmbedding += stats.failures.afterEmbedding;
    }
    // The sequences reach every kind of failure, and the limit holds documents back.
    expect(seen.rate).toBeGreaterThan(0);
    expect(seen.error).toBeGreaterThan(0);
    expect(seen.afterEmbedding).toBeGreaterThan(0);
    expect(seen.held).toBeGreaterThan(0);
  }, 240_000);

  it("over random failures of two libraries' first imports, the counted bytes are what was paid for and not stored", async () => {
    let failures = { rate: 0, error: 0 };
    let partialSeen = 0;
    for (let seed = 1; seed <= 12; seed++) {
      await truncateAll();
      vi.useFakeTimers({ toFake: ["Date"], now: START + HOUR });
      const rand = seeded(seed);
      const { index, stats } = failingIndex(rand, (n) =>
        rand() < 0.5
          ? { at: Math.floor(rand() * (n + 1)), kind: rand() < 0.5 ? "rate" : "error" }
          : null,
      );
      const org = await paidOrg();
      const sources = [githubShaped(6, 1_000), githubShaped(6, 1_000)];
      const libs = await Promise.all(
        sources.map(() => makeLibrary(db, org, { status: "pending", sourceType: "github" })),
      );
      const deps = sources.map((g) =>
        engineDeps(db, g.source, { loadLimits: teamLimits, index, batchDocs: 3 }),
      );
      const done = [false, false];
      for (let round = 0; round < 40 && !(done[0] && done[1]); round++) {
        for (const i of [0, 1]) {
          if (done[i]) continue;
          vi.setSystemTime(START + HOUR + round * HOUR + i * MINUTE);
          const outcome = await drain(deps[i]!, {
            organizationId: org,
            libraryId: libs[i]!.id,
            trigger: round === 0 ? "initial" : "scheduled",
          }).catch(() => null);
          if (outcome?.outcome === "succeeded") {
            const docs = await db
              .select({ id: schema.documents.id })
              .from(schema.documents)
              .where(eq(schema.documents.libraryId, libs[i]!.id));
            done[i] = docs.length === 6;
          }
          // No slice is running: every library's row says what it stores.
          for (const r of await storedRows(org)) expect(r.row, `seed ${seed}`).toBe(r.documents);
        }
      }
      expect(done, `seed ${seed}`).toEqual([true, true]);
      const v = await loadVolumeLimits(db, org, new Date());
      const stored = await scopeStored(org);
      expect(stored).toBe(12_000);
      expect(v.updates.storedPeak.recordedBytes, `seed ${seed}`).toBe(stored);
      expect(v.updates.usedBytes + stored - stats.embedded, `seed ${seed}`).toBe(stats.partial);
      failures = {
        rate: failures.rate + stats.failures.rate,
        error: failures.error + stats.failures.error,
      };
      partialSeen += stats.partial;
    }
    // The sequences reach both kinds of failure, and documents embedded in part.
    expect(failures.rate).toBeGreaterThan(0);
    expect(failures.error).toBeGreaterThan(0);
    expect(partialSeen).toBeGreaterThan(0);
  }, 120_000);
});

describe("updateCost", () => {
  it.each([
    ["indexed, whole", { bytes: 40, previous: {} }, 100, 100, 40],
    ["indexed, even above the highest", { bytes: 40, previous: {} }, 100, 100, 40],
    ["new, at the highest: a first import", { bytes: 40, previous: undefined }, 100, 100, 0],
    ["new, below the highest by more", { bytes: 40, previous: undefined }, 50, 100, 40],
    ["new, below the highest by less", { bytes: 40, previous: undefined }, 80, 100, 20],
    ["new, below the highest by exactly it", { bytes: 40, previous: undefined }, 60, 100, 40],
  ])("%s", (_, item, stored, peak, cost) => {
    expect(updateCost(item, stored, peak)).toBe(cost);
  });
});
