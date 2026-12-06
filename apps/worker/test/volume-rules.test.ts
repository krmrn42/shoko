/**
 * D33, issue #374: one volume limit per team, covering the text it stores and the text it
 * updates in a period, with work waiting past it. The rows of kb/dev-guide.md, "What a sync
 * may do", that the updates limit adds, through the real engine, real Postgres and the real
 * limits (@shoko/billing), a fake source and the in-memory index.
 *
 * The property every row holds: with its switch on, the bytes of documents already indexed
 * that a sync writes again never take a scope's period past its limit; what does not fit
 * keeps its indexed version, searchable, and the next full sync offers it again. With the
 * switch off the same bytes are counted and nothing is held.
 *
 * `Date` is faked, so the engine, @shoko/billing and the counters see the same instant.
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadVolumeLimits,
  TEAM_VOLUME_BYTES,
  VOLUME_SWITCHES,
  type VolumeSwitches,
} from "@shoko/billing";
import { schema, type Database } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { setupTestDatabase } from "@shoko/db/testing";
import { EmbeddingRateLimitedError } from "@shoko/search";
import { MemoryLibraryIndex } from "../src/memory-index";
import { runSyncSlice, type SyncDeps } from "../src/sync/engine";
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
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const FREE_LIMIT = 100 * MB;
const MID_MONTH = Date.parse("2026-11-10T12:00:00Z");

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

/** A free organization; `owner` puts it in that person's pool (D6). */
async function freeOrg(owner?: string) {
  const org = await makeOrg(db);
  if (owner) {
    await db
      .insert(schema.organizationStates)
      .values({ organizationId: org, createdByUserId: owner });
  }
  return org;
}

async function meteredOrg(period = { start: "2026-11-05T09:30:00Z", end: "2026-12-05T09:30:00Z" }) {
  const org = await makeOrg(db);
  await db.insert(schema.subscriptions).values({
    organizationId: org,
    plan: "paid",
    state: "active",
    currentPeriodStart: new Date(period.start),
    currentPeriodEnd: new Date(period.end),
  });
  return org;
}

/** Take `bytes` from the organization's updates counter for the current period. */
async function useUpdates(org: string, bytes: number) {
  const { updates } = await loadVolumeLimits(db, org, new Date());
  await consumeCounter(db, {
    key: updates.counter.key,
    windowMs: updates.counter.windowMs,
    max: Number.MAX_SAFE_INTEGER,
    amount: bytes,
    now: new Date(),
  });
}

const used = async (org: string) => (await loadVolumeLimits(db, org, new Date())).updates.usedBytes;

const library = async (id: string) =>
  (await db.select().from(schema.libraries).where(eq(schema.libraries.id, id)))[0]!;

/** A library of `org` over `source`, its first sync done (a first indexing: never counted). */
async function indexed(
  org: string,
  source: FakeSource,
  switches: VolumeSwitches,
  extra: Partial<SyncDeps> = {},
) {
  const lib = await makeLibrary(db, org, { status: "pending" });
  const deps = engineDeps(db, source, { volumeSwitches: switches, ...extra });
  const run = (trigger: "initial" | "scheduled" | "manual" = "scheduled") =>
    drain(deps, { organizationId: org, libraryId: lib.id, trigger });
  expect((await run("initial")).outcome).toBe("succeeded");
  return { lib, deps, run };
}

/** One sync, every slice of it. */
async function drain(deps: ReturnType<typeof engineDeps>, req: Parameters<typeof runSyncSlice>[1]) {
  let o = await runSyncSlice(deps, req);
  while (o.outcome === "continued") o = await runSyncSlice(deps, deps.jobs.shift()!);
  return o;
}

const contents = (index: MemoryLibraryIndex, libraryId: string) =>
  index
    .documents(libraryId)
    .map((d) => `${d.sourceId}:${d.content}`)
    .sort();

/** a and b of 40 bytes, indexed; then a and b rewritten at the same size and d added. */
function changingSource() {
  const source = new FakeSource();
  source.put("a", "a".repeat(40));
  source.put("b", "b".repeat(40));
  const change = () => {
    source.put("a", "A".repeat(40), "v2");
    source.put("b", "B".repeat(40), "v2");
    source.put("d", "d".repeat(40));
  };
  return { source, change };
}

