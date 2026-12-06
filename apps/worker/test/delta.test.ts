/**
 * D14a: one full sync per day, deltas in between. Real Postgres, a fake connector whose
 * delta diffs snapshots (support.ts), the in-memory index.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FREE_TIER } from "@shoko/billing";
import { ConnectorError } from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import type { IndexableDocument } from "@shoko/search";
import { EmbeddingRateLimitedError } from "@shoko/search";
import type { SyncJob } from "@shoko/jobs";
import { MemoryLibraryIndex } from "../src/memory-index";
import { runSyncSlice, type SyncRequest } from "../src/sync/engine";
import { FULL_SYNC_INTERVAL_MS, requestFullResync } from "../src/sync/kind";
import { runTick } from "../src/tick";
import { engineDeps, FakeSource, makeLibrary, makeOrg, silentLogger } from "./support";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;

beforeAll(async () => {
  const t = await setupTestDatabase();
  db = t.db;
  close = t.close;
  truncateAll = t.truncateAll;
});
afterAll(async () => close());
beforeEach(async () => truncateAll());

const req = (
  lib: { id: string; organizationId: string },
  extra: Partial<SyncRequest> = {},
): SyncRequest => ({
  organizationId: lib.organizationId,
  libraryId: lib.id,
  trigger: "scheduled",
  ...extra,
});

async function manifest(libraryId: string) {
  const rows = await db
    .select()
    .from(schema.documents)
    .where(eq(schema.documents.libraryId, libraryId));
  return new Map(rows.map((r) => [r.sourceId, r]));
}

async function library(id: string) {
  const [row] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, id));
  return row!;
}

async function runOf(id: string) {
  const [row] = await db.select().from(schema.syncRuns).where(eq(schema.syncRuns.id, id));
  return row!;
}

async function kinds(libraryId: string) {
  const rows = await db
    .select({ kind: schema.syncRuns.kind, createdAt: schema.syncRuns.createdAt })
    .from(schema.syncRuns)
    .where(eq(schema.syncRuns.libraryId, libraryId));
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((r) => r.kind);
}

async function syncToEnd(deps: ReturnType<typeof engineDeps>, first: SyncRequest) {
  const outcomes = [await runSyncSlice(deps, first)];
  while (deps.jobs.length) outcomes.push(await runSyncSlice(deps, deps.jobs.shift()!));
  return outcomes;
}

const runId = (o: { outcome: string }) => (o as unknown as { runId: string }).runId;

/** A clock the test moves; starts at the real time so `next_sync_at` checks make sense. */
function clock() {
  let t = Date.now();
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("full then deltas", () => {
  it("runs full, then delta, then delta; an empty delta costs one source call and no writes", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org, { status: "pending" });
    const source = new FakeSource();
    for (const id of ["a", "b", "c", "d", "e"]) source.put(id, `content of ${id}`);
    const c = clock();
    const deps = engineDeps(db, source, { now: c.now });

    const first = await runSyncSlice(deps, req(lib, { trigger: "initial" }));
    expect(first.outcome).toBe("succeeded");
    let l = await library(lib.id);
    expect(l.lastFullSyncAt!.getTime()).toBe(c.now());
    expect(l.deltaState).toMatchObject({ v: 1, cursor: { seq: 0 } });
    const fullAt = l.lastFullSyncAt!.getTime();

    // Delta 1: a changed, b deleted, f new, c moved.
    c.advance(60 * 60_000);
    source.fetched = [];
    source.put("a", "new a", "v2");
    source.docs.delete("b");
    source.put("f", "content of f");
    source.put("c", "content of c", "v1", "moved/c.md");
    const listsBefore = source.listCalls;
    const second = await runSyncSlice(deps, req(lib));
    expect(second.outcome).toBe("succeeded");
    expect(source.listCalls).toBe(listsBefore); // no full listing
    expect(source.fetched.sort()).toEqual(["a", "c", "f"]);
    expect(source.sinces.at(-1)).toEqual({
      cursor: { seq: 0 },
      lastSyncStartedAt: new Date(fullAt),
    });
    expect(await runOf(runId(second))).toMatchObject({
      kind: "delta",
      status: "succeeded",
      documentsAdded: 1,
      documentsUpdated: 2,
      documentsDeleted: 1,
      documentsSeen: 3,
    });
    expect(deps.index.documents(lib.id).map((d) => d.path)).toEqual([
      "a.md",
      "d.md",
      "e.md",
      "f.md",
      "moved/c.md",
    ]);
    l = await library(lib.id);
    expect(l).toMatchObject({ status: "ready", documentCount: 5 });
    expect(l.lastFullSyncAt!.getTime()).toBe(fullAt); // a delta never moves it
    expect((l.deltaState as { since: string }).since).toBe(new Date(c.now()).toISOString());

    // Delta 2: nothing changed. One source call, no fetch, no index write.
    c.advance(5 * 60_000);
    source.fetched = [];
    const changeCalls = source.changeCalls;
    const indexCalls = deps.index.calls.length;
    const t0 = performance.now();
    const third = await runSyncSlice(deps, req(lib));
    const ms = performance.now() - t0;
    expect(third.outcome).toBe("succeeded");
    expect(source.changeCalls - changeCalls).toBe(1);
    expect(source.fetched).toEqual([]);
    expect(deps.index.calls.length).toBe(indexCalls);
    expect(await runOf(runId(third))).toMatchObject({
      kind: "delta",
      documentsSeen: 0,
      documentsAdded: 0,
      bytesIngested: 0,
    });
    expect(ms).toBeLessThan(1000);
    console.info(`empty delta: ${ms.toFixed(1)} ms of worker time against local Postgres`);
    expect(await kinds(lib.id)).toEqual(["full", "delta", "delta"]);

    // The manifest stays exact: same rows as a fresh full sync of the same source.
    const fresh = await makeLibrary(db, org);
    await runSyncSlice(engineDeps(db, source, { now: c.now }), req(fresh, { trigger: "initial" }));
    const strip = (m: Map<string, { path: string; contentHash: string; bytes: number }>) =>
      [...m.values()]
        .map((r) => [r.path, r.contentHash, r.bytes])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    expect(strip(await manifest(lib.id))).toEqual(strip(await manifest(fresh.id)));
    expect((await library(lib.id)).storedBytes).toBe((await library(fresh.id)).storedBytes);
  });

  it("measures a delta with N changed documents", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 100;
    for (let i = 0; i < 1000; i++) source.put(`d${String(i).padStart(4, "0")}`, `doc ${i}`);
    const c = clock();
    const deps = engineDeps(db, source, { now: c.now });
    await runSyncSlice(deps, req(lib, { trigger: "initial" }));
    for (let i = 0; i < 50; i++)
      source.put(`d${String(i * 7).padStart(4, "0")}`, `edit ${i}`, "v2");
    c.advance(60 * 60_000);
    const changeCalls = source.changeCalls;
    const t0 = performance.now();
    const o = await runSyncSlice(deps, req(lib));
    const ms = performance.now() - t0;
    expect(await runOf(runId(o))).toMatchObject({ kind: "delta", documentsUpdated: 50 });
    console.info(
      `delta with 50 changed of 1000: ${ms.toFixed(1)} ms of worker time, ${source.changeCalls - changeCalls} change-list call(s), 50 fetches`,
    );
  });
});

