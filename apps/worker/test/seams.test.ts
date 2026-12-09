/**
 * Seams between the sync engine and @shoko/search that only show up once both are real:
 * the index's validation and dedupe rules, hash/bytes agreement, the embedding model
 * recorded per library (D13), and the embedding provider's rate limit.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Connector, SourceDocument } from "@shoko/connectors";
import { createLogger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import {
  contentBytes,
  contentHash,
  createFakeEmbedder,
  createLibraryIndex,
  EmbeddingRateLimitedError,
  type IndexableDocument,
  type IndexedDocumentResult,
  type LibraryIndex,
} from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import { parseConfig } from "@shoko/config";
import { createJobs } from "@shoko/jobs";
import { syncBatchBytes } from "../src/app";
import { runSyncSlice, type SyncRequest } from "../src/sync/engine";
import { MemoryLibraryIndex } from "../src/memory-index";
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

const req = (lib: { id: string; organizationId: string }): SyncRequest => ({
  organizationId: lib.organizationId,
  libraryId: lib.id,
  trigger: "manual",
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

/** The real turbopuffer-backed index over the in-memory turbopuffer, recording results. */
function realIndex() {
  const client = createMemoryTurbopuffer();
  const inner = createLibraryIndex({ client, embedder: createFakeEmbedder() });
  const results: IndexedDocumentResult[] = [];
  const index: LibraryIndex = {
    async upsertDocuments(libraryId, documents) {
      const out = await inner.upsertDocuments(libraryId, documents);
      results.push(...out);
      return out;
    },
    deleteDocuments: (l, ids) => inner.deleteDocuments(l, ids),
    deleteLibrary: (l) => inner.deleteLibrary(l),
    libraryExists: (l) => inner.libraryExists(l),
  };
  return { index, client, results };
}

describe("sync engine against the real search index", () => {
  it("skips and counts documents the index would refuse instead of failing the run", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 10;
    source.put("good", "fine content");
    source.put("empty-path", "content", "v1", "");
    source.put("long-path", "content", "v1", `${"secret-customer-dir/".repeat(210)}x.md`);
    const { index } = realIndex();
    const lines: string[] = [];
    const deps = engineDeps(db, source, {
      index,
      logger: createLogger("worker", "warn", {}, (l) => lines.push(l)),
    });

    expect((await runSyncSlice(deps, req(lib))).outcome).toBe("succeeded");
    expect([...(await manifest(lib.id)).keys()]).toEqual(["good"]);
    const [run] = await db
      .select()
      .from(schema.syncRuns)
      .where(eq(schema.syncRuns.libraryId, lib.id));
    expect(run).toMatchObject({ documentsAdded: 1, documentsSkipped: 2 });
    expect((await library(lib.id)).status).toBe("ready");
    // The log names the skipped documents by hash, never by path or source id (I-2).
    const skipped = lines.map((l) => JSON.parse(l)).filter((l) => l.message === "document skipped");
    expect(skipped).toHaveLength(2);
    expect(skipped[0]).toMatchObject({ pathHash: expect.stringMatching(/^[0-9a-f]{16}$/) });
    expect(lines.join("\n")).not.toMatch(/secret-customer-dir|long-path|empty-path/);
  });

  it("sends each source id once per upsert when a connector yields it twice", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "first");
    const base = source.connector();
    const twice: Connector = {
      ...base,
      async *fetchMany(ctx, refs) {
        for (const ref of refs) {
          const doc = (await base.fetch(ctx, ref)) as SourceDocument;
          yield { ref, document: { ...doc, content: "older" } };
          yield { ref, document: { ...doc, content: "newest" } };
        }
      },
    };
    const { index, results } = realIndex();
    const deps = engineDeps(db, source, { index, connectorFor: () => twice });

    expect((await runSyncSlice(deps, req(lib))).outcome).toBe("succeeded");
    expect(results.map((r) => r.sourceId)).toEqual(["a"]);
    expect((await manifest(lib.id)).get("a")!.contentHash).toBe(contentHash("newest"));
  });

  it("records the same hash and bytes as the index returns (UTF-8 of the content as given)", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    const tricky = "﻿café ☕\r\nline two\r\n\uD800 lone surrogate\n";
    source.put("t", tricky);
    const { index, results } = realIndex();
    const deps = engineDeps(db, source, { index });
    await runSyncSlice(deps, req(lib));
    const row = (await manifest(lib.id)).get("t")!;
    expect(results).toHaveLength(1);
    expect(row.contentHash).toBe(results[0]!.contentHash);
    expect(row.bytes).toBe(results[0]!.bytes);
    expect(row.contentHash).toBe(contentHash(tricky));
    expect(row.bytes).toBe(contentBytes(tricky));
    expect((await library(lib.id)).storedBytes).toBe(contentBytes(tricky));

    // Unchanged content compares equal on the next run: nothing is re-indexed.
    source.put("t", tricky, "v2");
    await runSyncSlice(deps, req(lib));
    expect(results).toHaveLength(1);
  });
});