describe.each(["full", "delta"] as const)("updates limit x %s sync", (kind) => {
  /** The run under test: a delta an hour after the first sync, or a full one a day after. */
  const advance = () => vi.setSystemTime(Date.now() + (kind === "delta" ? HOUR : DAY + 60_000));

  async function freeScenario(switches: VolumeSwitches, usedBefore: number) {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    const org = await freeOrg("person-1");
    const { source, change } = changingSource();
    const { lib, deps, run } = await indexed(org, source, switches);
    expect(await used(org)).toBe(0); // the first indexing is not an update
    await useUpdates(org, usedBefore);
    change();
    advance();
    expect((await run()).outcome).toBe("succeeded");
    const [last] = await db
      .select()
      .from(schema.syncRuns)
      .where(eq(schema.syncRuns.libraryId, lib.id))
      .orderBy(schema.syncRuns.createdAt)
      .then((r) => r.slice(-1));
    expect(last!.kind).toBe(kind);
    return { org, lib, deps, l: await library(lib.id), after: await used(org) };
  }

  const UPDATED = ["a:" + "A".repeat(40), "b:" + "B".repeat(40), "d:" + "d".repeat(40)];
  const HELD = ["a:" + "a".repeat(40), "b:" + "b".repeat(40), "d:" + "d".repeat(40)];

  it.each([
    ["under the limit", FREE_LIMIT - 80],
    ["at the limit", FREE_LIMIT],
    ["over the limit", FREE_LIMIT + 10],
  ])("free, %s, switch off: everything is updated and counted, ready", async (_, before) => {
    const o = await freeScenario(OFF, before);
    expect(contents(o.deps.index, o.lib.id)).toEqual(UPDATED);
    expect(o.l).toMatchObject({ status: "ready", lastError: null });
    expect(o.after).toBe(before + 80); // a and b, not d (new)
  });

  it("free, under the limit, switch on: the changes that fit are updated, ready", async () => {
    const o = await freeScenario(ON, FREE_LIMIT - 80);
    expect(contents(o.deps.index, o.lib.id)).toEqual(UPDATED);
    expect(o.l).toMatchObject({ status: "ready", lastError: null });
    expect(o.after).toBe(FREE_LIMIT);
  });

  it("free, room for one change only, switch on: one updated, one held", async () => {
    const o = await freeScenario(ON, FREE_LIMIT - 40);
    expect(contents(o.deps.index, o.lib.id)).toEqual([
      "a:" + "A".repeat(40),
      "b:" + "b".repeat(40),
      "d:" + "d".repeat(40),
    ]);
    expect(o.l.status).toBe("limit_reached");
    expect(o.l.lastError).toMatch(/held back 1 document\b/);
    expect(o.after).toBe(FREE_LIMIT);
  });

  it.each([
    ["at the limit", FREE_LIMIT],
    ["over the limit", FREE_LIMIT + 10],
  ])(
    "free, %s, switch on: changes keep their indexed version, new documents go in",
    async (_, before) => {
      const o = await freeScenario(ON, before);
      expect(contents(o.deps.index, o.lib.id)).toEqual(HELD);
      expect(o.l.status).toBe("limit_reached");
      expect(o.l.lastError).toBe(
        "The updates limit held back 2 documents: the free plan's updates are used up, " +
          "100 MB of 100 MB so far this month. Updates are changed documents, and new text " +
          "that replaces text deleted this month, such as renamed or moved files or a library deleted and added back. " +
          "Of the documents held back, changed ones stay searchable as they were; the others are not searchable yet. " +
          "Deletions are applied. The documents held back go in by themselves within a day " +
          // #350: paid plans are on sale, so an upgrade is offered.
          "after the limit resets on 1 December 2026, or sooner once an owner upgrades in Settings, Billing.",
      );
      expect(o.after).toBe(before); // nothing taken
    },
  );

  it("metered, switch off: past 1 GB everything is updated and counted", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    const org = await meteredOrg();
    const { source, change } = changingSource();
    const { lib, deps, run } = await indexed(org, source, OFF);
    await useUpdates(org, 5 * TEAM_VOLUME_BYTES);
    change();
    advance();
    await run();
    expect(contents(deps.index, lib.id)).toEqual(UPDATED);
    expect((await library(lib.id)).status).toBe("ready");
    expect(await used(org)).toBe(5 * TEAM_VOLUME_BYTES + 80);
  });

  it("metered, switch on, at its limit: changes held, the message names the paid plan", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    const org = await meteredOrg();
    const { source, change } = changingSource();
    const { lib, deps, run } = await indexed(org, source, ON);
    await useUpdates(org, TEAM_VOLUME_BYTES);
    change();
    advance();
    await run();
    expect(contents(deps.index, lib.id)).toEqual(HELD);
    const l = await library(lib.id);
    expect(l.status).toBe("limit_reached");
    expect(l.lastError).toMatch(
      /^The updates limit held back 2 documents: your paid plan's updates are used up, 1 GB of 1 GB so far this billing period\. The limit is the larger of 1 GB and the most text your organization stored this billing period\. .* resets on 5 December 2026, or sooner once the limit rises with the text your organization stores\.$/,
    );
    // The paid plan's own message: the spending limit's alert does not take it for its own.
    expect(l.lastError).not.toMatch(/spending limit/);
  });
});