describe("full-sync rules", () => {
  it("forces a full sync after 24 hours, which catches deletions the delta could not see", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.reportsDeletes = false; // like Jira or Confluence
    for (const id of ["a", "b", "c"]) source.put(id, id);
    const c = clock();
    const deps = engineDeps(db, source, { now: c.now });
    await runSyncSlice(deps, req(lib));

    source.docs.delete("b");
    c.advance(60 * 60_000);
    const d = await runSyncSlice(deps, req(lib));
    expect(await runOf(runId(d))).toMatchObject({ kind: "delta", documentsDeleted: 0 });
    expect(deps.index.documents(lib.id).map((x) => x.sourceId)).toEqual(["a", "b", "c"]);

    c.advance(FULL_SYNC_INTERVAL_MS - 60 * 60_000 - 1);
    expect((await runOf(runId(await runSyncSlice(deps, req(lib))))).kind).toBe("delta");
    c.advance(1);
    const full = await runSyncSlice(deps, req(lib));
    expect(await runOf(runId(full))).toMatchObject({ kind: "full", documentsDeleted: 1 });
    expect(deps.index.documents(lib.id).map((x) => x.sourceId)).toEqual(["a", "c"]);
    expect((await library(lib.id)).lastFullSyncAt!.getTime()).toBe(c.now());
  });

  it("goes full when the source settings or the stored token change", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org, { sourceConfig: { teamKeys: ["ENG"] } });
    const source = new FakeSource();
    source.put("a", "a");
    const c = clock();
    const deps = engineDeps(db, source, { now: c.now });
    await runSyncSlice(deps, req(lib));
    c.advance(60_000);
    expect((await runOf(runId(await runSyncSlice(deps, req(lib))))).kind).toBe("delta");

    // Same settings, keys in another order: still a delta.
    await db
      .update(schema.libraries)
      .set({ sourceConfig: { teamKeys: ["ENG"] } })
      .where(eq(schema.libraries.id, lib.id));
    expect((await runOf(runId(await runSyncSlice(deps, req(lib))))).kind).toBe("delta");

    await db
      .update(schema.libraries)
      .set({ sourceConfig: { teamKeys: ["ENG", "OPS"] } })
      .where(eq(schema.libraries.id, lib.id));
    expect((await runOf(runId(await runSyncSlice(deps, req(lib))))).kind).toBe("full");
    expect((await runOf(runId(await runSyncSlice(deps, req(lib))))).kind).toBe("delta");

    // A replaced token (new ciphertext). Decryption is not exercised here: no keys.
    await db
      .update(schema.libraries)
      .set({ credentialCiphertext: Buffer.from("other"), credentialKeyId: "k" })
      .where(eq(schema.libraries.id, lib.id));
    const afterToken = await runSyncSlice(deps, req(lib));
    expect(afterToken).toMatchObject({ outcome: "failed" }); // cannot decrypt without keys
    await db
      .update(schema.libraries)
      .set({ credentialCiphertext: null, credentialKeyId: null })
      .where(eq(schema.libraries.id, lib.id));
    // The token was removed again, so the fingerprint is back to the stored one: delta.
    expect((await runOf(runId(await runSyncSlice(deps, req(lib))))).kind).toBe("delta");
  });

  it("does a full re-sync when asked, keeps Sync now a delta, and goes full for a library never fully synced", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "a");
    const deps = engineDeps(db, source);
    await runSyncSlice(deps, req(lib));
    expect(
      (await runOf(runId(await runSyncSlice(deps, req(lib, { trigger: "manual" }))))).kind,
    ).toBe("delta");
    expect((await runOf(runId(await runSyncSlice(deps, req(lib, { full: true }))))).kind).toBe(
      "full",
    );
    await requestFullResync(db, org, lib.id);
    expect((await library(lib.id)).lastFullSyncAt).toBeNull();
    expect((await runOf(runId(await runSyncSlice(deps, req(lib))))).kind).toBe("full");
    expect((await runOf(runId(await runSyncSlice(deps, req(lib))))).kind).toBe("delta");

    // A library synced by an older worker: full sync time known, no delta state.
    await db
      .update(schema.libraries)
      .set({ deltaState: null })
      .where(eq(schema.libraries.id, lib.id));
    expect((await runOf(runId(await runSyncSlice(deps, req(lib))))).kind).toBe("full");
  });

  it("postpones instead of running a second full sync in a day when no delta is possible", async () => {
    const org = await makeOrg(db);
    await db.insert(schema.subscriptions).values({ organizationId: org, plan: "paid" });
    const lib = await makeLibrary(db, org, { syncFrequency: "hourly" });
    const source = new FakeSource();
    source.put("a", "a");
    const c = clock();
    const deps = engineDeps(db, source, { now: c.now });
    await runSyncSlice(deps, req(lib));
    const fullAt = c.now();

    // The connector cannot answer from the stored state (GitHub: base tree gone).
    c.advance(60 * 60_000);
    source.unavailable = "base tree gone";
    const listCalls = source.listCalls;
    const o = await runSyncSlice(deps, req(lib));
    expect(o).toMatchObject({
      outcome: "postponed",
      until: new Date(fullAt + FULL_SYNC_INTERVAL_MS).toISOString(),
    });
    expect(source.listCalls).toBe(listCalls);
    expect(await runOf(runId(o))).toMatchObject({ status: "cancelled" });
    let l = await library(lib.id);
    expect(l).toMatchObject({ status: "ready", lockedUntil: null });
    expect(l.nextSyncAt!.getTime()).toBe(fullAt + FULL_SYNC_INTERVAL_MS);

    // A connector without deltas at all: one full a day, postponed in between.
    source.deltas = false;
    // Postponed runs do not count as the day's full sync, however many there are.
    for (let i = 0; i < 3; i++) {
      c.advance(60 * 60_000);
      const p = await runSyncSlice(deps, req(lib));
      expect(p).toMatchObject({
        outcome: "postponed",
        until: new Date(fullAt + FULL_SYNC_INTERVAL_MS).toISOString(),
      });
      expect(await runOf(runId(p))).toMatchObject({ kind: "delta", status: "cancelled" });
    }
    c.advance(FULL_SYNC_INTERVAL_MS - 4 * 60 * 60_000);
    const full = await runSyncSlice(deps, req(lib));
    expect(await runOf(runId(full))).toMatchObject({ kind: "full", status: "succeeded" });
    l = await library(lib.id);
    expect(l.lastFullSyncAt!.getTime()).toBe(c.now());
  });
});

