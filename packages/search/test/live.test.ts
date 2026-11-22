/**
 * Live suite against the real turbopuffer and Voyage APIs. Skipped unless
 * SHOKO_LIVE_TESTS=1. Needs TURBOPUFFER_API_KEY and VOYAGE_API_KEY (or VOYAGEAI_API_KEY);
 * TURBOPUFFER_REGION defaults to gcp-us-central1 (D12).
 *
 *   SHOKO_LIVE_TESTS=1 pnpm vitest run packages/search/test/live.test.ts
 *
 * SHOKO_LIVE_REPORT=<file> writes timings and billed bytes as JSON.
 *
 * Every namespace it creates is `dev_lib_test-<random>` (I5: never production's `lib_`) and is
 * deleted in afterAll; the last
 * test lists the `dev_lib_test-` prefix to prove nothing is left behind.
 */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import Turbopuffer from "@turbopuffer/turbopuffer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CHUNK_SCHEMA,
  createLibraryIndex,
  createSearchService,
  createTurbopufferClient,
  createVoyageEmbedder,
  namespaceForLibrary,
  searchLibraries,
  type Embedder,
  type LibraryIndex,
  type SearchService,
  type WriteReport,
} from "../src/index";
import { FIXTURE } from "./fixtures/corpus";

const LIVE = process.env.SHOKO_LIVE_TESTS === "1";
const apiKey = process.env.TURBOPUFFER_API_KEY ?? "";
const voyageKey = process.env.VOYAGE_API_KEY || process.env.VOYAGEAI_API_KEY || "";
const region = process.env.TURBOPUFFER_REGION || "gcp-us-central1";
const spec = { provider: "voyage" as const, model: "voyage-4-lite", dimensions: 512 };

const LIB = `test-${randomBytes(6).toString("hex")}`;
const LIB2 = `test-${randomBytes(6).toString("hex")}`;
const PROBE = `test-${randomBytes(6).toString("hex")}`;
const PREFIX = "dev_lib_";

const timings: Record<string, number[]> = {};
async function timed<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const t = performance.now();
  try {
    return await fn();
  } finally {
    (timings[name] ??= []).push(Math.round(performance.now() - t));
  }
}

/**
 * The Voyage account has no payment method yet, which caps it at 3 requests and 10K
 * tokens per minute (observed 429 body, 2026-11-22). Space embedding calls so the suite
 * passes under that cap; set VOYAGE_MIN_INTERVAL_MS=0 once the standard limits apply.
 */
const minInterval = Number(process.env.VOYAGE_MIN_INTERVAL_MS ?? 21_000);
let lastEmbed = 0;
const paceWaits: number[] = [];
async function pace() {
  const wait = lastEmbed + minInterval - Date.now();
  if (wait > 0) {
    paceWaits.push(wait);
    await new Promise((r) => setTimeout(r, wait));
  }
  lastEmbed = Date.now();
}