/**
 * Text stored keeps today's rule whatever the updates switch says (D6, "At a cap a sync does
 * not stop"). The change: b deleted, a shrunk (an update of 10 bytes), c grown to 80 (an
 * update), d new.
 */
describe.each(["full", "delta"] as const)("text stored x %s sync, with each switch", (kind) => {
  async function storedScenario(switches: VolumeSwitches, room: number, updatesUsed = 0) {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    const org = await freeOrg();
    const source = new FakeSource();
    source.put("a", "a".repeat(40));
    source.put("b", "b".repeat(40));
    source.put("c", "c".repeat(40));
    const { lib, deps, run } = await indexed(org, source, switches);
    // Another library leaves `room` bytes of the 100 MB (negative: the pool is over it).
    await makeLibrary(db, org, {
      status: "ready",
      storedBytes: FREE_LIMIT - 120 - room,
      createdAt: new Date(MID_MONTH - 20 * DAY),
    });
    await useUpdates(org, updatesUsed);
    source.docs.delete("b");
    source.put("a", "a".repeat(10), "v2");
    source.put("c", "c".repeat(80), "v2");
    source.put("d", "d".repeat(40));
    vi.setSystemTime(MID_MONTH + (kind === "delta" ? HOUR : DAY + 60_000));
    await run();
    const docs = deps.index
      .documents(lib.id)
      .map((d) => `${d.sourceId}:${d.content.length}`)
      .sort();
    return { l: await library(lib.id), docs, used: await used(org) };
  }

  it.each([
    ["off", OFF],
    ["on", ON],
  ])("under the limit, switch %s: everything applied, ready", async (_, switches) => {
    const o = await storedScenario(switches, 1_000);
    expect(o.docs).toEqual(["a:10", "c:80", "d:40"]);
    expect(o.l).toMatchObject({ status: "ready", lastError: null });
    expect(o.used).toBe(90); // a's 10 bytes and c's 80
  });

  it.each([
    ["at the limit", "off", OFF, 0],
    ["at the limit", "on", ON, 0],
    ["over the limit", "off", OFF, -10],
    ["over the limit", "on", ON, -10],
  ])(
    "%s, switch %s: deletions and the shrink only, limit_reached",
    async (_, __, switches, room) => {
      const o = await storedScenario(switches, room);
      if (kind === "full") {
        // Deletions come at the end of a full sync, so b's room is not free yet.
        expect(o.docs).toEqual(["a:10", "c:40"]);
        expect(o.l.lastError).toMatch(/did not add 2 new or grown documents/);
      } else {
        // A delta applies b's deletion first: c may grow into b's and a's room when the
        // pool was at the limit, not when it was over it by more than that room.
        expect(o.docs).toEqual(["a:10", "c:80"]);
        expect(o.l.lastError).toMatch(/did not add 1 new or grown document\b/);
      }
      expect(o.l.status).toBe("limit_reached");
      expect(o.l.lastError).not.toMatch(/held back/);
    },
  );

  it("at both limits, switch on: each holds what it holds, and the message names each", async () => {
    const o = await storedScenario(ON, 0, FREE_LIMIT);
    expect(o.l.status).toBe("limit_reached");
    if (kind === "full") {
      // b's room is freed only at the end: c's growth and d do not fit the storage; a's
      // shrink fits it but is an update, and the updates are used up.
      expect(o.docs).toEqual(["a:40", "c:40"]);
      expect(o.l.lastError).toMatch(
        /^The free plan's 100 MB of indexed text is full .* did not add 2 new or grown documents\. .*\n\nThe updates limit held back 1 document: the free plan's updates are used up/,
      );
      // Each paragraph says what its limit needs: the held documents go in by themselves; the
      // storage cap needs room made.
      expect(o.l.lastError).toMatch(
        /To make room, .*\n\n.*The documents held back go in by themselves/,
      );
      expect(o.l.lastError).not.toMatch(/Nothing needs doing|everything waiting/);
    } else {
      // b's deletion comes first: d fits in its room; a and c are updates, both held. (d
      // is not an update: the other library's bytes reached the database without a check,
      // so the period's highest stored total starts at this sync's, after b went.)
      expect(o.docs).toEqual(["a:40", "c:40", "d:40"]);
      expect(o.l.lastError).toMatch(
        /^The updates limit held back 2 documents: the free plan's updates are used up/,
      );
    }
    expect(o.used).toBe(FREE_LIMIT);
  });
});

