import { eq, sql } from "drizzle-orm";
import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseConfig, resetConfigForTests } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import {
  createJobs,
  enqueueConnectionRevocation,
  enqueueLibraryDeletion,
  enqueueSync,
  syncTaskId,
  type SyncJob,
} from "@shoko/jobs";
import { createWorkerApp } from "../src/app";
import { deleteLibrary } from "../src/delete-library";
import { MemoryLibraryIndex } from "../src/memory-index";
import { runTick } from "../src/tick";
import { FakeSource, makeLibrary, makeOrg, silentLogger } from "./support";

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

const SECRET = "s".repeat(24);
const baseEnv = {
  DATABASE_URL: "postgres://x@localhost/x",
  BETTER_AUTH_SECRET: "x".repeat(40),
  WORKER_SHARED_SECRET: SECRET,
  WORKER_URL: "https://worker.example.run.app",
};

async function library(id: string) {
  const [row] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, id));
  return row;
}

describe("tick", () => {
  it("enqueues due libraries once, advancing next_sync_at by the effective frequency", async () => {
    const org = await makeOrg(db);
    const due = await makeLibrary(db, org, {
      nextSyncAt: new Date(Date.now() - 1000),
      syncFrequency: "hourly", // free plan: every 5 minutes whatever is stored (#377)
      status: "ready",
    });
    const fresh = await makeLibrary(db, org, { status: "pending" });
    const old = await makeLibrary(db, org, {
      status: "pending",
      createdAt: new Date(Date.now() - 10 * 60_000),
    });
    await makeLibrary(db, org, { nextSyncAt: new Date(Date.now() + 60_000) });
    await makeLibrary(db, org, { nextSyncAt: new Date(0), status: "paused" });
    // At the storage cap it still syncs, so deletions at the source are applied.
    const full = await makeLibrary(db, org, {
      nextSyncAt: new Date(Date.now() - 1000),
      status: "limit_reached",
    });

    const jobs: SyncJob[] = [];
    const deps = {
      db,
      logger: silentLogger,
      enqueue: async (j: SyncJob) => void jobs.push(j),
      sliceBudgetMs: 900_000,
    };
    const result = await runTick(deps);
    expect(result.enqueued).toBe(3);
    expect(jobs.map((j) => [j.libraryId, j.trigger]).sort()).toEqual(
      [
        [due.id, "scheduled"],
        [old.id, "initial"],
        [full.id, "scheduled"],
      ].sort(),
    );
    const next = (await library(due.id))!.nextSyncAt!.getTime() - Date.now();
    expect(next).toBeGreaterThan(4 * 60_000);
    expect(next).toBeLessThanOrEqual(5 * 60_000);
    expect((await library(fresh.id))!.nextSyncAt).toBeNull();

    // A second tick finds nothing due.
    expect((await runTick(deps)).enqueued).toBe(0);
  });

  it("syncs a free organization's libraries every 5 minutes, storing it only where nobody has paid (#377)", async () => {
    const t0 = Date.now();
    let t = t0;
    const free = await makeOrg(db);
    // A paid plan that ended: it syncs as free, but keeps what its owner chose then.
    const cancelled = await makeOrg(db);
    await db.insert(schema.subscriptions).values({
      organizationId: cancelled,
      plan: "free",
      state: "canceled",
      paidSince: new Date(t0 - 40 * 24 * 3600_000),
    });
    const paidOrg = await makeOrg(db);
    await db.insert(schema.subscriptions).values({ organizationId: paidOrg, plan: "paid" });
    const pastDue = await makeOrg(db);
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: pastDue, plan: "paid", state: "past_due" });

    const dueAt = new Date(t0 - 1000);
    const freeLibs = [
      await makeLibrary(db, free, { nextSyncAt: dueAt, syncFrequency: "daily" }),
      await makeLibrary(db, free, { nextSyncAt: dueAt, syncFrequency: "hourly" }),
      await makeLibrary(db, free, { nextSyncAt: dueAt, syncFrequency: "live" }),
    ];
    const cancelledDaily = await makeLibrary(db, cancelled, {
      nextSyncAt: dueAt,
      syncFrequency: "daily",
    });
    const paidDaily = await makeLibrary(db, paidOrg, { nextSyncAt: dueAt, syncFrequency: "daily" });
    const pastDueHourly = await makeLibrary(db, pastDue, {
      nextSyncAt: dueAt,
      syncFrequency: "hourly",
    });
    // Added on the old daily schedule: stored every 5 minutes and brought within 5 minutes.
    const notDue = await makeLibrary(db, free, {
      nextSyncAt: new Date(t0 + 20 * 3600_000),
      syncFrequency: "daily",
    });
    // Not scheduled yet (its first sync is the web's), and paused: schedules left alone.
    const pending = await makeLibrary(db, free, { status: "pending", syncFrequency: "daily" });
    const paused = await makeLibrary(db, free, { status: "paused", syncFrequency: "daily" });

    const jobs: SyncJob[] = [];
    const deps = {
      db,
      logger: silentLogger,
      enqueue: async (j: SyncJob) => void jobs.push(j),
      sliceBudgetMs: 900_000,
      now: () => t,
    };
    expect((await runTick(deps)).enqueued).toBe(6);
    for (const lib of freeLibs) {
      expect(await library(lib.id)).toMatchObject({
        syncFrequency: "live",
        nextSyncAt: new Date(t0 + 5 * 60_000),
      });
    }
    expect(await library(notDue.id)).toMatchObject({
      syncFrequency: "live",
      nextSyncAt: new Date(t0 + 5 * 60_000),
    });
    expect(await library(pending.id)).toMatchObject({ syncFrequency: "live", nextSyncAt: null });
    expect(await library(paused.id)).toMatchObject({ syncFrequency: "daily" });
    // Once an organization has paid, only its owner changes the stored frequency.
    expect(await library(cancelledDaily.id)).toMatchObject({
      syncFrequency: "daily",
      nextSyncAt: new Date(t0 + 5 * 60_000),
    });
    // Paid organizations keep the frequency their owner chose, and its interval.
    expect(await library(paidDaily.id)).toMatchObject({
      syncFrequency: "daily",
      nextSyncAt: new Date(t0 + 24 * 3600_000),
    });
    expect(await library(pastDueHourly.id)).toMatchObject({
      syncFrequency: "hourly",
      nextSyncAt: new Date(t0 + 3600_000),
    });

    // Five minutes later the free libraries are due again (their runs finished meanwhile).
    await db.update(schema.syncRuns).set({ status: "succeeded", finishedAt: new Date(t0) });
    t = t0 + 5 * 60_000;
    jobs.length = 0;
    // The pending library is past its grace too, so its first sync starts.
    expect((await runTick(deps)).enqueued).toBe(6);
    expect(jobs.map((j) => j.libraryId).sort()).toEqual(
      [...freeLibs, cancelledDaily, notDue, pending].map((l) => l.id).sort(),
    );
  });

  it("enqueues a due paid library at its interval however many free libraries are due (#377 review M1)", async () => {
    const t0 = Date.now();
    let t = t0;
    const free = await makeOrg(db);
    for (let i = 0; i < 12; i++) {
      await makeLibrary(db, free, { nextSyncAt: new Date(t0 - 60_000 - i), syncFrequency: "live" });
    }
    const paidOrg = await makeOrg(db);
    await db.insert(schema.subscriptions).values({ organizationId: paidOrg, plan: "paid" });
    // Due after every free library, so a shared batch would reach it last.
    const paidLive = await makeLibrary(db, paidOrg, {
      nextSyncAt: new Date(t0 - 1000),
      syncFrequency: "live",
    });

    const jobs: SyncJob[] = [];
    const deps = {
      db,
      logger: silentLogger,
      enqueue: async (j: SyncJob) => void jobs.push(j),
      sliceBudgetMs: 900_000,
      now: () => t,
      batch: 5,
    };
    for (let tick = 0; tick < 4; tick++) {
      t = t0 + tick * 5 * 60_000;
      jobs.length = 0;
      await runTick(deps);
      expect(jobs.filter((j) => j.libraryId === paidLive.id)).toHaveLength(1);
      expect(jobs.filter((j) => j.organizationId === free)).toHaveLength(5);
      await db.update(schema.syncRuns).set({ status: "succeeded", finishedAt: new Date(t) });
    }
  });

  it("keeps the frequency a paid owner chose when the plan ends, and bills it on paying again (#377 review M2)", async () => {
    const t0 = Date.now();
    let t = t0;
    const org = await makeOrg(db);
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: org, plan: "paid", paidSince: new Date(t0 - 10 * 24 * 3600_000) });
    const lib = await makeLibrary(db, org, {
      syncFrequency: "daily",
      storedBytes: 5_000_000_000,
      nextSyncAt: new Date(t0 - 1000),
    });
    const deps = {
      db,
      logger: silentLogger,
      enqueue: async () => {},
      sliceBudgetMs: 900_000,
      now: () => t,
    };
    const setPlan = (plan: "free" | "paid", state: "canceled" | "active") =>
      db
        .update(schema.subscriptions)
        .set({ plan, state })
        .where(eq(schema.subscriptions.organizationId, org));
    const finishRuns = () =>
      db.update(schema.syncRuns).set({ status: "succeeded", finishedAt: new Date(t) });

    // The plan ends: free, every 5 minutes, two ticks in a row; the stored choice stays.
    await setPlan("free", "canceled");
    for (const step of [0, 1]) {
      t = t0 + step * 5 * 60_000;
      expect((await runTick(deps)).enqueued).toBe(1);
      expect(await library(lib.id)).toMatchObject({
        syncFrequency: "daily",
        nextSyncAt: new Date(t + 5 * 60_000),
      });
      await finishRuns();
    }

    // Paying again: daily again, and billed at daily (1x), not at every 5 minutes (2.4x).
    await setPlan("paid", "active");
    t = t0 + 10 * 60_000;
    expect((await runTick(deps)).enqueued).toBe(1);
    expect(await library(lib.id)).toMatchObject({
      syncFrequency: "daily",
      nextSyncAt: new Date(t + 24 * 3600_000),
    });
    const [day] = await db
      .select()
      .from(schema.libraryUsageDays)
      .where(eq(schema.libraryUsageDays.libraryId, lib.id));
    expect(Number(day!.weightedGbDays)).toBeCloseTo(5);
  });

  it("uses the paid frequency for paid organizations and restores the due time if enqueue fails", async () => {
    const org = await makeOrg(db);
    await db.insert(schema.subscriptions).values({ organizationId: org, plan: "paid" });
    const lib = await makeLibrary(db, org, {
      nextSyncAt: new Date(Date.now() - 1000),
      syncFrequency: "live",
    });
    await runTick({ db, logger: silentLogger, enqueue: async () => {}, sliceBudgetMs: 900_000 });
    const inMs = (await library(lib.id))!.nextSyncAt!.getTime() - Date.now();
    expect(inMs).toBeLessThanOrEqual(5 * 60_000);

    const before = new Date(Date.now() - 1000);
    await db
      .update(schema.libraries)
      .set({ nextSyncAt: before })
      .where(eq(schema.libraries.id, lib.id));
    await runTick({
      db,
      logger: silentLogger,
      enqueue: async () => {
        throw new Error("queue down");
      },
      sliceBudgetMs: 900_000,
    });
    expect((await library(lib.id))!.nextSyncAt!.getTime()).toBe(before.getTime());
  });

  it("resumes a stalled run and abandons one stuck for hours", async () => {
    const org = await makeOrg(db);
    const a = await makeLibrary(db, org, { nextSyncAt: new Date(Date.now() + 3600_000) });
    const b = await makeLibrary(db, org, { nextSyncAt: new Date(Date.now() + 3600_000) });
    const [stalled] = await db
      .insert(schema.syncRuns)
      .values({
        organizationId: org,
        libraryId: a.id,
        trigger: "manual",
        status: "running",
        slices: 2,
      })
      .returning();
    await db.execute(
      sql`UPDATE sync_runs SET updated_at = now() - interval '30 minutes' WHERE id = ${stalled!.id}`,
    );
    const [stuck] = await db
      .insert(schema.syncRuns)
      .values({ organizationId: org, libraryId: b.id, trigger: "manual", status: "running" })
      .returning();
    await db.execute(
      sql`UPDATE sync_runs SET updated_at = now() - interval '7 hours' WHERE id = ${stuck!.id}`,
    );

    const jobs: SyncJob[] = [];
    const result = await runTick({
      db,
      logger: silentLogger,
      enqueue: async (j) => void jobs.push(j),
      sliceBudgetMs: 900_000,
    });
    expect(result).toMatchObject({ resumed: 1, abandoned: 1 });
    expect(jobs).toEqual([
      { organizationId: org, libraryId: a.id, trigger: "manual", syncRunId: stalled!.id, slice: 3 },
    ]);
    const [stuckNow] = await db
      .select()
      .from(schema.syncRuns)
      .where(eq(schema.syncRuns.id, stuck!.id));
    expect(stuckNow!.status).toBe("failed");
    expect((await library(b.id))!.status).toBe("error");
  });

  it("writes one usage_days row per organization per day, keeping the day's peak", async () => {
    const org = await makeOrg(db);
    await db.insert(schema.subscriptions).values({ organizationId: org, plan: "paid" });
    const GB = 1_000_000_000;
    const lib = await makeLibrary(db, org, {
      storedBytes: GB,
      syncFrequency: "hourly",
      nextSyncAt: new Date(Date.now() + 3600_000),
    });
    const deps = { db, logger: silentLogger, enqueue: async () => {}, sliceBudgetMs: 900_000 };
    await runTick(deps);
    await runTick(deps);
    let rows = await db
      .select()
      .from(schema.usageDays)
      .where(eq(schema.usageDays.organizationId, org));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ storedBytes: GB, day: new Date().toISOString().slice(0, 10) });
    expect(Number(rows[0]!.weightedGbDays)).toBeCloseTo(1.6);

    await db
      .update(schema.libraries)
      .set({ storedBytes: 0 })
      .where(eq(schema.libraries.id, lib.id));
    await runTick(deps);
    rows = await db.select().from(schema.usageDays).where(eq(schema.usageDays.organizationId, org));
    expect(rows[0]!.storedBytes).toBe(GB);
  });

  it("weights a free organization's day by the stored frequency, which it is billed at if it pays that day (#377)", async () => {
    // A free library syncs every 5 minutes, but one not yet claimed since #377 (or paused)
    // is still stored daily and is billed daily if the organization upgrades: its free hours
    // of the upgrade day must not count at the 5-minute weight.
    const org = await makeOrg(db);
    const GB = 1_000_000_000;
    await makeLibrary(db, org, {
      storedBytes: GB,
      syncFrequency: "daily",
      status: "paused",
    });
    await runTick({ db, logger: silentLogger, enqueue: async () => {}, sliceBudgetMs: 900_000 });
    const [row] = await db
      .select()
      .from(schema.usageDays)
      .where(eq(schema.usageDays.organizationId, org));
    expect(Number(row!.weightedGbDays)).toBeCloseTo(1);
  });
});