describe("embedding model recorded per library (D13)", () => {
  const fake = { provider: "fake" as const, model: "fake", dimensions: 512 };

  it("stamps a library with the model actually used at its first index", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org, {
      embeddingProvider: "voyage",
      embeddingModel: "voyage-4-lite",
    });
    const source = new FakeSource();
    source.put("a", "x");
    const deps = engineDeps(db, source, {
      embedding: { current: fake, canEmbed: () => false },
    });
    expect((await runSyncSlice(deps, req(lib))).outcome).toBe("succeeded");
    expect(await library(lib.id)).toMatchObject({
      embeddingProvider: "fake",
      embeddingModel: "fake",
      status: "ready",
    });
    // The namespace was cleared before the first write, so no stale vectors remain.
    expect(deps.index.calls[0]).toMatchObject({ op: "deleteLibrary" });
  });

  it("refuses to sync an indexed library whose model this deployment cannot produce", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "x");
    const index = new MemoryLibraryIndex();
    await runSyncSlice(engineDeps(db, source, { index }), req(lib)); // indexed with fake
    source.put("a", "changed", "v2");
    const voyage = { provider: "voyage" as const, model: "voyage-4-lite", dimensions: 512 };
    const deps = engineDeps(db, source, {
      index,
      embedding: { current: voyage, canEmbed: (s) => s.provider === "voyage" },
    });
    const outcome = await runSyncSlice(deps, req(lib));
    expect(outcome).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(
        /indexed with fake embeddings.*Keyword search and grep still work/,
      ),
    });
    expect(await library(lib.id)).toMatchObject({ embeddingProvider: "fake", status: "error" });
    expect(index.documents(lib.id)[0]!.content).toBe("x"); // old content untouched

    // If the deployment can still embed with the recorded model, it keeps using it.
    const ok = engineDeps(db, source, {
      index,
      embedding: { current: voyage, canEmbed: () => true },
    });
    expect((await runSyncSlice(ok, req(lib))).outcome).toBe("succeeded");
    expect((await library(lib.id)).embeddingProvider).toBe("fake");
  });
});

describe("embedding rate limit", () => {
  /** An index whose embedder is rate limited for batches of more than `maxDocs`. */
  class LimitedIndex extends MemoryLibraryIndex {
    constructor(public maxDocs: number) {
      super();
    }
    override async upsertDocuments(libraryId: string, documents: IndexableDocument[]) {
      if (documents.some((d) => d.content.startsWith("HUGE")) || documents.length > this.maxDocs) {
        this.calls.push({ op: "upsert", libraryId, ids: [] });
        throw new EmbeddingRateLimitedError("Voyage embeddings is rate limited", 30_000);
      }
      return super.upsertDocuments(libraryId, documents);
    }
  }

  it("hands off with a delay, makes progress across slices, and never marks ready early", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 10;
    for (let i = 0; i < 5; i++) source.put(`d${i}`, `doc ${i}`);
    const index = new LimitedIndex(10);
    const clock = 1_000_000_000_000;
    const deps = engineDeps(db, source, { index, batchDocs: 2, now: () => clock });

    // First batch of 2 goes through, then the provider pushes back.
    index.maxDocs = 2;
    let calls = 0;
    const original = index.upsertDocuments.bind(index);
    index.upsertDocuments = async (l, docs) => {
      calls++;
      if (calls === 2) throw new EmbeddingRateLimitedError("rate limited", 30_000);
      return original(l, docs);
    };
    const first = await runSyncSlice(deps, req(lib));
    expect(first).toMatchObject({ outcome: "continued", nextSlice: 2 });
    expect((first as { notBefore?: string }).notBefore).toBe(
      new Date(clock + 30_000).toISOString(),
    );
    expect(deps.jobs[0]).toMatchObject({
      slice: 2,
      notBefore: new Date(clock + 30_000).toISOString(),
    });
    expect((await manifest(lib.id)).size).toBe(2); // progress recorded
    expect((await library(lib.id)).status).toBe("syncing");

    const second = await runSyncSlice(deps, deps.jobs.shift()!);
    expect(second.outcome).toBe("succeeded");
    expect((await manifest(lib.id)).size).toBe(5);
    expect((await library(lib.id)).status).toBe("ready");
  });

  it("defers one document too large to embed under the limit and ends failed, not ready", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 10;
    source.put("a", "small a");
    source.put("big", "HUGE document");
    source.put("c", "small c");
    const index = new LimitedIndex(1);
    const deps = engineDeps(db, source, { index, batchDocs: 1 });

    const outcome = await runSyncSlice(deps, req(lib));
    expect(outcome).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(/1 document was not indexed because the embedding service/),
    });
    expect([...(await manifest(lib.id)).keys()].sort()).toEqual(["a", "c"]);
    expect(await library(lib.id)).toMatchObject({ status: "error", documentCount: 2 });
  });

  // Production, 2026-11-22: under Voyage's 10K tokens a minute, a public repository's first
  // batch (small files plus a 40 KB SVG) was rate limited in every slice, and every next
  // slice built the same batch again: nothing was ever indexed.
  it("shrinks a batch the limit never takes instead of retrying it forever", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.pageSize = 20;
    for (const id of ["a", "b", "c", "d"]) source.put(id, `small ${id}`);
    source.put("d.svg", "HUGE path data");
    for (const id of ["e", "f", "g", "h", "i", "j", "k", "l", "m"]) source.put(id, `small ${id}`);
    // Any batch holding the big document is refused, also the big one alone.
    const index = new LimitedIndex(100);
    const deps = engineDeps(db, source, { index, batchDocs: 8 });

    const outcomes: string[] = [];
    const sizes: number[] = [];
    const upsert = index.upsertDocuments.bind(index);
    index.upsertDocuments = async (l, docs) => {
      sizes.push(docs.length);
      return upsert(l, docs);
    };
    let job: SyncRequest | undefined = req(lib);
    for (let slice = 0; job && slice < 10; slice++) {
      const outcome = await runSyncSlice(deps, job);
      outcomes.push(outcome.outcome);
      job = outcome.outcome === "continued" ? deps.jobs.shift() : undefined;
    }
    expect(outcomes.at(-1)).toBe("failed");
    expect(outcomes.length).toBeLessThanOrEqual(6);
    expect([...(await manifest(lib.id)).keys()].sort()).toEqual(
      ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m"].sort(),
    );
    expect(await library(lib.id)).toMatchObject({ status: "error", documentCount: 13 });
    // Halved down to the big document alone (deferred), then doubled again after it: the
    // last batch is the two documents left on the page.
    expect(sizes).toEqual([8, 4, 8, 4, 2, 1, 1, 2, 4, 2]);
  });
});

