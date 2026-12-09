/**
 * Second security review N10: the storage cap (and, before #379, the spending limit) held only per slice,
 * because other libraries' bytes were read once per slice; the reviewer's proof of concept
 * stored 179.8 MB against the 100 MB free cap with three free libraries syncing at once.
 * Now each batch takes the pool's storage lock, re-reads, and reserves what it adds.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { FREE_TIER, TEAM_VOLUME_BYTES, loadOrgLimits } from "@shoko/billing";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { runSyncSlice } from "../src/sync/engine";
import { MemoryLibraryIndex } from "../src/memory-index";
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

async function storedIn(org: string) {
  const rows = await db
    .select({ b: schema.libraries.storedBytes, st: schema.libraries.status })
    .from(schema.libraries)
    .where(eq(schema.libraries.organizationId, org));
  const docs = await db
    .select({ b: schema.documents.bytes })
    .from(schema.documents)
    .where(eq(schema.documents.organizationId, org));
  return {
    rows,
    total: rows.reduce((s, r) => s + Number(r.b), 0),
    documents: docs.reduce((s, r) => s + r.b, 0),
  };
}

it("three free libraries syncing at once stay within the 100 MB free cap together", async () => {
  const org = await makeOrg(db);
  const body = "x".repeat(999_000) + "\n";
  const index = new MemoryLibraryIndex();
  const libs = [] as Array<{ id: string }>;
  const runs = [] as Array<Promise<unknown>>;
  for (let k = 0; k < 3; k++) libs.push(await makeLibrary(db, org));
  for (const l of libs) {
    const s = new FakeSource();
    s.pageSize = 100;
    for (let i = 0; i < 60; i++) s.put(`d${i}`, body);
    const deps = engineDeps(db, s, { index, sliceBudgetMs: 600_000 });
    runs.push(
      (async () => {
        // Free slices hand off after 25 MB fetched (N3): run every continuation.
        let o = await runSyncSlice(deps, {
          organizationId: org,
          libraryId: l.id,
          trigger: "initial",
        });
        while (deps.jobs.length) o = await runSyncSlice(deps, deps.jobs.shift()!);
        return o;
      })(),
    );
  }
  const outcomes = await Promise.all(runs);
  expect(outcomes.every((o) => (o as { outcome: string }).outcome === "succeeded")).toBe(true);
  const { rows, total, documents } = await storedIn(org);
  // Before the fix: 3 x 59.94 MB = 179.8 MB, every library `ready`.
  expect(documents).toBeLessThanOrEqual(FREE_TIER.maxStoredBytes);
  expect(total).toBe(documents);
  // Filled to within one document of the cap, and the libraries say so.
  expect(documents).toBeGreaterThan(FREE_TIER.maxStoredBytes - 999_001);
  expect(rows.map((r) => r.st)).toContain("limit_reached");
}, 120_000);

it("libraries of a Team organization syncing at once stay within Team's 1 GB together (D33)", async () => {
  const org = await makeOrg(db);
  const now = new Date();
  const DAY = 24 * 60 * 60_000;
  await db.insert(schema.subscriptions).values({
    organizationId: org,
    plan: "paid",
    state: "active",
    currentPeriodStart: new Date(now.getTime() - 2 * DAY),
    currentPeriodEnd: new Date(now.getTime() + 15 * DAY),
  });
  // Another library already holds all of the 1 GB but 30 MB.
  await makeLibrary(db, org, {
    status: "ready",
    storedBytes: TEAM_VOLUME_BYTES - 30_000_000,
    createdAt: new Date(now.getTime() - 20 * DAY),
  });
  const body = "y".repeat(999_000) + "\n";
  const index = new MemoryLibraryIndex();
  const libs = [] as Array<{ id: string }>;
  for (let k = 0; k < 3; k++) libs.push(await makeLibrary(db, org));
  // What one of the three may store alone: the 30 MB left.
  const limits = await loadOrgLimits(db, org, libs[0]!.id, now);
  expect(limits.maxOrgBytes).toBe(TEAM_VOLUME_BYTES);
  const single = limits.maxOrgBytes! - limits.otherLibrariesBytes;
  const perLibrary = Math.ceil((single * 0.6) / 999_001); // each source alone fits
  const runs = libs.map((l) => {
    const s = new FakeSource();
    s.pageSize = 1000;
    for (let i = 0; i < perLibrary; i++) s.put(`d${i}`, body);
    const deps = engineDeps(db, s, { index, sliceBudgetMs: 600_000 });
    return runSyncSlice(deps, { organizationId: org, libraryId: l.id, trigger: "initial" });
  });
  await Promise.all(runs);
  // Only the three syncing libraries have documents; the filler is a size alone.
  const { documents } = await storedIn(org);
  expect(single).toBe(30_000_000);
  expect(documents).toBeLessThanOrEqual(single);
  expect(documents).toBeGreaterThan(single - 999_001);
}, 240_000);
