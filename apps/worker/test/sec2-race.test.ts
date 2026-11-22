/**
 * Second security review: deleting a library while a sync slice runs (N2), and slices that
 * outlive their lease (I-5). Started from the reviewer's proof of concept, which showed the
 * slice's final status write overwriting `deleting`, the worker then refusing the deletion
 * (`not_marked`), the tick never retrying it, and the library readable again with its
 * documents still indexed. These tests assert the fixed behaviour.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readableLibraryIds } from "@shoko/access";
import { ConnectorError } from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { deleteLibrary } from "../src/delete-library";
import { MemoryLibraryIndex } from "../src/memory-index";
import { freeEmbedBudget } from "../src/free-budget";
import { FREE_BUDGET_PAUSED, FREE_PERSON_PAUSED, runSyncSlice } from "../src/sync/engine";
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
beforeEach(() => truncateAll());
afterAll(() => close());

const lib = async (id: string) =>
  (await db.select().from(schema.libraries).where(eq(schema.libraries.id, id)))[0];

/** What apps/web/lib/dashboard/libraries.ts deleteLibrary writes (no lease check). */
async function requestDeletion(id: string) {
  await db
    .update(schema.libraries)
    .set({ status: "deleting", deletionRequestedAt: new Date() })
    .where(eq(schema.libraries.id, id));
}

async function syncedLibrary() {
  const org = await makeOrg(db);
  const l = await makeLibrary(db, org);
  const source = new FakeSource();
  source.put("a", "TOP SECRET alpha\n");
  source.put("b", "TOP SECRET beta\n");
  const deps = engineDeps(db, source);
  let o = await runSyncSlice(deps, { organizationId: org, libraryId: l.id, trigger: "initial" });
  while (deps.jobs.length) o = await runSyncSlice(deps, deps.jobs.shift()!);
  expect(o.outcome).toBe("succeeded");
  expect(deps.index.documents(l.id).length).toBe(2);
  return { org, l, source, index: deps.index };
}

describe("library deletion during a sync slice (N2)", () => {
  for (const variant of ["connector error", "free budget pause", "an index write"] as const) {
    it(`a slice ending by ${variant} keeps the deletion, which then completes`, async () => {
      const { org, l, source, index } = await syncedLibrary();

      // Next sync: while it runs, an admin deletes the library in the dashboard.
      source.put("c", "new doc\n", "v2");
      source.put("a", "TOP SECRET alpha changed\n", "v2");
      let deps;
      if (variant === "connector error") {
        source.onList = async () => {
          await requestDeletion(l.id);
          source.listError = new ConnectorError("unavailable", "GitHub is down");
        };
        deps = engineDeps(db, source, { index });
      } else if (variant === "free budget pause") {
        deps = engineDeps(db, source, {
          index,
          reserveFreeEmbedBytes: async () => {
            await requestDeletion(l.id);
            return { allowed: false, resumeAt: new Date(Date.now() + 3600_000) };
          },
        });
      } else {
        // Marked right after the slice's last index write: the success write must not undo it.
        const upsert = index.upsertDocuments.bind(index);
        index.upsertDocuments = async (id, docs) => {
          const out = await upsert(id, docs);
          await requestDeletion(l.id);
          return out;
        };
        source.pageSize = 100;
        deps = engineDeps(db, source, { index });
      }
      const upsertsBefore = index.calls.filter((c) => c.op === "upsert").length;
      const out = await runSyncSlice(deps, {
        organizationId: org,
        libraryId: l.id,
        trigger: "manual",
        full: true,
      });
      const after = await lib(l.id);
      expect(after?.status).toBe("deleting");
      expect(after?.deletionRequestedAt).not.toBeNull();
      expect(after?.lockedUntil).toBeNull();
      if (variant === "an index write") {
        // Noticed at the lease renewal that follows the batch.
        expect(out.outcome).toBe("gone");
      } else {
        // Nothing was written to the index after the deletion was requested.
        expect(index.calls.filter((c) => c.op === "upsert").length).toBe(upsertsBefore);
        expect(out.outcome).toBe("failed");
      }

      // The worker's deletion task arrives (Cloud Tasks):
      expect(await deleteLibrary({ db, index }, { organizationId: org, libraryId: l.id })).toBe(
        "deleted",
      );
      expect(index.documents(l.id)).toEqual([]);
      expect(index.libraries.has(l.id)).toBe(false);
      expect(await lib(l.id)).toBeUndefined();
      const f = fixtures(db);
      const u = await f.user();
      await f.member(org, u.id, "owner");
      expect(await readableLibraryIds(db, { type: "user", id: u.id, organizationId: org })).toEqual(
        [],
      );
    });
  }

  it("is invisible to readers and the tick from the moment it is requested", async () => {
    const { org, l } = await syncedLibrary();
    await requestDeletion(l.id);
    // Even if something wrote another status afterwards, the marker decides.
    await db.update(schema.libraries).set({ status: "ready" }).where(eq(schema.libraries.id, l.id));
    const f = fixtures(db);
    const u = await f.user();
    await f.member(org, u.id, "owner");
    expect(await readableLibraryIds(db, { type: "user", id: u.id, organizationId: org })).toEqual(
      [],
    );
    expect(
      await runSyncSlice(engineDeps(db, new FakeSource()), {
        organizationId: org,
        libraryId: l.id,
        trigger: "manual",
      }),
    ).toEqual({ outcome: "gone" });
    const sent: string[] = [];
    const enqueued: string[] = [];
    const tick = await runTick({
      db,
      logger: silentLogger,
      enqueue: async (job) => void enqueued.push(job.libraryId),
      enqueueDeletion: async (job) => void sent.push(job.libraryId),
      sliceBudgetMs: 60_000,
      now: () => Date.now() + 60 * 60_000,
    });
    expect(tick.deletionsRetried).toBe(1);
    expect(sent).toEqual([l.id]);
    expect(enqueued).toEqual([]);
  });

  it("stops before the next index write when deletion is requested mid-page", async () => {
    const org = await makeOrg(db);
    const l = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 100;
    for (let i = 0; i < 10; i++) source.put(`d${i}`, `doc ${i}\n`);
    const index = new MemoryLibraryIndex();
    let fetched = 0;
    const connector = source.connector();
    const fetchOne = connector.fetch.bind(connector);
    const deps = engineDeps(db, source, {
      index,
      batchDocs: 2,
      fetchConcurrency: 1,
      connectorFor: () => ({
        ...connector,
        fetch: async (ctx, ref) => {
          if (++fetched === 4) await requestDeletion(l.id);
          return fetchOne(ctx, ref);
        },
      }),
    });
    const out = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: l.id,
      trigger: "initial",
    });
    expect(out).toEqual({ outcome: "gone" });
    // The first batch (2 documents) was written before the request; nothing after it.
    expect(index.calls.filter((c) => c.op === "upsert").flatMap((c) => c.ids)).toEqual([
      "d0",
      "d1",
    ]);
    const run = (await db.select().from(schema.syncRuns))[0]!;
    expect(run.status).toBe("cancelled");
    expect((await lib(l.id))?.lockedUntil).toBeNull();
  });
});

