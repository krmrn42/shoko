import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FREE_TIER } from "@shoko/billing";
import { ConnectorError, encryptCredential } from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { runSyncSlice, type SyncDeps, type SyncRequest } from "../src/sync/engine";
import { engineDeps, FakeSource, makeLibrary, makeOrg } from "./support";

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
  trigger: "manual",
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

async function runs(libraryId: string) {
  return db.select().from(schema.syncRuns).where(eq(schema.syncRuns.libraryId, libraryId));
}

/** Run slices until the chain stops, delivering each enqueued continuation. */
async function syncToEnd(deps: ReturnType<typeof engineDeps>, first: SyncRequest) {
  const outcomes = [await runSyncSlice(deps, first)];
  while (deps.jobs.length) {
    const job = deps.jobs.shift()!;
    outcomes.push(await runSyncSlice(deps, job));
  }
  return outcomes;
}

describe("sync engine", () => {
  it("does an initial sync: indexes every document, writes the manifest, totals and usage", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org, { status: "pending" });
    const source = new FakeSource();
    for (const id of ["a", "b", "c", "d", "e"]) source.put(id, `content of ${id}`);
    const deps = engineDeps(db, source);

    const outcome = await runSyncSlice(deps, req(lib, { trigger: "initial" }));
    expect(outcome.outcome).toBe("succeeded");
    expect(deps.index.documents(lib.id).map((d) => d.path)).toEqual([
      "a.md",
      "b.md",
      "c.md",
      "d.md",
      "e.md",
    ]);

    const m = await manifest(lib.id);
    expect(m.size).toBe(5);
    expect(m.get("a")).toMatchObject({ sourceVersion: "v1", bytes: 12, path: "a.md" });
    const l = await library(lib.id);
    expect(l).toMatchObject({
      status: "ready",
      storedBytes: 60,
      documentCount: 5,
      lastError: null,
      lockedUntil: null,
    });
    expect(l.lastSyncedAt).not.toBeNull();
    // A free library syncs again in 5 minutes (#377).
    expect(l.nextSyncAt!.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
    expect(l.nextSyncAt!.getTime()).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
    const [run] = await runs(lib.id);
    expect(run).toMatchObject({
      status: "succeeded",
      documentsAdded: 5,
      documentsSeen: 5,
      bytesIngested: 60,
      trigger: "initial",
    });
    const [usage] = await db
      .select()
      .from(schema.usageDays)
      .where(eq(schema.usageDays.organizationId, org));
    expect(usage!.ingestedBytes).toBe(60);
  });

  it("syncs incrementally: changed and new documents fetched, unchanged skipped, deleted removed", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    for (const id of ["a", "b", "c"]) source.put(id, `content of ${id}`);
    const deps = engineDeps(db, source);
    await runSyncSlice(deps, req(lib));

    source.fetched = [];
    source.put("a", "new content of a", "v2");
    source.docs.delete("b");
    source.put("d", "content of d");
    // Same version but moved: re-indexed because the path changed.
    source.put("c", "content of c", "v1", "moved/c.md");
    const upsertsBefore = deps.index.calls.filter((c) => c.op === "upsert").length;

    expect((await runSyncSlice(deps, req(lib))).outcome).toBe("succeeded");
    expect(source.fetched.sort()).toEqual(["a", "c", "d"]);
    expect(deps.index.documents(lib.id).map((d) => [d.path, d.content])).toEqual([
      ["a.md", "new content of a"],
      ["d.md", "content of d"],
      ["moved/c.md", "content of c"],
    ]);
    expect(deps.index.calls.filter((c) => c.op === "upsert").length).toBeGreaterThan(upsertsBefore);
    expect([...(await manifest(lib.id)).keys()].sort()).toEqual(["a", "c", "d"]);
    const latest = (await runs(lib.id)).find((r) => r.documentsDeleted > 0)!;
    expect(latest).toMatchObject({ documentsAdded: 1, documentsUpdated: 2, documentsDeleted: 1 });

    // Nothing changed: nothing fetched, nothing written to the index.
    source.fetched = [];
    const callsBefore = deps.index.calls.length;
    expect((await runSyncSlice(deps, req(lib))).outcome).toBe("succeeded");
    expect(source.fetched).toEqual([]);
    expect(deps.index.calls.length).toBe(callsBefore);
  });

  it("keeps the manifest version when only the version changed, not the content", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "same");
    const deps = engineDeps(db, source);
    await runSyncSlice(deps, req(lib));
    source.put("a", "same", "v2");
    const upserts = deps.index.calls.length;
    await runSyncSlice(deps, req(lib));
    expect(deps.index.calls.length).toBe(upserts);
    expect((await manifest(lib.id)).get("a")!.sourceVersion).toBe("v2");
  });

  it("skips documents over the per-file cap and empty ones, and drops one that grew past it", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("small", "ok");
    source.put("big", "x".repeat(200));
    source.put("blank", "   ");
    const deps = engineDeps(db, source, { maxFileBytes: 100 });
    await runSyncSlice(deps, req(lib));
    expect([...(await manifest(lib.id)).keys()]).toEqual(["small"]);
    expect((await runs(lib.id))[0]!.documentsSkipped).toBe(2);
    expect(source.fetched).not.toContain("big");

    source.put("small", "y".repeat(150), "v2");
    await runSyncSlice(deps, req(lib));
    expect((await manifest(lib.id)).size).toBe(0);
    expect(deps.index.documents(lib.id)).toEqual([]);
  });

  it("hands off to the next slice when the budget is used, then resumes where it stopped", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    for (let i = 0; i < 7; i++) source.put(`d${i}`, `doc ${i}`);
    let clock = 1_000_000_000_000;
    source.onList = () => (clock += 10_000);
    const deps = engineDeps(db, source, { sliceBudgetMs: 15_000, now: () => clock });

    const outcomes = await syncToEnd(deps, req(lib));
    // 4 pages of 2; each slice gets through about two list calls before its budget runs out.
    expect(outcomes.map((o) => o.outcome)).toEqual([
      "continued",
      "continued",
      "continued",
      "succeeded",
    ]);
    expect(outcomes.slice(0, 3).map((o) => (o as { nextSlice: number }).nextSlice)).toEqual([
      2, 3, 4,
    ]);
    // Each document reached the index exactly once despite pages being re-listed on resume.
    const upserted = deps.index.calls.filter((c) => c.op === "upsert").flatMap((c) => c.ids);
    expect(upserted.sort()).toEqual(["d0", "d1", "d2", "d3", "d4", "d5", "d6"]);
    const [run] = await runs(lib.id);
    expect(run).toMatchObject({
      status: "succeeded",
      slices: 4,
      documentsAdded: 7,
      documentsSeen: 7,
    });
    expect((await library(lib.id)).lockedUntil).toBeNull();
  });

  /** Deps whose clock moves 10 s per list and fetch, so slices run out of budget mid-page. */
  function slicedDeps(source: FakeSource, overrides: Partial<SyncDeps> = {}) {
    let clock = 1_000_000_000_000;
    source.onList = () => (clock += 10_000);
    return engineDeps(db, source, {
      sliceBudgetMs: 25_000,
      now: () => clock,
      batchDocs: 1,
      fetchConcurrency: 1,
      connectorFor: () => {
        const c = source.connector();
        return {
          ...c,
          fetch: async (ctx, ref) => {
            clock += 10_000;
            return c.fetch(ctx, ref);
          },
        };
      },
      ...overrides,
    });
  }

  it("counts each document once per run however many slices re-list its page", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 4;
    // Skipped at listing (too big) and after fetching (blank), on the first page.
    source.put("a-big", "x".repeat(200));
    source.put("a-blank", "   ");
    for (let i = 0; i < 9; i++) source.put(`d${i}`, `doc ${i}`);
    const deps = slicedDeps(source, { maxFileBytes: 100 });

    const outcomes = await syncToEnd(deps, req(lib));
    expect(outcomes.length).toBeGreaterThan(3);
    expect(outcomes.at(-1)!.outcome).toBe("succeeded");
    const [run] = await runs(lib.id);
    expect(run).toMatchObject({
      status: "succeeded",
      slices: outcomes.length,
      documentsSeen: 11,
      documentsAdded: 9,
      documentsSkipped: 2,
    });

    // A second run, also in slices: nothing changed, so it only sees and skips.
    const again = await syncToEnd(deps, req(lib, { full: true }));
    expect(again.length).toBeGreaterThan(1);
    const second = (await runs(lib.id)).find((r) => r.id !== run!.id)!;
    expect(second).toMatchObject({
      status: "succeeded",
      documentsSeen: 11,
      documentsAdded: 0,
      documentsUpdated: 0,
      documentsSkipped: 2,
    });
  });

  it("counts documents left out by the storage cap once per run across slices", async () => {
    const org = await makeOrg(db);
    await makeLibrary(db, org, { storedBytes: FREE_TIER.maxStoredBytes - 20 });
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 4;
    // 5 bytes each: the first four fit, the other six do not.
    for (let i = 0; i < 10; i++) source.put(`d${i}`, `doc ${i}`);
    const deps = slicedDeps(source);

    const outcomes = await syncToEnd(deps, req(lib));
    expect(outcomes.length).toBeGreaterThan(3);
    const [run] = await runs(lib.id);
    expect(run).toMatchObject({
      status: "succeeded",
      documentsSeen: 10,
      documentsAdded: 4,
      documentsSkipped: 6,
    });
    const l = await library(lib.id);
    expect(l.status).toBe("limit_reached");
    expect(l.lastError).toMatch(/did not add 6 new or grown documents/);
  });

  it("is safe under duplicate deliveries and refuses to run two slices at once", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    for (let i = 0; i < 5; i++) source.put(`d${i}`, `doc ${i}`);
    let clock = 1_000_000_000_000;
    source.onList = () => (clock += 10_000);
    const deps = engineDeps(db, source, { sliceBudgetMs: 15_000, now: () => clock });

    const first = await runSyncSlice(deps, req(lib));
    expect(first.outcome).toBe("continued");
    const next = deps.jobs.shift()!;
    expect(next).toMatchObject({
      syncRunId: first.outcome === "continued" ? first.runId : "",
      slice: 2,
    });

    // Slice 1 delivered again after it completed: dropped.
    expect(await runSyncSlice(deps, { ...next, slice: 1 })).toMatchObject({ outcome: "duplicate" });

    // Another slice holds the lease: a continuation is told "locked" (Cloud Tasks retries).
    await db
      .update(schema.libraries)
      .set({ lockedUntil: new Date(clock + 60_000) })
      .where(eq(schema.libraries.id, lib.id));
    expect(await runSyncSlice(deps, next)).toEqual({ outcome: "locked" });
    expect(await runSyncSlice(deps, req(lib))).toEqual({ outcome: "locked" });
    await db
      .update(schema.libraries)
      .set({ lockedUntil: null })
      .where(eq(schema.libraries.id, lib.id));

    // A fresh request while the run is between slices joins that run instead of starting another.
    const joined = await runSyncSlice(deps, req(lib, { trigger: "scheduled" }));
    expect(joined.outcome).toBe("continued");
    expect((await runs(lib.id)).length).toBe(1);

    // The original continuation for slice 2 arrives late: slice 2 already ran.
    expect(await runSyncSlice(deps, next)).toMatchObject({ outcome: "duplicate" });
    while (deps.jobs.length) await runSyncSlice(deps, deps.jobs.shift()!);
    const [run] = await runs(lib.id);
    expect(run!.status).toBe("succeeded");
    expect(deps.index.documents(lib.id)).toHaveLength(5);
    // And a delivery for the finished run is dropped.
    expect(await runSyncSlice(deps, { ...next, slice: 9 })).toMatchObject({ outcome: "duplicate" });
  });

  it("at the free plan's storage cap, still applies deletions and shrinking updates and skips only what does not fit", async () => {
    const org = await makeOrg(db);
    const other = await makeLibrary(db, org, { storedBytes: FREE_TIER.maxStoredBytes - 25 });
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "a".repeat(10));
    source.put("b", "b".repeat(10));
    source.put("e", "e".repeat(4));
    const deps = engineDeps(db, source);
    expect((await runSyncSlice(deps, req(lib))).outcome).toBe("succeeded");
    expect(await library(lib.id)).toMatchObject({ status: "ready", storedBytes: 24 });

    // 1 byte of room left. a is deleted at the source, b shrinks, e grows, c is new.
    source.docs.delete("a");
    source.put("b", "B".repeat(5), "v2");
    source.put("c", "c".repeat(12));
    source.put("e", "E".repeat(12), "v2");
    const outcome = await runSyncSlice(deps, req(lib, { full: true }));
    expect(outcome.outcome).toBe("succeeded");

    // The deletion and the shrinking update are applied; e keeps its indexed version.
    expect(deps.index.documents(lib.id).map((d) => [d.sourceId, d.content])).toEqual([
      ["b", "BBBBB"],
      ["e", "eeee"],
    ]);
    const m = await manifest(lib.id);
    expect([...m.keys()].sort()).toEqual(["b", "e"]);
    // e keeps its old version and c has no row, so the next sync fetches both again.
    expect(m.get("e")).toMatchObject({ sourceVersion: "v1", bytes: 4 });
    expect(m.get("b")).toMatchObject({ sourceVersion: "v2", bytes: 5 });

    const run = (await runs(lib.id)).find((r) => r.id === (outcome as { runId: string }).runId)!;
    expect(run).toMatchObject({
      status: "succeeded",
      documentsDeleted: 1,
      documentsUpdated: 1,
      documentsAdded: 0,
      documentsSkipped: 2,
    });
    const l = await library(lib.id);
    expect(l).toMatchObject({ status: "limit_reached", storedBytes: 9, lockedUntil: null });
    expect(l.lastError).toMatch(/free plan's 100 MB/);
    expect(l.lastError).toMatch(/2 new or grown documents/);
    expect(l.lastError).toMatch(/To make room, delete a library/);
    // #350: no upgrade is offered while paid plans are not on sale.
    expect(l.lastError).not.toMatch(/upgrade/i);
    expect(l.lastSyncedAt).not.toBeNull();
    expect(l.nextSyncAt!.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
    expect(l.nextSyncAt!.getTime()).toBeLessThanOrEqual(Date.now() + 5 * 60_000);

    // Room again: the next sync adds what was left out and the library is ready.
    await db
      .update(schema.libraries)
      .set({ storedBytes: 0 })
      .where(eq(schema.libraries.id, other.id));
    expect((await runSyncSlice(deps, req(lib))).outcome).toBe("succeeded");
    expect(deps.index.documents(lib.id).map((d) => [d.sourceId, d.content])).toEqual([
      ["b", "BBBBB"],
      ["c", "c".repeat(12)],
      ["e", "E".repeat(12)],
    ]);
    expect(await library(lib.id)).toMatchObject({ status: "ready", lastError: null });
  });

  it("keeps a library already over the cap in step with deletions and same-size changes", async () => {
    const org = await makeOrg(db);
    await makeLibrary(db, org, { storedBytes: FREE_TIER.maxStoredBytes + 1000 });
    const lib = await makeLibrary(db, org);
    await db.insert(schema.documents).values(
      ["x", "y"].map((id) => ({
        organizationId: org,
        libraryId: lib.id,
        sourceId: id,
        path: `${id}.md`,
        title: id,
        contentHash: "old",
        sourceVersion: "v0",
        bytes: 3,
      })),
    );
    const source = new FakeSource();
    source.put("x", "XXX");
    source.put("n", "new");
    const deps = engineDeps(db, source);
    expect((await runSyncSlice(deps, req(lib))).outcome).toBe("succeeded");
    expect(deps.index.documents(lib.id).map((d) => [d.sourceId, d.content])).toEqual([
      ["x", "XXX"],
    ]);
    expect([...(await manifest(lib.id)).keys()]).toEqual(["x"]);
    const l = await library(lib.id);
    expect(l.status).toBe("limit_reached");
    expect(l.lastError).toMatch(/1 new or grown document\b/);
  });

  it("honours a paid organization's spend ceiling the same way, and lets paid plans past 100 MB", async () => {
    const org = await makeOrg(db);
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: org, plan: "paid", spendCeilingCents: 0 });
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "content");
    const capped = await runSyncSlice(engineDeps(db, source), req(lib));
    expect(capped.outcome).toBe("succeeded");
    const l = await library(lib.id);
    expect(l.status).toBe("limit_reached");
    expect(l.lastError).toMatch(/spending limit of \$0\.00/);
    expect(l.lastError).toMatch(/1 new or grown document\b/);

    await db
      .update(schema.subscriptions)
      .set({ spendCeilingCents: null })
      .where(eq(schema.subscriptions.organizationId, org));
    await makeLibrary(db, org, { storedBytes: FREE_TIER.maxStoredBytes * 2 });
    expect((await runSyncSlice(engineDeps(db, source), req(lib))).outcome).toBe("succeeded");
    expect(await library(lib.id)).toMatchObject({ status: "ready", lastError: null });
  });

  it("refuses a free organization's fourth library", async () => {
    const org = await makeOrg(db);
    for (let i = 0; i < 3; i++)
      await makeLibrary(db, org, { createdAt: new Date(Date.now() - (10 - i) * 1000) });
    const fourth = await makeLibrary(db, org);
    const outcome = await runSyncSlice(engineDeps(db, new FakeSource()), req(fourth));
    expect(outcome).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(/3 libraries/),
    });
  });

  it("fails with the connector's message on a bad credential, and retries soon on a transient error", async () => {
    const org = await makeOrg(db);
    // Paid and daily: a failure waits for the next interval, a transient one 15 minutes.
    await db.insert(schema.subscriptions).values({ organizationId: org, plan: "paid" });
    const lib = await makeLibrary(db, org, { syncFrequency: "daily" });
    const source = new FakeSource();
    source.listError = new ConnectorError("auth", "Linear did not accept the API key.");
    const outcome = await runSyncSlice(engineDeps(db, source), req(lib));
    expect(outcome).toMatchObject({
      outcome: "failed",
      error: "Linear did not accept the API key.",
    });
    let l = await library(lib.id);
    expect(l).toMatchObject({
      status: "error",
      lastError: "Linear did not accept the API key.",
      lockedUntil: null,
    });
    expect(l.nextSyncAt!.getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);

    source.listError = new ConnectorError("unavailable", "Linear returned an error.");
    await runSyncSlice(engineDeps(db, source), req(lib));
    l = await library(lib.id);
    const inMinutes = (l.nextSyncAt!.getTime() - Date.now()) / 60_000;
    expect(inMinutes).toBeGreaterThan(14);
    expect(inMinutes).toBeLessThan(16);
  });

  // #377 review L2 and L3. Property: after a transient failure the next sync is no sooner than
  // max(15 minutes, the source's retry time) and no later than a day, whatever the plan or
  // the interval.
  it.each([
    { plan: "free", frequency: "live", paid: false },
    { plan: "paid, every 5 minutes", frequency: "live", paid: true },
    { plan: "paid, hourly", frequency: "hourly", paid: true },
    { plan: "paid, daily", frequency: "daily", paid: true },
  ] as const)("waits for the source after a transient failure: $plan", async (c) => {
    const MIN = 60_000;
    const org = await makeOrg(db);
    if (c.paid) await db.insert(schema.subscriptions).values({ organizationId: org, plan: "paid" });
    const lib = await makeLibrary(db, org, { syncFrequency: c.frequency, status: "ready" });
    const source = new FakeSource();
    source.put("a", "a");
    const t = Date.now();
    const deps = engineDeps(db, source, { now: () => t });
    const after = async (error: ConnectorError) => {
      source.listError = error;
      await runSyncSlice(deps, req(lib));
      return ((await library(lib.id)).nextSyncAt!.getTime() - t) / MIN;
    };

    // No retry time from the source: 15 minutes.
    expect(await after(new ConnectorError("unavailable", "GitHub is down."))).toBe(15);
    // Rate limited for an hour: an hour, even past a 5-minute or hourly interval.
    const hour = new ConnectorError("rate_limited", "Rate limited.", {
      retryAt: new Date(t + 60 * MIN),
    });
    expect(await after(hour)).toBe(60);
    // Asked to wait 2 minutes: still 15.
    const soon = new ConnectorError("rate_limited", "Rate limited.", {
      retryAt: new Date(t + 2 * MIN),
    });
    expect(await after(soon)).toBe(15);
    // Asked to wait a century (#377 review L3): a day at most, so it stays scheduled.
    const far = new ConnectorError("rate_limited", "Rate limited.", {
      retryAt: new Date(t + 100 * 365 * 24 * 60 * MIN),
    });
    expect(await after(far)).toBe(24 * 60);
  });

  it("fails clearly when the stored token cannot be decrypted, and decrypts a good one", async () => {
    const org = await makeOrg(db);
    const key = { key: randomBytes(32), keyId: "k1" };
    const lib = await makeLibrary(db, org);
    const { ciphertext, keyId } = encryptCredential("lin_api_secret", lib.id, key);
    await db
      .update(schema.libraries)
      .set({ credentialCiphertext: ciphertext, credentialKeyId: keyId })
      .where(eq(schema.libraries.id, lib.id));
    const source = new FakeSource();
    source.put("a", "x");
    let seen: string | null = null;
    const deps = engineDeps(db, source, {
      encryptionKeys: [{ key: randomBytes(32), keyId: "k1" }],
    });
    expect(await runSyncSlice(deps, req(lib))).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(/could not read the saved token/),
    });

    const ok = engineDeps(db, source, {
      encryptionKeys: [key],
      connectorFor: () => {
        const c = source.connector();
        return {
          ...c,
          list: (ctx, cursor) => {
            seen = ctx.credential;
            return c.list(ctx, cursor);
          },
        };
      },
    });
    expect((await runSyncSlice(ok, req(lib))).outcome).toBe("succeeded");
    expect(seen).toBe("lin_api_secret");
  });

  it("keeps the run alive after an unexpected error so a retry resumes it", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "x");
    const deps = engineDeps(db, source);
    deps.index.failUpserts = 1;
    await expect(runSyncSlice(deps, req(lib))).rejects.toThrow(/index unavailable/);
    const [run] = await runs(lib.id);
    expect(run).toMatchObject({ status: "running", slices: 0 });
    expect((await library(lib.id)).lockedUntil).toBeNull();
    // Cloud Tasks retries the same delivery.
    expect((await runSyncSlice(deps, req(lib, { syncRunId: run!.id, slice: 1 }))).outcome).toBe(
      "succeeded",
    );
  });

  it("keeps the index when the source suddenly lists nothing", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "x");
    const deps = engineDeps(db, source);
    await runSyncSlice(deps, req(lib));
    source.docs.clear();
    expect(await runSyncSlice(deps, req(lib, { full: true }))).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(/returned no documents/),
    });
    expect(deps.index.documents(lib.id)).toHaveLength(1);
  });

  it("stops when the library is being deleted", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "x");
    source.put("b", "y");
    source.put("c", "z");
    source.onList = () =>
      db
        .update(schema.libraries)
        .set({ status: "deleting", deletionRequestedAt: new Date() })
        .where(eq(schema.libraries.id, lib.id));
    const deps = engineDeps(db, source);
    // Marked for deletion while the first page is listed: stops at the next heartbeat.
    const outcome = await runSyncSlice(deps, req(lib));
    expect(outcome.outcome).toBe("gone");
    expect(await runSyncSlice(deps, req(lib))).toEqual({ outcome: "gone" });
  });
});