describe("delta guarantees", () => {
  it("resumes a delta across slices, indexing and counting each change once", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    for (let i = 0; i < 4; i++) source.put(`d${i}`, `doc ${i}`);
    let t = Date.now();
    const deps = engineDeps(db, source, { now: () => t });
    await runSyncSlice(deps, req(lib));
    for (let i = 0; i < 4; i++) source.put(`d${i}`, `doc ${i} v2`, "v2");
    for (let i = 4; i < 9; i++) source.put(`d${i}`, `doc ${i}`);
    source.docs.delete("d0");
    t += 60_000;
    source.onList = () => (t += 10_000);
    const sliced = engineDeps(db, source, {
      index: deps.index,
      sliceBudgetMs: 15_000,
      now: () => t,
    });

    const callsBefore = deps.index.calls.length;
    const outcomes = await syncToEnd(sliced, req(lib));
    expect(outcomes.length).toBeGreaterThan(2);
    expect(outcomes.at(-1)!.outcome).toBe("succeeded");
    const run = await runOf(runId(outcomes.at(-1)!));
    expect(run).toMatchObject({
      kind: "delta",
      slices: outcomes.length,
      documentsAdded: 5,
      documentsUpdated: 3,
      documentsDeleted: 1,
      documentsSeen: 8,
    });
    const upserted = sliced.index.calls
      .slice(callsBefore)
      .filter((x) => x.op === "upsert")
      .flatMap((x) => x.ids);
    expect(upserted.sort()).toEqual(["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8"]);
    // Every slice of the run asked for the same `since`.
    const sinces = source.sinces.slice(-outcomes.length);
    expect(new Set(sinces.map((s) => s.lastSyncStartedAt.getTime())).size).toBe(1);
  });

  it("after a failed delta, starts the next one from the last successful sync", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "a");
    const c = clock();
    const deps = engineDeps(db, source, { now: c.now });
    await runSyncSlice(deps, req(lib));
    const goodStart = c.now();

    c.advance(60_000);
    source.put("a", "a2", "v2");
    source.listError = new ConnectorError("unavailable", "Linear returned an error.");
    expect((await runSyncSlice(deps, req(lib))).outcome).toBe("failed");
    expect((await library(lib.id)).deltaState).toMatchObject({
      since: new Date(goodStart).toISOString(),
    });

    c.advance(60_000);
    source.listError = null;
    const o = await runSyncSlice(deps, req(lib));
    expect(await runOf(runId(o))).toMatchObject({ kind: "delta", documentsUpdated: 1 });
    expect(source.sinces.at(-1)!.lastSyncStartedAt.getTime()).toBe(goodStart);
    expect(deps.index.documents(lib.id)[0]!.content).toBe("a2");
  });

  it("drops duplicate deliveries of a delta's slices", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "a");
    let t = Date.now();
    const deps = engineDeps(db, source, { now: () => t });
    await runSyncSlice(deps, req(lib));
    for (let i = 0; i < 5; i++) source.put(`n${i}`, `new ${i}`);
    t += 60_000;
    source.onList = () => (t += 10_000);
    const sliced = engineDeps(db, source, {
      index: deps.index,
      sliceBudgetMs: 15_000,
      now: () => t,
    });

    const first = await runSyncSlice(sliced, req(lib));
    expect(first.outcome).toBe("continued");
    const next = sliced.jobs.shift()!;
    expect(await runSyncSlice(sliced, { ...next, slice: 1 })).toMatchObject({
      outcome: "duplicate",
    });
    while (sliced.jobs.length || next) {
      const job = sliced.jobs.shift() ?? next;
      const o = await runSyncSlice(sliced, job);
      if (o.outcome === "succeeded") break;
    }
    expect(await runSyncSlice(sliced, next)).toMatchObject({ outcome: "duplicate" });
    expect(await runOf(runId(first))).toMatchObject({
      kind: "delta",
      status: "succeeded",
      documentsAdded: 5,
    });
    expect(sliced.index.documents(lib.id)).toHaveLength(6);
  });

  it("applies a reported deletion, freeing room under the cap, and stops at the cap like a full sync", async () => {
    const org = await makeOrg(db);
    await makeLibrary(db, org, { storedBytes: FREE_TIER.maxStoredBytes - 30 });
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 10;
    source.put("a", "a".repeat(10));
    source.put("b", "b".repeat(10));
    const deps = engineDeps(db, source);
    await runSyncSlice(deps, req(lib));
    expect(await library(lib.id)).toMatchObject({ status: "ready", storedBytes: 20 });

    // 10 bytes of room. a is deleted (10 more), c (15) fits, d (8) does not.
    source.docs.delete("a");
    source.put("c", "c".repeat(15));
    source.put("d", "d".repeat(8));
    const o = await runSyncSlice(deps, req(lib));
    expect(await runOf(runId(o))).toMatchObject({
      kind: "delta",
      documentsDeleted: 1,
      documentsAdded: 1,
      documentsSkipped: 1,
    });
    expect(deps.index.documents(lib.id).map((x) => x.sourceId)).toEqual(["b", "c"]);
    let l = await library(lib.id);
    expect(l).toMatchObject({ status: "limit_reached", storedBytes: 25 });
    expect(l.lastError).toMatch(/1 new or grown document\b/);

    // Scheduled deltas do not offer d again (it did not change)...
    const again = await runSyncSlice(deps, req(lib));
    expect(await runOf(runId(again))).toMatchObject({ kind: "delta", documentsSkipped: 0 });
    // ...Sync now on a library at its limit is a full sync, which does, once there is room.
    await db
      .update(schema.libraries)
      .set({ status: "limit_reached", storedBytes: 0 })
      .where(eq(schema.libraries.organizationId, org));
    const manual = await runSyncSlice(deps, req(lib, { trigger: "manual" }));
    expect(await runOf(runId(manual))).toMatchObject({ kind: "full", documentsAdded: 1 });
    l = await library(lib.id);
    expect(l).toMatchObject({ status: "ready", lastError: null });
  });

  it("removes a document the delta reports changed but that can no longer be indexed", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "ok");
    source.put("b", "fine");
    const deps = engineDeps(db, source, { maxFileBytes: 100 });
    await runSyncSlice(deps, req(lib));
    source.put("a", "x".repeat(200), "v2"); // now over the per-file cap
    source.put("b", "   ", "v2"); // now blank
    const o = await runSyncSlice(deps, req(lib));
    expect(await runOf(runId(o))).toMatchObject({
      kind: "delta",
      documentsSkipped: 2,
      documentsDeleted: 2,
    });
    expect((await manifest(lib.id)).size).toBe(0);
    expect(deps.index.documents(lib.id)).toEqual([]);
  });

  it("hands off on the embedding rate limit and never marks ready with a document left out", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 10;
    source.put("a", "a");
    const index = new MemoryLibraryIndex();
    const c = clock();
    const deps = engineDeps(db, source, { index, batchDocs: 1, now: c.now });
    await runSyncSlice(deps, req(lib));
    const before = (await library(lib.id)).deltaState;

    source.put("b", "b");
    source.put("huge", "HUGE");
    c.advance(60_000);
    const original = index.upsertDocuments.bind(index);
    let limited = true;
    index.upsertDocuments = async (l: string, docs: IndexableDocument[]) => {
      if (limited && docs.some((d) => d.content === "HUGE")) {
        throw new EmbeddingRateLimitedError("rate limited", 30_000);
      }
      return original(l, docs);
    };
    const o = await runSyncSlice(deps, req(lib));
    expect(o).toMatchObject({ outcome: "failed" });
    expect(await runOf(runId(o))).toMatchObject({ kind: "delta", status: "failed" });
    expect((await library(lib.id)).status).toBe("error");
    expect((await library(lib.id)).deltaState).toEqual(before); // not advanced

    limited = false;
    c.advance(60_000);
    const retry = await runSyncSlice(deps, req(lib));
    expect(await runOf(runId(retry))).toMatchObject({ kind: "delta", status: "succeeded" });
    expect(index.documents(lib.id).map((d) => d.sourceId)).toEqual(["a", "b", "huge"]);
    expect((await library(lib.id)).status).toBe("ready");
  });
});

