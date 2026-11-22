/**
 * Security review H2: a global daily budget for free-plan embedding, and a separate queue
 * for free-plan syncs. Before, nothing capped total free spend and every sync shared one
 * queue.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { createJobs } from "@shoko/jobs";
import { freeEmbedBudget } from "../src/free-budget";
import { FREE_BUDGET_PAUSED, runSyncSlice } from "../src/sync/engine";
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

const NOON = Date.parse("2026-11-22T12:00:00.000Z");

describe("freeEmbedBudget", () => {
  it("shares one byte budget per UTC day, atomically", async () => {
    const reserve = freeEmbedBudget(db, 1000, () => NOON);
    const results = await Promise.all(Array.from({ length: 20 }, () => reserve(100)));
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
    expect(results[0]!.resumeAt.toISOString()).toBe("2026-11-23T00:00:00.000Z");
    const tomorrow = freeEmbedBudget(db, 1000, () => NOON + 24 * 60 * 60_000);
    expect((await tomorrow(100)).allowed).toBe(true);
  });
});

describe("sync engine with the budget", () => {
  async function setup(paid: boolean) {
    const org = await makeOrg(db);
    if (paid) await db.insert(schema.subscriptions).values({ organizationId: org, plan: "paid" });
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "hello world\n");
    source.put("b", "second document\n");
    return { org, lib, source };
  }

  it("pauses a free library until the next UTC day with a clear status", async () => {
    const { org, lib, source } = await setup(false);
    const asked: number[] = [];
    const deps = engineDeps(db, source, {
      now: () => NOON,
      reserveFreeEmbedBytes: async (bytes) => {
        asked.push(bytes);
        return { allowed: false, resumeAt: new Date("2026-11-23T00:00:00.000Z") };
      },
    });
    const outcome = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: lib.id,
      trigger: "manual",
    });
    expect(outcome).toMatchObject({ outcome: "failed", error: FREE_BUDGET_PAUSED });
    expect(asked[0]).toBeGreaterThan(0);
    expect(deps.index.documents(lib.id)).toHaveLength(0);
    const [row] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, lib.id));
    expect(row!.lastError).toBe(FREE_BUDGET_PAUSED);
    expect(row!.nextSyncAt!.toISOString()).toBe("2026-11-23T00:00:00.000Z");
  });

  it("indexes when the budget allows, and never asks for a paid library", async () => {
    const free = await setup(false);
    const freeDeps = engineDeps(db, free.source, {
      reserveFreeEmbedBytes: freeEmbedBudget(db, 1e6),
    });
    await expect(
      runSyncSlice(freeDeps, {
        organizationId: free.org,
        libraryId: free.lib.id,
        trigger: "manual",
      }),
    ).resolves.toMatchObject({ outcome: "succeeded" });

    const paid = await setup(true);
    let asked = false;
    const paidDeps = engineDeps(db, paid.source, {
      reserveFreeEmbedBytes: async () => {
        asked = true;
        return { allowed: false, resumeAt: new Date() };
      },
    });
    await expect(
      runSyncSlice(paidDeps, {
        organizationId: paid.org,
        libraryId: paid.lib.id,
        trigger: "manual",
      }),
    ).resolves.toMatchObject({ outcome: "succeeded" });
    expect(asked).toBe(false);
  });
});

describe("free-plan queue", () => {
  it("routes free-plan syncs to TASKS_QUEUE_FREE and keeps the plan out of the task", async () => {
    const tasks: Array<{ url: string; body: Record<string, unknown> }> = [];
    const jobs = (freeQueue: string | null) =>
      createJobs({
        config: {
          worker: {
            url: "https://worker.example",
            sharedSecret: null,
            oidcAudience: "https://worker.example",
            sliceBudgetMs: 900_000,
          },
          cloudTasks: {
            project: "p",
            location: "us-central1",
            queue: "sync-jobs",
            freeQueue,
            serviceAccount: "sa",
          },
        },
        getAccessToken: async () => "t",
        fetch: async (url, init) => {
          tasks.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
          return new Response("{}");
        },
      });
    const job = { organizationId: "o", libraryId: "l", trigger: "manual" as const };
    await jobs("sync-jobs-free").enqueueSync({ ...job, plan: "free" });
    await jobs("sync-jobs-free").enqueueSync({ ...job, plan: "paid" });
    await jobs(null).enqueueSync({ ...job, plan: "free" });
    expect(tasks.map((t) => t.url.split("/queues/")[1])).toEqual([
      "sync-jobs-free/tasks",
      "sync-jobs/tasks",
      "sync-jobs/tasks",
    ]);
    const payload = JSON.parse(
      Buffer.from(
        ((tasks[0]!.body.task as Record<string, unknown>).httpRequest as { body: string }).body,
        "base64",
      ).toString(),
    ) as Record<string, unknown>;
    expect(payload).toEqual(job);
  });
});