describe("a slice that outlives its lease (I-5)", () => {
  it("writes nothing once another holder took the lease", async () => {
    const org = await makeOrg(db);
    const l = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 100;
    for (let i = 0; i < 4; i++) source.put(`d${i}`, `doc ${i}\n`);
    const index = new MemoryLibraryIndex();
    // The slice stalls past its lease; meanwhile the deletion (or another slice) takes it.
    source.onList = () =>
      db
        .update(schema.libraries)
        .set({ lockedUntil: new Date(Date.now() + 60_000), lockToken: "someone-else" })
        .where(eq(schema.libraries.id, l.id));
    const deps = engineDeps(db, source, { index });
    const out = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: l.id,
      trigger: "initial",
    });
    expect(out).toEqual({ outcome: "locked" });
    expect(index.calls.filter((c) => c.op !== "deleteLibrary")).toEqual([]);
    // The other holder's lease is untouched.
    expect((await lib(l.id))?.lockToken).toBe("someone-else");
  });

  it("does not remove the row while a late write keeps re-creating the namespace", async () => {
    const org = await makeOrg(db);
    const l = await makeLibrary(db, org, { status: "deleting", deletionRequestedAt: new Date() });
    const index = new MemoryLibraryIndex();
    await index.upsertDocuments(l.id, [{ sourceId: "a", path: "a.md", content: "secret" }]);
    // A write already in flight lands right after each namespace deletion.
    let lateWrites = 1;
    const deleteNs = index.deleteLibrary.bind(index);
    index.deleteLibrary = async (id) => {
      await deleteNs(id);
      if (lateWrites-- > 0) {
        await index.upsertDocuments(id, [{ sourceId: "a", path: "a.md", content: "secret" }]);
      }
    };
    const ids = { organizationId: org, libraryId: l.id };
    // Re-created once: deleted again, checked, then the row goes.
    expect(await deleteLibrary({ db, index }, ids)).toBe("deleted");
    expect(index.libraries.has(l.id)).toBe(false);
    expect(await lib(l.id)).toBeUndefined();

    // Re-created every time: the row stays (with the lease free) so the tick retries.
    const l2 = await makeLibrary(db, org, { status: "deleting", deletionRequestedAt: new Date() });
    lateWrites = 100;
    await index.upsertDocuments(l2.id, [{ sourceId: "a", path: "a.md", content: "secret" }]);
    expect(await deleteLibrary({ db, index }, { organizationId: org, libraryId: l2.id })).toBe(
      "retry",
    );
    expect(await lib(l2.id)).toMatchObject({ lockedUntil: null, status: "deleting" });
  });
});