describe.skipIf(!LIVE)("live turbopuffer + Voyage", { timeout: 240_000 }, () => {
  let raw: Turbopuffer;
  let embedder: Embedder;
  let index: LibraryIndex;
  let search: SearchService;
  const writes: WriteReport[] = [];
  let embedTokens = 0;

  beforeAll(async () => {
    if (!apiKey || !voyageKey)
      throw new Error("TURBOPUFFER_API_KEY and VOYAGE_API_KEY are required");
    raw = new Turbopuffer({ apiKey, region });
    const client = createTurbopufferClient({ apiKey, region });
    const voyage = createVoyageEmbedder({ apiKey: voyageKey, model: spec.model, dimensions: 512 });
    embedder = {
      ...voyage,
      embed: async (texts, kind) => {
        embedTokens += texts.reduce((n, t) => n + Math.ceil(t.length / 4), 0);
        await pace();
        return voyage.embed(texts, kind);
      },
    };
    index = createLibraryIndex({
      client,
      embedder,
      namespacePrefix: PREFIX,
      onWrite: (r) => writes.push(r),
    });
    search = createSearchService({ client, namespacePrefix: PREFIX, embedderFor: () => embedder });
    await timed("index fixture", () => index.upsertDocuments(LIB, FIXTURE));
  }, 180_000);

  afterAll(async () => {
    for (const lib of [LIB, LIB2, PROBE]) await index?.deleteLibrary(lib);
    const raw = writes.reduce((n, w) => n + w.contentBytes, 0);
    const billed = writes.reduce((n, w) => n + (w.billableBytes ?? 0), 0);
    const report = JSON.stringify(
      {
        region,
        documents: FIXTURE.length,
        rawContentBytes: raw,
        billableBytesWritten: billed,
        writes: writes.map(({ documents, rows, contentBytes, billableBytes, ms }) => ({
          documents,
          rows,
          contentBytes,
          billableBytes,
          ms,
        })),
        approxEmbeddingTokens: embedTokens,
        // Includes time spent waiting for the Voyage 3 RPM pacing (paceWaitsMs).
        timingsMs: timings,
        paceWaitsMs: paceWaits,
      },
      null,
      2,
    );
    console.log(report);
    if (process.env.SHOKO_LIVE_REPORT) writeFileSync(process.env.SHOKO_LIVE_REPORT, report);
  }, 60_000);

  it("indexed every document", async () => {
    const stats = await search.stats(LIB);
    expect(stats.documents).toBe(FIXTURE.length);
    expect(writes.length).toBeGreaterThan(0);
  });

  it("glob: recursive, top-level, braces and case-insensitive", async () => {
    const md = await timed("glob", () => search.glob(LIB, "**/*.md"));
    expect(md.entries.map((e) => e.path)).toContain("docs/runbooks/database-failover.md");
    expect(md.entries.map((e) => e.path)).toContain("README.md");
    // turbopuffer: `*` DOES cross `/` (unlike shell globs), so `*.md` is recursive.
    const top = await search.glob(LIB, "*.md");
    expect(top.entries.map((e) => e.path)).toEqual(
      md.entries.map((e) => e.path).filter((p) => p.endsWith(".md")),
    );
    expect(top.entries.map((e) => e.path)).toContain("docs/onboarding.md");
    const handlers = await search.glob(LIB, "src/handlers/handler{1,2}.ts");
    expect(handlers.entries.map((e) => e.path)).toEqual([
      "src/handlers/handler1.ts",
      "src/handlers/handler2.ts",
    ]);
    const ci = await search.glob(LIB, "notes/*.md", { ignoreCase: true });
    expect(ci.entries.map((e) => e.path)).toContain("notes/Ideas.MD");
    const page = await search.glob(LIB, "**", { limit: 10 });
    expect(page.entries).toHaveLength(10);
    const page2 = await search.glob(LIB, "**", { limit: 100, cursor: page.nextCursor });
    expect(page.entries.length + page2.entries.length).toBe(FIXTURE.length);
    expect(page2.nextCursor).toBeNull();
  });

  it("grep: exact line numbers across chunks, ^ anchors, ignore case, glob filter", async () => {
    const marker = await timed("grep", () => search.grep(LIB, "Unicorn Overflow"));
    expect(marker.matches.map((m) => [m.path, m.line])).toEqual([["CHANGELOG.md", 137]]);

    const anchored = await timed("grep", () =>
      search.grep(LIB, "^export async function handle[0-9]"),
    );
    expect(anchored.matches).toHaveLength(8);
    expect(anchored.matches.every((m) => m.line === 4)).toBe(true);

    const notAnchored = await search.grep(LIB, "^async function");
    expect(notAnchored.matches).toHaveLength(0);

    const todo = await timed("grep", () => search.grep(LIB, "todo", { ignoreCase: true }));
    expect(todo.matches.map((m) => `${m.path}:${m.line}`).sort()).toEqual([
      "jobs/ingest_invoices.py:9",
      "src/lib/rate-limit.ts:3",
    ]);
    expect((await search.grep(LIB, "todo")).matches).toHaveLength(0);

    const scoped = await search.grep(LIB, "TODO", { glob: "src/**" });
    expect(scoped.matches.map((m) => m.path)).toEqual(["src/lib/rate-limit.ts"]);

    const crlf = await search.grep(LIB, "^second line with CRLF$");
    expect(crlf.matches.map((m) => [m.path, m.line])).toEqual([["src/windows.txt", 2]]);

    const ctx = await search.grep(LIB, "Unicorn Overflow", { context: 2 });
    expect(ctx.matches[0]!.before.map((l) => l.line)).toEqual([135, 136]);
    expect(ctx.matches[0]!.after.map((l) => l.line)).toEqual([138, 139]);
  });

  it("keyword search", async () => {
    const hits = await timed("keyword", () =>
      search.search(LIB, "pg_ctl promote replica", { mode: "keyword" }),
    );
    expect(hits[0]!.path).toBe("docs/runbooks/database-failover.md");
    expect(hits[0]!.score).toBeGreaterThan(0);
  });

  it("semantic search finds a paraphrase", async () => {
    const hits = await timed("semantic", () =>
      search.search(LIB, "what should I do when our main SQL server crashes?", {
        mode: "semantic",
        embedding: spec,
        limit: 3,
      }),
    );
    expect(hits.map((h) => h.path)).toContain("docs/runbooks/database-failover.md");
    const books = await search.search(LIB, "can the company pay for books I buy?", {
      mode: "semantic",
      embedding: spec,
      limit: 3,
    });
    expect(books.map((h) => h.path)).toContain("docs/onboarding.md");
  });

  it("hybrid search", async () => {
    const hits = await timed("hybrid", () =>
      search.search(LIB, "exponential backoff with jitter", {
        mode: "hybrid",
        embedding: spec,
        limit: 5,
      }),
    );
    expect(hits[0]!.path).toBe("src/lib/retry.ts");
    expect(hits[0]!.score).toBeGreaterThan(0);
    const scoped = await search.search(LIB, "backoff", {
      mode: "hybrid",
      embedding: spec,
      glob: "docs/**",
    });
    expect(scoped.every((h) => h.path.startsWith("docs/"))).toBe(true);
  });

  it("read: whole documents, ranges across chunks, past the end, empty", async () => {
    const whole = await timed("read", () => search.read(LIB, "src/lib/retry.ts"));
    expect(whole!.lines.join("\n") + "\n").toBe(
      FIXTURE.find((d) => d.path === "src/lib/retry.ts")!.content,
    );
    const range = await timed("read", () =>
      search.read(LIB, "CHANGELOG.md", { startLine: 130, endLine: 140 }),
    );
    expect(range).toMatchObject({ startLine: 130, endLine: 140, lineCount: 220, nextLine: null });
    expect(range!.lines[7]).toContain("Unicorn Overflow");
    const capped = await search.read(LIB, "CHANGELOG.md", { maxLines: 50 });
    expect(capped).toMatchObject({ endLine: 50, nextLine: 51 });
    expect(await search.read(LIB, "src/empty.ts")).toMatchObject({ lines: [], lineCount: 0 });
    expect(await search.read(LIB, "nope.md")).toBeNull();
    const crlf = await search.read(LIB, "src/windows.txt");
    expect(crlf!.lines).toEqual(["first line", "second line with CRLF", "third"]);
  });

  it("multi-library search attributes hits", async () => {
    await index.upsertDocuments(LIB2, [
      {
        sourceId: "x",
        path: "faq.md",
        content: "# FAQ\n\nIf the primary database crashes, follow the failover runbook.\n",
      },
    ]);
    const res = await searchLibraries(
      search,
      [
        { id: LIB, embedding: spec },
        { id: LIB2, embedding: spec },
      ],
      "database crashed",
      { mode: "hybrid", limit: 4 },
    );
    expect(res.failures).toEqual([]);
    expect(new Set(res.hits.map((h) => h.library.id))).toEqual(new Set([LIB, LIB2]));
  });

  it("probe: delete_by_filter and upsert in one write apply delete first", async () => {
    const ns = raw.namespace(namespaceForLibrary(PROBE, PREFIX));
    const row = (id: string, chunk: number, content: string) => ({
      id,
      doc_id: "d",
      path: "p.md",
      chunk,
      start_line: 1,
      end_line: 1,
      line_count: 1,
      content,
      content_hash: "h",
      vector: Array.from({ length: 512 }, (_, i) => (i === chunk ? 1 : 0)),
    });
    await ns.write({
      upsert_rows: [row("d:0", 0, "old zero"), row("d:1", 1, "old one"), row("d:2", 2, "old two")],
      distance_metric: "cosine_distance",
      schema: CHUNK_SCHEMA,
    });
    // Replace with ONE chunk using a filter that matches every old row, including d:0.
    const res = await ns.write({
      delete_by_filter: ["doc_id", "Eq", "d"],
      upsert_rows: [row("d:0", 0, "new zero")],
      schema: CHUNK_SCHEMA,
    });
    const after = await ns.query({
      filters: ["doc_id", "Eq", "d"],
      rank_by: ["chunk", "asc"],
      limit: 10,
      include_attributes: ["content"],
    });
    console.log(
      "probe write result",
      JSON.stringify({ rows_deleted: res.rows_deleted, rows_upserted: res.rows_upserted }),
    );
    // If upserts ran first, the filter would have deleted the new d:0 as well.
    expect(after.rows?.map((r) => r.content)).toEqual(["new zero"]);
  });

  it("update: old content is gone, new content is found", async () => {
    const path = "docs/runbooks/database-failover.md";
    const res = await timed("update 1 doc", () =>
      index.upsertDocuments(LIB, [
        {
          ...FIXTURE.find((d) => d.path === path)!,
          content: "# Database failover\n\nCall the vendor hotline.\n",
        },
      ]),
    );
    expect(res[0]!.chunkCount).toBe(1);
    expect((await search.grep(LIB, "pg_ctl promote")).matches).toEqual([]);
    expect((await search.grep(LIB, "vendor hotline")).matches.map((m) => [m.path, m.line])).toEqual(
      [[path, 3]],
    );
    const kw = await search.search(LIB, "pg_ctl promote", { mode: "keyword" });
    expect(kw.map((h) => h.path)).not.toContain(path);
    expect((await search.read(LIB, path))!.lineCount).toBe(3);
  });

  it("delete documents", async () => {
    await timed("delete 1 doc", () => index.deleteDocuments(LIB, ["fixture:CHANGELOG.md"]));
    expect((await search.glob(LIB, "CHANGELOG.md")).entries).toEqual([]);
    expect((await search.grep(LIB, "Unicorn Overflow")).matches).toEqual([]);
    expect(await search.read(LIB, "CHANGELOG.md")).toBeNull();
  });

  it("delete library, then nothing with the test prefix remains", async () => {
    for (const lib of [LIB, LIB2, PROBE]) await index.deleteLibrary(lib);
    expect((await search.glob(LIB, "**")).entries).toEqual([]);
    const left: string[] = [];
    for await (const ns of raw.namespaces({ prefix: `${PREFIX}test-` })) left.push(ns.id);
    for await (const ns of raw.namespaces({ prefix: "shoko-test-" })) left.push(ns.id);
    expect(left.filter((id) => [LIB, LIB2, PROBE].some((l) => id.endsWith(l)))).toEqual([]);
    console.log("test namespaces remaining (all prefixes):", JSON.stringify(left));
  });
});
