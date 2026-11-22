/**
 * Second security review N3, the free queue slot: a capped run no longer downloads what it
 * could never index, and a free slice ends after a bounded amount of work so other free
 * libraries get their turn on the one-at-a-time free queue.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { FREE_SLICE_FETCH_BYTES, runSyncSlice } from "../src/sync/engine";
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
beforeEach(() => truncateAll());
afterAll(() => close());

const library = async (id: string) =>
  (await db.select().from(schema.libraries).where(eq(schema.libraries.id, id)))[0]!;

describe("a capped run (N3)", () => {
  it("does not fetch new documents once nothing more fits, and still applies deletions and changes", async () => {
    const org = await makeOrg(db);
    // Another library of the same free allowance already holds 99.9 MB.
    await makeLibrary(db, org, { storedBytes: 99_900_000 });
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 1000;
    source.put("keep", "kept document\n");
    source.put("gone", "deleted at the source later\n");
    let o = await runSyncSlice(engineDeps(db, source), {
      organizationId: org,
      libraryId: lib.id,
      trigger: "initial",
    });
    expect(o.outcome).toBe("succeeded");

    // The source grows by 300 large new documents (300 MB, far over the cap), one is
    // deleted and one changes without growing.
    for (let i = 0; i < 300; i++) source.put(`new${i}`, "n".repeat(999_000) + "\n");
    source.docs.delete("gone");
    source.put("keep", "KEPT document\n", "v2");
    source.fetched = [];
    const deps = engineDeps(db, source, { sliceBudgetMs: 600_000 });
    o = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: lib.id,
      trigger: "manual",
      full: true,
    });
    while (deps.jobs.length) o = await runSyncSlice(deps, deps.jobs.shift()!);
    expect(o.outcome).toBe("succeeded");
    // About 100 KB of room: the first new document is fetched and left out; besides it only
    // the requests already in flight (4 at a time) complete. Before: all 300 (300 MB).
    expect(source.fetched.filter((id) => id.startsWith("new")).length).toBeLessThanOrEqual(5);
    expect(source.fetched).toContain("keep");
    expect(deps.index.documents(lib.id).map((d) => d.sourceId)).toEqual(["keep"]);
    expect(deps.index.documents(lib.id)[0]!.content).toBe("KEPT document\n");
    const row = await library(lib.id);
    expect(row.status).toBe("limit_reached");
    expect(row.lastError).toMatch(/did not add 300 new or grown documents/);
    const [run] = await db
      .select()
      .from(schema.syncRuns)
      .where(eq(schema.syncRuns.id, (o as { runId: string }).runId));
    expect(run).toMatchObject({ documentsSkipped: 300, documentsDeleted: 1, documentsUpdated: 1 });
  });
});

describe("free slices are short (N3)", () => {
  const big = () => {
    const source = new FakeSource();
    source.pageSize = 1000;
    // 40 documents of 1 MB: 40 MB to fetch, more than one free slice may.
    for (let i = 0; i < 40; i++)
      source.put(`d${String(i).padStart(2, "0")}`, "b".repeat(999_000) + "\n");
    return source;
  };

  it("hands off after fetching FREE_SLICE_FETCH_BYTES, and the run still completes", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    // The other 60 MB of the free allowance's room stays free; the 40 MB fit.
    const source = big();
    const deps = engineDeps(db, source, { sliceBudgetMs: 600_000 });
    const first = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: lib.id,
      trigger: "initial",
    });
    expect(first).toMatchObject({ outcome: "continued", nextSlice: 2 });
    // Handed off at the first batch boundary past 25 MB.
    expect(source.fetched.length).toBeGreaterThanOrEqual(FREE_SLICE_FETCH_BYTES / 1_000_000);
    expect(source.fetched.length).toBeLessThan(40);
    expect(deps.jobs).toHaveLength(1);
    let o = first;
    while (deps.jobs.length) o = await runSyncSlice(deps, deps.jobs.shift()!);
    expect(o.outcome).toBe("succeeded");
    expect(deps.index.documents(lib.id)).toHaveLength(40);
  });

  it("hands off after the free time budget even when little is fetched", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 1;
    for (let i = 0; i < 5; i++) source.put(`p${i}`, `page ${i}\n`);
    let clock = Date.parse("2026-11-22T12:00:00Z");
    // Each listing page takes a minute.
    source.onList = () => {
      clock += 60_000;
    };
    const deps = engineDeps(db, source, { sliceBudgetMs: 900_000, now: () => clock });
    const o = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: lib.id,
      trigger: "initial",
    });
    // Three minutes: three pages, then the next free library's turn.
    expect(o).toMatchObject({ outcome: "continued" });
    expect(source.listCalls).toBe(3);
  });

  it("a paid library's slice is not cut short", async () => {
    const org = await makeOrg(db);
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: org, plan: "paid", state: "active" });
    const lib = await makeLibrary(db, org);
    const source = big();
    const deps = engineDeps(db, source, { sliceBudgetMs: 600_000 });
    expect(
      await runSyncSlice(deps, { organizationId: org, libraryId: lib.id, trigger: "initial" }),
    ).toMatchObject({ outcome: "succeeded" });
    expect(deps.jobs).toHaveLength(0);
  });
});