describe("global free budget: one free account cannot pause everyone (N3)", () => {
  // The reviewer's proof of concept, scaled down: shared budget 2000 bytes (200 MB in
  // production), of which 250 reserved (25 MB); 1500 per person (150 MB); the reserve
  // serves a person's first 100 bytes of the day (5 MB). Before the fix the attacker's
  // rewrite used up the day and the victim's first sync failed with FREE_BUDGET_PAUSED.
  const scaled = {
    dailyBytes: 2000,
    personBytes: 1500,
    reserveBytes: 250,
    reservePerPersonBytes: 100,
  };

  it("the attacker's syncs stop at their own allowance; the victim's sync runs", async () => {
    const reserve = freeEmbedBudget(db, scaled);
    const attackerOrg = await makeOrg(db, "attacker");
    const victimOrg = await makeOrg(db, "victim");
    const a = await makeLibrary(db, attackerOrg);
    const v = await makeLibrary(db, victimOrg);
    const big = new FakeSource();
    for (let i = 0; i < 20; i++) big.put(`f${i}`, `x${i}`.padEnd(49, "y") + "\n");
    const da = engineDeps(db, big, { reserveFreeEmbedBytes: reserve });
    let o = await runSyncSlice(da, {
      organizationId: attackerOrg,
      libraryId: a.id,
      trigger: "initial",
    });
    while (da.jobs.length) o = await runSyncSlice(da, da.jobs.shift()!);
    expect(o.outcome).toBe("succeeded");
    // Rewrites the content (same size: never blocked by the storage cap) and syncs again.
    for (let i = 0; i < 20; i++) big.put(`f${i}`, `z${i}`.padEnd(49, "w") + "\n", "v2");
    const da2 = engineDeps(db, big, { reserveFreeEmbedBytes: reserve, index: da.index });
    o = await runSyncSlice(da2, {
      organizationId: attackerOrg,
      libraryId: a.id,
      trigger: "manual",
      full: true,
    });
    while (da2.jobs.length) o = await runSyncSlice(da2, da2.jobs.shift()!);
    expect(o).toMatchObject({ outcome: "failed", error: FREE_PERSON_PAUSED });

    // Deleting the library and adding it again does not give the attacker a fresh day.
    await db.delete(schema.libraries).where(eq(schema.libraries.id, a.id));
    const a2 = await makeLibrary(db, attackerOrg);
    const da3 = engineDeps(db, big, { reserveFreeEmbedBytes: reserve });
    o = await runSyncSlice(da3, {
      organizationId: attackerOrg,
      libraryId: a2.id,
      trigger: "initial",
    });
    expect(o).toMatchObject({ outcome: "failed", error: FREE_PERSON_PAUSED });

    const small = new FakeSource();
    small.put("v", "victim doc\n");
    const dv = engineDeps(db, small, { reserveFreeEmbedBytes: reserve });
    const ov = await runSyncSlice(dv, {
      organizationId: victimOrg,
      libraryId: v.id,
      trigger: "initial",
    });
    expect(ov).toMatchObject({ outcome: "succeeded" });
    expect(dv.index.documents(v.id)).toHaveLength(1);
  });

  it("only several people together can use up the shared budget, and the reserve still serves first syncs", async () => {
    const reserve = freeEmbedBudget(db, scaled);
    const sync = async (org: string, docs: number, size: number) => {
      const l = await makeLibrary(db, org);
      const s = new FakeSource();
      for (let i = 0; i < docs; i++) s.put(`d${i}`, "q".repeat(size - 1) + "\n");
      const deps = engineDeps(db, s, { reserveFreeEmbedBytes: reserve });
      let o = await runSyncSlice(deps, {
        organizationId: org,
        libraryId: l.id,
        trigger: "initial",
      });
      while (deps.jobs.length) o = await runSyncSlice(deps, deps.jobs.shift()!);
      return o;
    };
    // Two people take 1500 and 250 of the unreserved 1750.
    expect(await sync(await makeOrg(db), 15, 100)).toMatchObject({ outcome: "succeeded" });
    expect(await sync(await makeOrg(db), 5, 50)).toMatchObject({ outcome: "succeeded" });
    // A third person's large first sync pauses on the shared budget...
    expect(await sync(await makeOrg(db), 5, 100)).toMatchObject({
      outcome: "failed",
      error: FREE_BUDGET_PAUSED,
    });
    // ...while a small first sync of the day is served from the reserve.
    expect(await sync(await makeOrg(db), 2, 40)).toMatchObject({ outcome: "succeeded" });
  });
});
