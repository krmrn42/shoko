/**
 * Second security review N10: the storage cap and the spending limit held only per slice,
 * because other libraries' bytes were read once per slice; the reviewer's proof of concept
 * stored 179.8 MB against the 100 MB free cap with three free libraries syncing at once.
 * Now each batch takes the pool's storage lock, re-reads, and reserves what it adds.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { FREE_TIER, loadOrgLimits } from "@shoko/billing";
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

it("libraries of a paid organization syncing at once stay within its spending limit", async () => {
  const org = await makeOrg(db);
  const now = new Date();
  const DAY = 24 * 60 * 60_000;
  // $5.00 limit (30 weighted GB-days), of which 29.5 are already used by closed days: about
  // 0.5 GB-days of room for the rest of the period, a few tens of MB a day.
  await db.insert(schema.subscriptions).values({
    organizationId: org,
    plan: "paid",
    state: "active",
    spendCeilingCents: 500,
    currentPeriodStart: new Date(now.getTime() - 2 * DAY),
    currentPeriodEnd: new Date(now.getTime() + 15 * DAY),
  });
  await db.insert(schema.usageDays).values({
    organizationId: org,
    day: new Date(now.getTime() - DAY).toISOString().slice(0, 10),
    weightedGbDays: "29.5",
  });
  const body = "y".repeat(999_000) + "\n";
  const index = new MemoryLibraryIndex();
  const libs = [] as Array<{ id: string }>;
  for (let k = 0; k < 3; k++) libs.push(await makeLibrary(db, org));
  // What one library alone may store under this limit (no other library holds bytes).
  const single = (await loadOrgLimits(db, org, libs[0]!.id, now)).maxOrgBytes!;
  expect(single).toBeGreaterThan(5 * 999_001);
  expect(single).toBeLessThan(100_000_000);
  const perLibrary = Math.ceil((single * 0.6) / 999_001); // each source alone fits
  const runs = libs.map((l) => {
    const s = new FakeSource();
    s.pageSize = 1000;
    for (let i = 0; i < perLibrary; i++) s.put(`d${i}`, body);
    const deps = engineDeps(db, s, { index, sliceBudgetMs: 600_000 });
    return runSyncSlice(deps, { organizationId: org, libraryId: l.id, trigger: "initial" });
  });
  await Promise.all(runs);
  const { documents } = await storedIn(org);
  expect(documents).toBeLessThanOrEqual(single);
  expect(documents).toBeGreaterThan(single - 999_001);
}, 240_000);