describe("deletion while syncing", () => {
  it("releases the lease at once when the library is marked deleting", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org);
    const source = new FakeSource();
    source.put("a", "x");
    source.onList = () =>
      db
        .update(schema.libraries)
        .set({ status: "deleting", deletionRequestedAt: new Date() })
        .where(eq(schema.libraries.id, lib.id));
    const deps = engineDeps(db, source);
    expect((await runSyncSlice(deps, req(lib))).outcome).toBe("gone");
    expect((await library(lib.id)).lockedUntil).toBeNull();
  });
});

describe("sizing and scheduling under the rate limit", () => {
  const env = {
    DATABASE_URL: "postgres://x@localhost/x",
    BETTER_AUTH_SECRET: "x".repeat(40),
    WORKER_SHARED_SECRET: "s".repeat(24),
  };

  it("sizes upsert batches to about one minute of the account's token budget", () => {
    expect(syncBatchBytes(parseConfig(env))).toBeNull();
    const capped = parseConfig({
      ...env,
      EMBEDDING_PROVIDER: "voyage",
      VOYAGE_API_KEY: "k",
      VOYAGE_REQUESTS_PER_MINUTE: "3",
      VOYAGE_TOKENS_PER_MINUTE: "10000",
    });
    // 10,000 tokens a minute, at most 2 estimated tokens sent per counted byte (#400).
    expect(syncBatchBytes(capped)).toBe(5_000);
    const requestsOnly = parseConfig({
      ...env,
      EMBEDDING_PROVIDER: "voyage",
      VOYAGE_API_KEY: "k",
      VOYAGE_REQUESTS_PER_MINUTE: "3",
    });
    expect(syncBatchBytes(requestsOnly)).toBe(450_000);
    expect(
      syncBatchBytes(parseConfig({ ...env, EMBEDDING_PROVIDER: "voyage", VOYAGE_API_KEY: "k" })),
    ).toBeNull();
  });

  it("schedules a delayed continuation in Cloud Tasks", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const jobs = createJobs({
      config: {
        worker: {
          url: "https://worker.example",
          sharedSecret: null,
          oidcAudience: "https://worker.example",
          sliceBudgetMs: 900_000,
        },
        cloudTasks: { project: "p", location: "us-central1", queue: "q", serviceAccount: "sa" },
      },
      getAccessToken: async () => "t",
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response("{}");
      },
    });
    const notBefore = "2026-11-22T10:00:30.000Z";
    await jobs.enqueueSync({
      organizationId: "o",
      libraryId: "l",
      trigger: "manual",
      syncRunId: "r",
      slice: 2,
      notBefore,
    });
    expect((bodies[0]!.task as Record<string, unknown>).scheduleTime).toBe(notBefore);
  });
});

describe("tick", () => {
  it("re-sends a deletion that did not finish, once the lease is free", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org, {
      status: "deleting",
      deletionRequestedAt: new Date(Date.now() - 11 * 60_000),
    });
    const fresh = await makeLibrary(db, org, {
      status: "deleting",
      deletionRequestedAt: new Date(),
    });
    const sent: string[] = [];
    const result = await runTick({
      db,
      logger: silentLogger,
      enqueue: async () => {},
      enqueueDeletion: async (job) => void sent.push(job.libraryId),
      sliceBudgetMs: 900_000,
    });
    expect(result.deletionsRetried).toBe(1);
    expect(sent).toEqual([lib.id]);
    expect(sent).not.toContain(fresh.id);
  });
});