describe("scheduling", () => {
  it("never enqueues a library whose run is queued or running, so a slow queue cannot stack syncs", async () => {
    const org = await makeOrg(db);
    await db.insert(schema.subscriptions).values({ organizationId: org, plan: "paid" });
    const lib = await makeLibrary(db, org, {
      syncFrequency: "live",
      status: "ready",
      nextSyncAt: new Date(Date.now() - 1000),
    });
    const jobs: SyncJob[] = [];
    let t = Date.now();
    const tick = () =>
      runTick({
        db,
        logger: silentLogger,
        enqueue: async (j) => void jobs.push(j),
        sliceBudgetMs: 900_000,
        now: () => t,
      });
    expect((await tick()).enqueued).toBe(1);
    const [run] = await db
      .select()
      .from(schema.syncRuns)
      .where(eq(schema.syncRuns.libraryId, lib.id));
    expect(run).toMatchObject({ status: "queued", trigger: "scheduled" });
    expect(jobs[0]).toMatchObject({ syncRunId: run!.id, slice: 1 });

    // The job sits in the queue past the next due time: later ticks add nothing.
    for (let i = 0; i < 3; i++) {
      t += 5 * 60_000;
      await db
        .update(schema.libraries)
        .set({ nextSyncAt: new Date(t - 1000) })
        .where(eq(schema.libraries.id, lib.id));
      expect((await tick()).enqueued).toBe(0);
    }
    expect(jobs).toHaveLength(1);

    // The job finally runs the queued run; a second delivery of it is dropped.
    const source = new FakeSource();
    source.put("a", "a");
    const deps = engineDeps(db, source);
    expect((await runSyncSlice(deps, jobs[0]!)).outcome).toBe("succeeded");
    expect(await runSyncSlice(deps, jobs[0]!)).toMatchObject({ outcome: "duplicate" });
    expect(await db.select().from(schema.syncRuns)).toHaveLength(1);
  });

  it("syncs free libraries every 5 minutes, changes only, with one full sync a day (#377)", async () => {
    const org = await makeOrg(db);
    // Stored daily, as every library added on the free plan before #377 is.
    const lib = await makeLibrary(db, org, { syncFrequency: "daily" });
    const source = new FakeSource();
    source.put("a", "a");
    const c = clock();
    const deps = engineDeps(db, source, { now: c.now });
    expect((await runOf(runId(await runSyncSlice(deps, req(lib))))).kind).toBe("full");
    const fullAt = c.now();
    let l = await library(lib.id);
    expect(l.nextSyncAt!.getTime() - c.now()).toBe(5 * 60_000);

    // Every run until the day is over is a delta, due again 5 minutes after it.
    for (let i = 0; i < 3; i++) {
      c.advance(l.nextSyncAt!.getTime() - c.now());
      source.put("a", `a${i}`, `v${i}`);
      const run = await runOf(runId(await runSyncSlice(deps, req(lib))));
      expect(run).toMatchObject({ kind: "delta", status: "succeeded", documentsUpdated: 1 });
      l = await library(lib.id);
      expect(l.nextSyncAt!.getTime() - c.now()).toBe(5 * 60_000);
    }
    c.advance(fullAt + FULL_SYNC_INTERVAL_MS - c.now());
    expect((await runOf(runId(await runSyncSlice(deps, req(lib))))).kind).toBe("full");
  });
});