describe("metered paid: how much it may update (the owner's answer on #350, part 2)", () => {
  /** An organization that stored 2 GB earlier in the period and updated 1.5 GB since. */
  async function scenario(rule: VolumeSwitches["meteredUpdatesRule"]) {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    const org = await meteredOrg();
    await db.insert(schema.usageDays).values({
      organizationId: org,
      day: "2026-11-07",
      storedBytes: 2 * TEAM_VOLUME_BYTES,
    });
    const { source, change } = changingSource();
    const { lib, deps, run } = await indexed(org, source, { ...ON, meteredUpdatesRule: rule });
    await useUpdates(org, 1.5 * TEAM_VOLUME_BYTES);
    change();
    vi.setSystemTime(MID_MONTH + HOUR);
    await run();
    return { status: (await library(lib.id)).status, docs: contents(deps.index, lib.id) };
  }

  it("A, the larger of 1 GB and the most stored in the period: 2 GB, so it is updated", async () => {
    expect(await scenario("larger-of-1gb-and-stored")).toMatchObject({ status: "ready" });
  });

  it("B, 1 GB whatever it stores: held", async () => {
    expect(await scenario("1gb")).toMatchObject({ status: "limit_reached" });
  });
});

describe("what counts as an update", () => {
  it("documents already indexed written again, by the UTF-8 bytes of their new text; not first indexing, not deletions", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    const org = await freeOrg();
    const source = new FakeSource();
    source.put("a", "first");
    source.put("b", "gone soon");
    const { run } = await indexed(org, source, OFF);
    expect(await used(org)).toBe(0);

    source.put("a", "café ☕", "v2"); // 6 characters, 9 bytes
    source.docs.delete("b");
    source.put("c", "brand new document"); // 18 bytes
    vi.setSystemTime(MID_MONTH + HOUR);
    await run();
    // a's 9 bytes; and c's first 5, which take the place of b's text deleted this month
    // (#393: the stored total was 14, then 9 after b went and a grew): the rest of c is a
    // first import.
    expect(await used(org)).toBe(9 + 5);

    // Moved without a change of text: written again (and re-embedded), so it counts too.
    source.put("a", "café ☕", "v3", "moved/a.md");
    vi.setSystemTime(MID_MONTH + 2 * HOUR);
    await run();
    expect(await used(org)).toBe(23);

    // Unchanged: nothing written, nothing counted.
    vi.setSystemTime(MID_MONTH + DAY + 3 * HOUR);
    await run();
    expect(await used(org)).toBe(23);
  });

  it("free: one count across the free organizations the same person created (D6); paid: its own", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    const first = await freeOrg("person-2");
    const second = await freeOrg("person-2");
    const stranger = await freeOrg("person-3");
    for (const org of [first, second, stranger]) {
      const { source, change } = changingSource();
      const { run } = await indexed(org, source, OFF);
      change();
      vi.setSystemTime(Date.now() + HOUR);
      await run();
    }
    expect(await used(first)).toBe(160);
    expect(await used(second)).toBe(160);
    expect(await used(stranger)).toBe(80);
    const limits = await loadVolumeLimits(db, first, new Date());
    expect(limits.updates.shared).toBe(true);

    // The second one upgrades: it leaves the pool and counts on its own from then on.
    await db.insert(schema.subscriptions).values({
      organizationId: second,
      plan: "paid",
      state: "active",
      currentPeriodStart: new Date(MID_MONTH),
      currentPeriodEnd: new Date(MID_MONTH + 30 * DAY),
    });
    expect(await used(second)).toBe(0);
    expect(await used(first)).toBe(160);
  });

  it("a batch refused before it reaches the embedder (free budget) is not counted", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    const org = await freeOrg();
    const { source, change } = changingSource();
    let refusals = 0;
    const { lib, deps, run } = await indexed(org, source, ON, {
      reserveFreeEmbedBytes: async () =>
        refusals-- > 0
          ? { allowed: false, resumeAt: new Date(Date.now() + 60_000), reason: "person" as const }
          : { allowed: true, resumeAt: new Date() },
    });
    change();
    refusals = 1;
    vi.setSystemTime(MID_MONTH + HOUR);
    const first = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: lib.id,
      trigger: "scheduled",
    });
    // The sync pauses until the budget has room (it ends failed and is retried later).
    expect(first.outcome).not.toBe("succeeded");
    expect(await used(org)).toBe(0);
    vi.setSystemTime(MID_MONTH + HOUR + 2 * 60_000);
    expect((await run()).outcome).toBe("succeeded");
    expect(await used(org)).toBe(80);
  });

  it("two libraries of one pool syncing at once never take it past the limit together", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    const sources = [changingSource(), changingSource()];
    const orgs = [await freeOrg("person-4"), await freeOrg("person-4")];
    const runs = [];
    for (const [i, org] of orgs.entries()) runs.push(await indexed(org, sources[i]!.source, ON));
    await useUpdates(orgs[0]!, FREE_LIMIT - 120); // room for 3 of the 4 changes
    for (const s of sources) s.change();
    vi.setSystemTime(MID_MONTH + HOUR);
    await Promise.all(runs.map((r) => r.run()));
    expect(await used(orgs[0]!)).toBe(FREE_LIMIT);
    const statuses = await Promise.all(runs.map(async (r) => (await library(r.lib.id)).status));
    expect(statuses.sort()).toEqual(["limit_reached", "ready"]);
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
 * An index whose embedding requests can fail: `parts(doc)` requests per document (its text
 * split evenly), in order, reported as the real index does (`onEmbedded`). `failAt` picks,
 * per call, the request the provider refuses (null: none). Counts what was embedded, and the
 * part not embedded of each document a failed call embedded in part (`partial`).
 */
function failingIndex(failAt: (requests: number) => number | null, parts: () => number = () => 2) {
  const index = new MemoryLibraryIndex();
  const upsert = index.upsertDocuments.bind(index);
  /** `deepest`: the most requests of a document a refusal found embedded in part. */
  const stats = { embedded: 0, partial: 0, deepest: 0, armed: false };
  index.upsertDocuments = async (id, docs, options) => {
    if (!stats.armed) return upsert(id, docs, options);
    const requests = docs.flatMap((d) => {
      const bytes = Buffer.byteLength(d.content);
      const n = parts();
      return Array.from({ length: n }, (_, k) => ({
        id: d.sourceId,
        of: n,
        bytes: Math.floor((bytes * (k + 1)) / n) - Math.floor((bytes * k) / n),
      }));
    });
    const at = failAt(requests.length);
    const done = new Map<string, number>();
    for (const [i, r] of requests.entries()) {
      if (i === at) {
        for (const d of docs) {
          const embedded = done.get(d.sourceId) ?? 0;
          const total = Buffer.byteLength(d.content);
          if (embedded > 0 && embedded < total) {
            stats.partial += total - embedded;
            const of = requests.find((q) => q.id === d.sourceId)!.of;
            stats.deepest = Math.max(stats.deepest, of);
          }
        }
        throw new EmbeddingRateLimitedError("slow down", 1_000);
      }
      stats.embedded += r.bytes;
      done.set(r.id, (done.get(r.id) ?? 0) + r.bytes);
      options?.onEmbedded?.([r.id]);
    }
    return upsert(id, docs, options);
  };
  return { index, stats };
}

/** `count` documents of `bytes`, each rewritten by `change()`. */
function rewrittenSource(count: number, bytes: number) {
  const source = new FakeSource();
  let version = 0;
  const change = () => {
    version++;
    for (let i = 0; i < count; i++) {
      source.put(`doc-${i}`, String(version % 10).repeat(bytes), `v${version}`);
    }
  };
  change();
  return { source, change };
}

describe("what is counted is what the provider embedded", () => {
  // The property, for a scope and a period: counted bytes are at least the bytes the
  // provider embedded for updates, and the excess is exactly the part not embedded of the
  // documents a failed call embedded in part (counted whole). An outage, however long and
  // however many retries, adds nothing.

  it("over random refusals, counted exceeds embedded only by the rest of documents embedded in part", async () => {
    let deepest = 0;
    for (let seed = 1; seed <= 20; seed++) {
      await truncateAll();
      vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
      const rand = seeded(seed);
      // One to four requests per document, so a refusal can land anywhere inside one.
      const { index, stats } = failingIndex(
        (n) => (rand() < 0.5 ? Math.floor(rand() * n) : null),
        () => 1 + Math.floor(rand() * 4),
      );
      const org = await freeOrg();
      const { source, change } = rewrittenSource(4, 1_000);
      const { run } = await indexed(org, source, OFF, { index });
      stats.armed = true;
      for (let sync = 1; sync <= 4; sync++) {
        change();
        vi.setSystemTime(MID_MONTH + sync * HOUR);
        await run();
        const counted = await used(org);
        expect(counted, `seed ${seed}, sync ${sync}`).toBeGreaterThanOrEqual(stats.embedded);
        expect(counted - stats.embedded, `seed ${seed}, sync ${sync}`).toBe(stats.partial);
      }
      deepest = Math.max(deepest, stats.deepest);
    }
    // The sequences reach a refusal inside a document of three or more requests.
    expect(deepest).toBeGreaterThanOrEqual(3);
    // 20 seeded runs against Postgres: about 3 s alone, near the 5 s default under load.
  }, 30_000);

  it("an outage counts nothing, however many syncs and retries run into it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    let down = true;
    const { index, stats } = failingIndex(() => (down ? 0 : null));
    const org = await freeOrg();
    const { source, change } = changingSource();
    const { run } = await indexed(org, source, OFF, { index });
    stats.armed = true;
    change();
    for (let h = 1; h <= 5; h++) {
      vi.setSystemTime(MID_MONTH + h * HOUR);
      await run();
      expect(await used(org)).toBe(0);
    }
    down = false;
    vi.setSystemTime(MID_MONTH + DAY + 6 * HOUR);
    expect((await run()).outcome).toBe("succeeded");
    expect(stats.embedded).toBe(120); // a and b changed (counted), d new (not)
    expect(await used(org)).toBe(80);
  });

  it("switched on with room for exactly the changes, an outage does not use the room up", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    let down = true;
    const { index, stats } = failingIndex(() => (down ? 0 : null));
    const org = await freeOrg();
    const { source, change } = changingSource();
    const { lib, run } = await indexed(org, source, ON, { index });
    stats.armed = true;
    await useUpdates(org, FREE_LIMIT - 80);
    change();
    vi.setSystemTime(MID_MONTH + HOUR);
    await run();
    expect(await used(org)).toBe(FREE_LIMIT - 80);
    down = false;
    vi.setSystemTime(MID_MONTH + DAY + 2 * HOUR);
    expect((await run()).outcome).toBe("succeeded");
    expect(await used(org)).toBe(FREE_LIMIT);
    expect((await library(lib.id)).status).toBe("ready");
    expect(contents(index, lib.id)).toContain(`a:${"A".repeat(40)}`);
  });
});