describe("delete-library", () => {
  it("deletes the namespace then the rows, only for a library marked deleting and not locked", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const index = new MemoryLibraryIndex();
    await index.upsertDocuments(lib.id, [{ sourceId: "a", path: "a.md", content: "x" }]);
    const ids = { organizationId: org, libraryId: lib.id };

    expect(await deleteLibrary({ db, index }, ids)).toBe("not_marked");
    await db
      .update(schema.libraries)
      .set({
        status: "deleting",
        deletionRequestedAt: new Date(),
        lockedUntil: new Date(Date.now() + 60_000),
      })
      .where(eq(schema.libraries.id, lib.id));
    expect(await deleteLibrary({ db, index }, ids)).toBe("locked");
    await db
      .update(schema.libraries)
      .set({ lockedUntil: null })
      .where(eq(schema.libraries.id, lib.id));
    expect(await deleteLibrary({ db, index }, ids)).toBe("deleted");
    expect(index.libraries.has(lib.id)).toBe(false);
    expect(await library(lib.id)).toBeUndefined();
    expect(await deleteLibrary({ db, index }, ids)).toBe("gone");
  });
});

describe("worker HTTP", () => {
  it("requires the shared secret, then runs a sync and reports the outcome", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "hello");
    const index = new MemoryLibraryIndex();
    const app = createWorkerApp({
      config: parseConfig(baseEnv),
      db,
      logger: silentLogger,
      index,
      connectorFor: () => source.connector(),
      enqueue: async () => {},
    });
    const body = JSON.stringify({ organizationId: org, libraryId: lib.id });
    const post = (headers: Record<string, string>, path = "/sync", b = body) =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: b,
      });

    expect((await post({})).status).toBe(401);
    expect((await post({ authorization: "Bearer wrong-secret-value" })).status).toBe(401);
    expect((await post({ authorization: `Bearer ${SECRET}` }, "/sync", "{}")).status).toBe(400);
    const res = await post({ authorization: `Bearer ${SECRET}` });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ outcome: "succeeded" });
    expect(index.documents(lib.id)).toHaveLength(1);

    // Async mode (local direct calls): accepted at once.
    const accepted = await post({ authorization: `Bearer ${SECRET}`, "x-shoko-async": "1" });
    expect(accepted.status).toBe(202);
    await new Promise((r) => setTimeout(r, 200));

    const tick = await post({ authorization: `Bearer ${SECRET}` }, "/internal/tick", "{}");
    expect(tick.status).toBe(200);
    expect(await tick.json()).toMatchObject({ usageOrganizations: 1 });

    const del = await post({ authorization: `Bearer ${SECRET}` }, "/internal/delete-library", body);
    expect(del.status).toBe(409);
  });

  it("logs one result line per library deletion, with ids only", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    await db
      .update(schema.libraries)
      .set({ status: "deleting", deletionRequestedAt: new Date() })
      .where(eq(schema.libraries.id, lib.id));
    const lines: string[] = [];
    const app = createWorkerApp({
      config: parseConfig(baseEnv),
      db,
      logger: createLogger("worker", "info", {}, (l) => lines.push(l)),
      index: new MemoryLibraryIndex(),
      connectorFor: () => new FakeSource().connector(),
      enqueue: async () => {},
    });
    const res = await app.request("/internal/delete-library", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ organizationId: org, libraryId: lib.id }),
    });
    expect(await res.json()).toEqual({ outcome: "deleted" });
    const results = lines.map((l) => JSON.parse(l)).filter((l) => l.message === "library deletion");
    expect(results).toEqual([
      expect.objectContaining({ organizationId: org, libraryId: lib.id, outcome: "deleted" }),
    ]);
    expect(Object.keys(results[0]).sort()).toEqual(
      ["libraryId", "message", "organizationId", "outcome", "service", "severity", "time"].sort(),
    );
  });

  it("reports closed days of paid organizations to the meter from the tick, once", async () => {
    const org = await makeOrg(db);
    await db.insert(schema.subscriptions).values({
      organizationId: org,
      plan: "paid",
      stripeCustomerId: "cus_tick",
      stripeSubscriptionId: "sub_tick",
      paidSince: new Date(Date.now() - 5 * 86_400_000),
    });
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await db
      .insert(schema.usageDays)
      .values({ organizationId: org, day: yesterday, weightedGbDays: "1.25" });
    const sent: Array<{ identifier: string; value: string }> = [];
    let failNext = true;
    const app = createWorkerApp({
      config: parseConfig(baseEnv),
      db,
      logger: silentLogger,
      index: new MemoryLibraryIndex(),
      enqueue: async () => {},
      meterSink: {
        send: async (e) => {
          if (failNext) {
            failNext = false;
            throw new Error("stripe is down");
          }
          sent.push(e);
        },
      },
    });
    const tick = async () =>
      (await (
        await app.request("/internal/tick", {
          method: "POST",
          headers: { authorization: `Bearer ${SECRET}` },
        })
      ).json()) as { usageReport: { reported: number; failed: number } };
    expect((await tick()).usageReport).toMatchObject({ reported: 0, failed: 1 });
    expect((await tick()).usageReport).toMatchObject({ reported: 1, failed: 0 });
    expect((await tick()).usageReport).toMatchObject({ reported: 0, failed: 0 });
    expect(sent).toEqual([
      expect.objectContaining({ identifier: `shoko_${org}_${yesterday}`, value: "1.25" }),
    ]);
  });

  it("does not report usage without Stripe configured", async () => {
    const app = createWorkerApp({
      config: parseConfig(baseEnv),
      db,
      logger: silentLogger,
      index: new MemoryLibraryIndex(),
      enqueue: async () => {},
    });
    const res = await app.request("/internal/tick", {
      method: "POST",
      headers: { authorization: `Bearer ${SECRET}` },
    });
    expect(await res.json()).toMatchObject({ usageReport: null });
  });

  it("accepts a Google OIDC token for TASKS_INVOKER_SA with the worker audience, and nothing else", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(publicKey)), kid: "k", alg: "RS256" };
    const keys = createLocalJWKSet({ keys: [jwk] });
    const config = parseConfig({
      ...baseEnv,
      WORKER_SHARED_SECRET: "",
      GCP_PROJECT_ID: "stillshoko",
      TASKS_QUEUE: "sync-jobs",
      TASKS_INVOKER_SA: "tasks-invoker@stillshoko.iam.gserviceaccount.com",
    });
    const app = createWorkerApp({
      config,
      db,
      logger: silentLogger,
      index: new MemoryLibraryIndex(),
      oidcKeys: keys,
      enqueue: async () => {},
    });
    const sign = (claims: Record<string, unknown>, audience = baseEnv.WORKER_URL) =>
      new SignJWT({ email_verified: true, ...claims })
        .setProtectedHeader({ alg: "RS256", kid: "k" })
        .setIssuer("https://accounts.google.com")
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
    const tick = async (token: string) =>
      (
        await app.request("/internal/tick", {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
        })
      ).status;

    expect(
      await tick(await sign({ email: "tasks-invoker@stillshoko.iam.gserviceaccount.com" })),
    ).toBe(200);
    expect(
      await tick(await sign({ email: "someone-else@stillshoko.iam.gserviceaccount.com" })),
    ).toBe(401);
    expect(
      await tick(
        await sign({ email: "tasks-invoker@stillshoko.iam.gserviceaccount.com" }, "https://other"),
      ),
    ).toBe(401);
    expect(await tick(SECRET)).toBe(401);
  });
});