describe("waiting work resumes by itself (no Sync now)", () => {
  /** Free, switch on, at its limit on the last day of November: a and b held. */
  async function held(at = Date.parse("2026-11-30T12:00:00Z")) {
    vi.useFakeTimers({ toFake: ["Date"], now: at - DAY - 60_000 });
    const org = await freeOrg("person-5");
    const { source, change } = changingSource();
    const { lib, deps, run } = await indexed(org, source, ON);
    await useUpdates(org, FREE_LIMIT);
    change();
    vi.setSystemTime(at); // a day later: a full sync
    await run();
    expect((await library(lib.id)).status).toBe("limit_reached");
    expect(contents(deps.index, lib.id)[0]).toBe("a:" + "a".repeat(40));
    return { org, lib, deps, run };
  }

  it("the period resets: the next full sync, within a day, updates what waited", async () => {
    const { org, lib, deps, run } = await held();
    // Just after midnight: a delta, which offers only what changed since; nothing waits on it.
    vi.setSystemTime(Date.parse("2026-12-01T00:30:00Z"));
    await run();
    expect(contents(deps.index, lib.id)[0]).toBe("a:" + "a".repeat(40));
    // A day after the last full sync, the scheduled full sync offers a and b again.
    vi.setSystemTime(Date.parse("2026-12-01T12:01:00Z"));
    await run("scheduled");
    expect(contents(deps.index, lib.id)).toEqual([
      "a:" + "A".repeat(40),
      "b:" + "B".repeat(40),
      "d:" + "d".repeat(40),
    ]);
    expect(await library(lib.id)).toMatchObject({ status: "ready", lastError: null });
    expect(await used(org)).toBe(80); // December's count
  });

  it("an upgrade raises the limit: the next full sync, within a day, updates what waited", async () => {
    const { org, lib, deps, run } = await held(Date.parse("2026-11-20T12:00:00Z"));
    await db.insert(schema.subscriptions).values({
      organizationId: org,
      plan: "paid",
      state: "active",
      currentPeriodStart: new Date("2026-11-20T13:00:00Z"),
      currentPeriodEnd: new Date("2026-12-20T13:00:00Z"),
    });
    vi.setSystemTime(Date.parse("2026-11-21T12:01:00Z"));
    await run("scheduled");
    expect(contents(deps.index, lib.id)[0]).toBe("a:" + "A".repeat(40));
    expect((await library(lib.id)).status).toBe("ready");
  });

  it("text stored: an upgrade lets the next full sync add what the free cap left out", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MID_MONTH });
    const org = await freeOrg();
    const { source, change } = changingSource();
    const { lib, deps, run } = await indexed(org, source, ON);
    const stored = (await library(lib.id)).storedBytes;
    await makeLibrary(db, org, {
      status: "ready",
      storedBytes: FREE_LIMIT - stored,
      createdAt: new Date(MID_MONTH - 20 * DAY),
    });
    change();
    vi.setSystemTime(MID_MONTH + HOUR);
    await run();
    expect((await library(lib.id)).status).toBe("limit_reached");
    expect(contents(deps.index, lib.id)).not.toContain("d:" + "d".repeat(40));
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: org, plan: "paid", state: "active" });
    vi.setSystemTime(MID_MONTH + DAY + 2 * HOUR);
    await run("scheduled");
    expect(contents(deps.index, lib.id)).toContain("d:" + "d".repeat(40));
    expect((await library(lib.id)).status).toBe("ready");
  });
});

/**
 * The reviewer's PoC D on #350, through the real engine and Postgres: one library of 20
 * documents of 50 KB, each changed by a few bytes at every sync, on the free plan, whose
 * period is the calendar month. After its first indexing every write is an update, so what
 * the index embeds in a month is what the limit bounds. The index checks the bound at every
 * write, not only at the end.
 *
 * A sync through the engine costs tens of milliseconds, so a whole month every 5 minutes
 * (8,928 syncs) takes many minutes: CI runs a whole month hourly and two days every 5
 * minutes across the month's end; `SHOKO_VOLUME_WHOLE_PERIOD=1` runs the whole month every
 * 5 minutes too.
 */
describe("a library rewritten at every sync (#350, PoC D)", () => {
  const DOCS = 20;
  const SIZE = 50_000;
  const DEC = Date.parse("2026-12-01T00:00:00Z");
  const JAN = Date.parse("2027-01-01T00:00:00Z");

  async function rewritten(from: number, to: number, every: number, switches: VolumeSwitches) {
    vi.useFakeTimers({ toFake: ["Date"], now: from - DAY - HOUR });
    const org = await freeOrg("person-poc");
    const source = new FakeSource();
    source.pageSize = DOCS;
    let version = 0;
    const rewrite = () => {
      version++;
      const tail = String(version).padStart(8, "0");
      for (let i = 0; i < DOCS; i++) {
        source.put(`doc-${i}`, "x".repeat(SIZE - tail.length) + tail, `v${version}`);
      }
    };
    rewrite();
    const index = new MemoryLibraryIndex();
    const upsert = index.upsertDocuments.bind(index);
    /** Bytes embedded by month, and the most any month reached at any write. */
    const embedded = new Map<string, number>();
    let peak = 0;
    index.upsertDocuments = async (id, docs) => {
      const month = new Date().toISOString().slice(0, 7);
      const total =
        (embedded.get(month) ?? 0) + docs.reduce((s, d) => s + Buffer.byteLength(d.content), 0);
      embedded.set(month, total);
      peak = Math.max(peak, total);
      return upsert(id, docs);
    };
    const { lib, run } = await indexed(org, source, switches, { index });
    embedded.clear(); // the first indexing is not an update
    peak = 0;
    let syncs = 0;
    for (let t = from; t < to; t += every) {
      vi.setSystemTime(t);
      rewrite();
      await run();
      syncs++;
    }
    const usedIn = async (at: number) =>
      (await loadVolumeLimits(db, org, new Date(at))).updates.usedBytes;
    return {
      syncs,
      peak,
      december: embedded.get("2026-12") ?? 0,
      january: embedded.get("2027-01") ?? 0,
      decemberUsed: await usedIn(JAN - 1),
      januaryUsed: await usedIn(JAN),
      lib: await library(lib.id),
      latest: index.documents(lib.id)[0]!.content.slice(-8),
      version,
    };
  }

  const bounded = (o: Awaited<ReturnType<typeof rewritten>>) => {
    expect(o.peak).toBeLessThanOrEqual(FREE_LIMIT); // at every write
    expect(o.december).toBe(o.decemberUsed); // what is counted is what was embedded
    expect(o.december).toBeGreaterThan(FREE_LIMIT - DOCS * SIZE); // and the limit was used
    // January is a new period: the rewrites are embedded again, within its own limit.
    expect(o.january).toBe(o.januaryUsed);
    expect(o.january).toBeGreaterThan(FREE_LIMIT - DOCS * SIZE);
    expect(o.lib.status).toBe("limit_reached");
  };

  it("hourly for the whole of December and into January, switch on: never past 100 MB a month", async () => {
    const o = await rewritten(DEC, JAN + 5 * DAY, HOUR, ON);
    expect(o.syncs).toBe(36 * 24);
    bounded(o);
  }, 600_000);

  it("every 5 minutes across the end of December, switch on: never past 100 MB a month", async () => {
    const o = await rewritten(JAN - DAY, JAN + DAY, 5 * 60_000, ON);
    expect(o.syncs).toBe(2 * 24 * 12);
    bounded(o);
  }, 600_000);

  it.runIf(process.env.SHOKO_VOLUME_WHOLE_PERIOD === "1")(
    "every 5 minutes for the whole of December and into January, switch on: never past 100 MB a month",
    async () => {
      const o = await rewritten(DEC, JAN + DAY, 5 * 60_000, ON);
      expect(o.syncs).toBe(32 * 24 * 12);
      bounded(o);
    },
    3_600_000,
  );

  it("hourly, switch off: every rewrite is embedded and counted, past the limit", async () => {
    const o = await rewritten(DEC, DEC + 5 * DAY, HOUR, OFF);
    expect(o.december).toBe(5 * 24 * DOCS * SIZE); // 120 MB in five days
    expect(o.decemberUsed).toBe(o.december);
    expect(o.lib.status).toBe("ready");
    expect(o.latest).toBe(String(o.version).padStart(8, "0"));
  }, 600_000);
});