describe("@shoko/jobs", () => {
  it("creates a named Cloud Tasks HTTP task with an OIDC token, treating 409 as accepted", async () => {
    const config = parseConfig({
      ...baseEnv,
      GCP_PROJECT_ID: "stillshoko",
      TASKS_QUEUE: "sync-jobs",
      TASKS_INVOKER_SA: "tasks-invoker@stillshoko.iam.gserviceaccount.com",
    });
    const requests: Array<{ url: string; init: RequestInit }> = [];
    let status = 200;
    const jobs = createJobs({
      config,
      getAccessToken: async () => "ya29.token",
      now: () => 120_000,
      fetch: async (url, init) => {
        requests.push({ url, init: init! });
        return new Response("{}", { status });
      },
    });
    const job: SyncJob = {
      organizationId: "o",
      libraryId: "4357eb61-ae69-429d-9ee9-b772db664112",
      trigger: "manual",
    };
    await jobs.enqueueSync(job);
    const { url, init } = requests[0]!;
    expect(url).toBe(
      "https://cloudtasks.googleapis.com/v2/projects/stillshoko/locations/us-central1/queues/sync-jobs/tasks",
    );
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer ya29.token");
    const { task } = JSON.parse(init.body as string);
    expect(task.name).toBe(
      `projects/stillshoko/locations/us-central1/queues/sync-jobs/tasks/${syncTaskId(job, 120_000)}`,
    );
    expect(task.httpRequest).toMatchObject({
      httpMethod: "POST",
      url: "https://worker.example.run.app/sync",
      oidcToken: {
        serviceAccountEmail: "tasks-invoker@stillshoko.iam.gserviceaccount.com",
        audience: "https://worker.example.run.app",
      },
    });
    expect(JSON.parse(Buffer.from(task.httpRequest.body, "base64").toString())).toEqual(job);

    status = 409;
    await expect(jobs.enqueueSync(job)).resolves.toBeUndefined();
    status = 403;
    await expect(jobs.enqueueSync(job)).rejects.toThrow(/403/);

    await jobs
      .enqueueLibraryDeletion({ organizationId: "o", libraryId: job.libraryId })
      .catch(() => {});
    expect(JSON.parse(requests.at(-1)!.init.body as string).task.httpRequest.url).toBe(
      "https://worker.example.run.app/internal/delete-library",
    );

    // D25: a removed connection's revocation, one task per connection per 5 minutes.
    status = 200;
    await jobs.enqueueConnectionRevocation({ organizationId: "o", connectionId: "c-1" });
    const revocation = JSON.parse(requests.at(-1)!.init.body as string).task;
    expect(revocation.name).toMatch(/\/tasks\/revoke-c-1-0$/);
    expect(revocation.httpRequest.url).toBe(
      "https://worker.example.run.app/internal/revoke-connection",
    );
    expect(JSON.parse(Buffer.from(revocation.httpRequest.body, "base64").toString())).toEqual({
      organizationId: "o",
      connectionId: "c-1",
    });
  });

  it("the process-wide helpers enqueue from the environment's configuration", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      return new Response("{}", { status: 202 });
    });
    for (const [name, value] of Object.entries(baseEnv)) vi.stubEnv(name, value);
    resetConfigForTests();
    try {
      await enqueueSync({ organizationId: "o", libraryId: "l", trigger: "manual" });
      await enqueueLibraryDeletion({ organizationId: "o", libraryId: "l" });
      await enqueueConnectionRevocation({ organizationId: "o", connectionId: "c" });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      resetConfigForTests();
    }
    expect(calls).toEqual([
      "https://worker.example.run.app/sync",
      "https://worker.example.run.app/internal/delete-library",
      "https://worker.example.run.app/internal/revoke-connection",
    ]);
  });

  it("names tasks so double clicks and repeated continuations dedupe", () => {
    const job: SyncJob = { organizationId: "o", libraryId: "lib", trigger: "manual" };
    expect(syncTaskId(job, 60_000)).toBe(syncTaskId(job, 119_999));
    expect(syncTaskId(job, 60_000)).not.toBe(syncTaskId(job, 120_000));
    const cont = { ...job, syncRunId: "run", slice: 3 };
    expect(syncTaskId(cont, 0)).toBe("sync-run-s3-0");
    expect(syncTaskId({ ...cont, slice: 4 }, 0)).not.toBe(syncTaskId(cont, 0));
  });

  it("calls the worker directly with the shared secret and async header when Cloud Tasks is off", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const jobs = createJobs({
      config: parseConfig(baseEnv),
      fetch: async (url, init) => {
        calls.push({ url, init: init! });
        return new Response('{"accepted":true}', { status: 202 });
      },
    });
    await jobs.enqueueSync({ organizationId: "o", libraryId: "l", trigger: "initial" });
    expect(calls[0]!.url).toBe("https://worker.example.run.app/sync");
    expect(calls[0]!.init.headers).toMatchObject({
      authorization: `Bearer ${SECRET}`,
      "x-shoko-async": "1",
    });

    const down = createJobs({
      config: parseConfig(baseEnv),
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(
      down.enqueueSync({ organizationId: "o", libraryId: "l", trigger: "manual" }),
    ).rejects.toThrow(/not reachable/);
  });
});
