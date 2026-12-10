/**
 * LibraryIndex + SearchService against the in-memory turbopuffer and the fake embedder.
 * The live suite (live.test.ts) repeats the important cases against the real services.
 */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createFakeEmbedder,
  createLibraryIndex,
  createSearchService,
  embedderResolver,
  fanOut,
  PatternError,
  rowId,
  searchLibraries,
  SearchUnavailableError,
  type IndexableDocument,
  type SearchService,
  type WriteReport,
} from "../src/index";
import { createMemoryTurbopuffer, type MemoryTurbopuffer } from "../src/testing";

const LIB = "test-lib-1";
const fakeSpec = { provider: "fake" as const, model: "fake", dimensions: 512 };

let tp: MemoryTurbopuffer;
let reports: WriteReport[];
let search: SearchService;

const index = () =>
  createLibraryIndex({
    client: tp,
    embedder: createFakeEmbedder(),
    onWrite: (r) => reports.push(r),
  });

const corpus: IndexableDocument[] = [
  {
    sourceId: "a",
    path: "src/server.ts",
    title: "server.ts",
    url: "https://example.test/src/server.ts",
    content: [
      "import { serve } from 'node:http';",
      "",
      "export function startServer(port: number) {",
      "  // TODO: graceful shutdown",
      "  return serve(port);",
      "}",
      "",
    ].join("\n"),
  },
  {
    sourceId: "b",
    path: "docs/setup.md",
    title: "Setup guide",
    content: "# Setup\n\nInstall with pnpm.\nThen run the server on port 3000.\n",
  },
  {
    sourceId: "c",
    path: "docs/big.md",
    title: "Big",
    content: Array.from({ length: 600 }, (_, i) =>
      i === 450 ? "needle in a haystack" : `filler line ${i + 1}`,
    ).join("\n"),
  },
];

beforeEach(async () => {
  tp = createMemoryTurbopuffer();
  reports = [];
  search = createSearchService({
    client: tp,
    embedderFor: embedderResolver({ provider: "fake", model: "fake", dimensions: 512 }),
  });
  await index().upsertDocuments(LIB, corpus);
});

describe("LibraryIndex", () => {
  it("returns hash, bytes and chunk count per document", async () => {
    const [res] = await index().upsertDocuments(LIB, [
      { sourceId: "x", path: "x.txt", content: "héllo\n" },
    ]);
    expect(res).toEqual({
      sourceId: "x",
      contentHash: createHash("sha256").update("héllo\n", "utf8").digest("hex"),
      bytes: 7,
      chunkCount: 1,
    });
  });

  it("writes D12 rows with the schema and deterministic ids", () => {
    const write = tp.calls.find((c) => c.op === "write")!;
    const params = write.params as {
      schema: Record<string, unknown>;
      upsert_rows: Array<Record<string, unknown>>;
    };
    expect(write.namespace).toBe(`lib_${LIB}`);
    expect(params.schema.path).toEqual({ type: "string", glob: true, filterable: true });
    expect(params.schema.content).toMatchObject({
      regex: true,
      full_text_search: true,
      filterable: false,
    });
    const row = params.upsert_rows.find((r) => r.doc_id === "a")!;
    expect(row).toMatchObject({
      id: rowId("a", 0),
      path: "src/server.ts",
      chunk: 0,
      start_line: 1,
      end_line: 6,
      line_count: 6,
    });
    expect((row.vector as number[]).length).toBe(512);
    expect(reports[0]).toMatchObject({ documents: 3 });
  });

  it("replacing a document removes old content and surplus chunks", async () => {
    const before = tp.store.get(`lib_${LIB}`)!.rows.size;
    const [res] = await index().upsertDocuments(LIB, [
      { sourceId: "c", path: "docs/big.md", content: "now short\n" },
    ]);
    expect(res!.chunkCount).toBe(1);
    const rows = [...tp.store.get(`lib_${LIB}`)!.rows.values()].filter((r) => r.doc_id === "c");
    expect(rows).toHaveLength(1);
    expect(tp.store.get(`lib_${LIB}`)!.rows.size).toBeLessThan(before);
    expect((await search.grep(LIB, "needle")).matches).toEqual([]);
    expect((await search.grep(LIB, "now short")).matches).toHaveLength(1);
  });

  it("dedupes a sourceId repeated in one call (last wins)", async () => {
    const res = await index().upsertDocuments(LIB, [
      { sourceId: "d", path: "d.md", content: "one" },
      { sourceId: "d", path: "d.md", content: "two" },
    ]);
    expect(res).toHaveLength(1);
    expect((await search.read(LIB, "d.md"))!.lines).toEqual(["two"]);
  });

  it("splits large upserts into several requests, keeping each document in one", async () => {
    const docs = Array.from({ length: 30 }, (_, i) => ({
      sourceId: `bulk-${i}`,
      path: `bulk/${i}.txt`,
      content: `${"lorem ipsum ".repeat(400)}\n`.repeat(3),
    }));
    reports = [];
    const small = createLibraryIndex({
      client: tp,
      embedder: createFakeEmbedder(),
      maxRequestBytes: 200_000,
      onWrite: (r) => reports.push(r),
    });
    await small.upsertDocuments(LIB, docs);
    expect(reports.length).toBeGreaterThan(1);
    expect(reports.reduce((n, r) => n + r.documents, 0)).toBe(30);
  });

  it("reports the documents a request embedded, even when a later request fails", async () => {
    const docs = Array.from({ length: 30 }, (_, i) => ({
      sourceId: `bulk-${i}`,
      path: `bulk/${i}.txt`,
      content: `${"lorem ipsum ".repeat(400)}\n`.repeat(3),
    }));
    const fake = createFakeEmbedder();
    let requests = 0;
    const failing = createLibraryIndex({
      client: tp,
      embedder: {
        ...fake,
        embed: async (texts, kind, onEmbedded) => {
          if (++requests > 1) throw new Error("provider down");
          return fake.embed(texts, kind, onEmbedded);
        },
      },
      maxRequestBytes: 200_000,
    });
    const embedded = new Set<string>();
    await expect(
      failing.upsertDocuments(LIB, docs, {
        onEmbedded: (ids) => ids.forEach((id) => embedded.add(id)),
      }),
    ).rejects.toThrow("provider down");
    // The first request's documents, each once, and none of the rest.
    expect(embedded.size).toBeGreaterThan(0);
    expect(embedded.size).toBeLessThan(30);
    expect(
      [...embedded].every((id) => docs.slice(0, embedded.size).some((d) => d.sourceId === id)),
    ).toBe(true);
  });

  it("deletes documents and libraries, tolerating missing ones", async () => {
    await index().deleteDocuments(LIB, ["a", "nope"]);
    expect((await search.glob(LIB, "**")).entries.map((e) => e.path)).toEqual([
      "docs/big.md",
      "docs/setup.md",
    ]);
    expect(await index().libraryExists(LIB)).toBe(true);
    await index().deleteLibrary(LIB);
    expect(tp.store.has(`lib_${LIB}`)).toBe(false);
    expect(await index().libraryExists(LIB)).toBe(false);
    await index().deleteLibrary(LIB);
    await index().deleteDocuments(LIB, ["a"]);
    expect((await search.glob(LIB, "**")).entries).toEqual([]);
  });

  it("rejects a document without a path", async () => {
    await expect(
      index().upsertDocuments(LIB, [{ sourceId: "z", path: "", content: "" }]),
    ).rejects.toThrow(/path/);
  });
});

describe("glob", () => {
  it("lists one entry per document, sorted, with paging", async () => {
    const page1 = await search.glob(LIB, "**", { limit: 2 });
    expect(page1.entries.map((e) => e.path)).toEqual(["docs/big.md", "docs/setup.md"]);
    expect(page1.nextCursor).toBe("docs/setup.md");
    const page2 = await search.glob(LIB, "**", { limit: 2, cursor: page1.nextCursor });
    expect(page2.entries.map((e) => e.path)).toEqual(["src/server.ts"]);
    expect(page2.nextCursor).toBeNull();
    expect(page2.entries[0]).toMatchObject({ title: "server.ts", lineCount: 6 });
  });

  it("supports case-insensitive globs", async () => {
    expect((await search.glob(LIB, "DOCS/*.md", { ignoreCase: true })).entries).toHaveLength(2);
    expect((await search.glob(LIB, "DOCS/*.md")).entries).toHaveLength(0);
  });
});

describe("grep", () => {
  it("reports exact 1-based line numbers, deep in a multi-chunk document", async () => {
    const { matches } = await search.grep(LIB, "needle");
    expect(matches).toEqual([
      { path: "docs/big.md", line: 451, text: "needle in a haystack", before: [], after: [] },
    ]);
  });

  it("anchors ^ per line and supports ignore case", async () => {
    expect((await search.grep(LIB, "^export function")).matches.map((m) => m.line)).toEqual([3]);
    expect((await search.grep(LIB, "^Install")).matches.map((m) => m.path)).toEqual([
      "docs/setup.md",
    ]);
    expect((await search.grep(LIB, "todo")).matches).toHaveLength(0);
    expect((await search.grep(LIB, "todo", { ignoreCase: true })).matches[0]).toMatchObject({
      path: "src/server.ts",
      line: 4,
    });
  });

  it("filters by path glob", async () => {
    const all = await search.grep(LIB, "server", { ignoreCase: true });
    expect(new Set(all.matches.map((m) => m.path))).toEqual(
      new Set(["docs/setup.md", "src/server.ts"]),
    );
    const docs = await search.grep(LIB, "server", { ignoreCase: true, glob: "docs/**" });
    expect(docs.matches.map((m) => m.path)).toEqual(["docs/setup.md"]);
  });

  it("adds context lines, including across chunk boundaries", async () => {
    const { matches } = await search.grep(LIB, "needle", { context: 2 });
    expect(matches[0]!.before).toEqual([
      { line: 449, text: "filler line 449" },
      { line: 450, text: "filler line 450" },
    ]);
    expect(matches[0]!.after.map((l) => l.line)).toEqual([452, 453]);

    // Find a chunk boundary in the big document and grep its first line.
    const rows = [...tp.store.get(`lib_${LIB}`)!.rows.values()]
      .filter((r) => r.doc_id === "c")
      .sort((a, b) => (a.chunk as number) - (b.chunk as number));
    const boundary = rows[1]!.start_line as number;
    const res = await search.grep(LIB, `^filler line ${boundary}$`, { context: 1 });
    expect(res.matches[0]!.before).toEqual([
      { line: boundary - 1, text: `filler line ${boundary - 1}` },
    ]);
  });

  it("caps matches and says so", async () => {
    const res = await search.grep(LIB, "^filler", { limit: 5 });
    expect(res.matches).toHaveLength(5);
    expect(res.truncated).toBe(true);
  });

  it("rejects unsupported patterns before querying", async () => {
    const calls = tp.calls.length;
    await expect(search.grep(LIB, "a(?=b)")).rejects.toThrow(PatternError);
    expect(tp.calls.length).toBe(calls);
  });

  it("returns nothing for a library that was never indexed", async () => {
    expect(await search.grep("test-never", "x")).toEqual({
      matches: [],
      truncated: false,
      stopped: false,
      busy: false,
      clippedLines: 0,
    });
  });
});

describe("search", () => {
  it("keyword search ranks the document that mentions the terms", async () => {
    const hits = await search.search(LIB, "graceful shutdown", { mode: "keyword" });
    expect(hits[0]).toMatchObject({ path: "src/server.ts", startLine: 1, endLine: 6 });
    expect(hits[0]!.snippet.some((l) => l.text.includes("graceful shutdown"))).toBe(true);
    expect(hits[0]!.snippet.find((l) => l.text.includes("graceful"))!.line).toBe(4);
  });

  it("shows the words that matched on a long line, not its first 200 characters (#489)", async () => {
    const pad = (n: number) => "Lorem ipsum dolor sit amet. ".repeat(n);
    const long = `**D10. Auth.** ${pad(10)}**Nobody owns an OAuth client** (issue #146). ${pad(100)}`;
    expect(long.length).toBeGreaterThan(2000); // the chunker cuts it; each piece reports line 3
    await index().upsertDocuments("test-lib-long", [
      { sourceId: "d", path: "kb/decisions.md", content: `# Decisions\n\n${long}\n` },
    ]);
    const hits = await search.search("test-lib-long", "decision: nobody owns an OAuth client", {
      mode: "keyword",
    });
    const line = hits[0]!.snippet.find((l) => l.line === 3)!;
    expect(line.text).toContain("Nobody owns an OAuth client");
    expect(line.text.startsWith("…")).toBe(true);
    expect(line.text.length).toBeLessThanOrEqual(202);
  });

  it("semantic search finds an exact-text chunk with the fake embedder", async () => {
    const hits = await search.search(LIB, "x", { mode: "semantic", embedding: fakeSpec, limit: 3 });
    expect(hits).toHaveLength(3);
    for (const h of hits) expect(h.score).toBeLessThanOrEqual(1);
  });

  it("hybrid search fuses keyword and vector results with RRF", async () => {
    const hits = await search.search(LIB, "pnpm install", { mode: "hybrid", embedding: fakeSpec });
    expect(hits[0]!.path).toBe("docs/setup.md");
    const mq = tp.calls.find((c) => c.op === "multiQuery")!.params as {
      rerank_by: unknown;
      queries: unknown[];
    };
    expect(mq.rerank_by).toEqual(["RRF"]);
    expect(mq.queries).toHaveLength(2);
  });

  it("searches several libraries, embedding once and attributing hits", async () => {
    await index().upsertDocuments("test-lib-2", [
      { sourceId: "q", path: "notes/pnpm.md", content: "pnpm install tips\n" },
    ]);
    let embeds = 0;
    const counting = createSearchService({
      client: tp,
      embedderFor: () => {
        const e = createFakeEmbedder();
        return { ...e, embed: (t, k) => ((embeds += 1), e.embed(t, k)) };
      },
    });
    const libs = [
      { id: LIB, name: "one", embedding: fakeSpec },
      { id: "test-lib-2", name: "two", embedding: fakeSpec },
    ];
    const res = await searchLibraries(counting, libs, "pnpm install", { mode: "hybrid", limit: 5 });
    expect(embeds).toBe(1);
    expect(res.failures).toEqual([]);
    expect(new Set(res.hits.slice(0, 2).map((h) => h.library.name))).toEqual(
      new Set(["one", "two"]),
    );
  });

  it("falls back to keyword for hybrid when a library's embedder is unavailable", async () => {
    const svc = createSearchService({
      client: tp,
      embedderFor: () => {
        throw new SearchUnavailableError("no embedder");
      },
    });
    const lib = {
      id: LIB,
      embedding: { provider: "voyage" as const, model: "voyage-4-lite", dimensions: 512 },
    };
    const res = await searchLibraries(svc, [lib], "pnpm", { mode: "hybrid" });
    expect(res.keywordOnly).toEqual([{ library: lib, error: expect.any(SearchUnavailableError) }]);
    expect(res.hits[0]!.path).toBe("docs/setup.md");
    const sem = await searchLibraries(svc, [lib], "pnpm", { mode: "semantic" });
    expect(sem.failures[0]!.error).toBeInstanceOf(SearchUnavailableError);
  });
});

describe("read", () => {
  it("reassembles a document with line numbers and paging", async () => {
    const r = await search.read(LIB, "docs/big.md", { startLine: 449, endLine: 452 });
    expect(r).toMatchObject({ startLine: 449, endLine: 452, lineCount: 600, nextLine: null });
    expect(r!.lines).toEqual([
      "filler line 449",
      "filler line 450",
      "needle in a haystack",
      "filler line 452",
    ]);

    const capped = await search.read(LIB, "docs/big.md", { maxLines: 100 });
    expect(capped).toMatchObject({ startLine: 1, endLine: 100, nextLine: 101 });
    const next = await search.read(LIB, "docs/big.md", { startLine: capped!.nextLine! });
    expect(next!.lines[0]).toBe("filler line 101");
  });

  it("reproduces the whole document exactly", async () => {
    const r = await search.read(LIB, "docs/big.md");
    expect(r!.lines.join("\n")).toBe(corpus[2]!.content);
  });

  it("handles past-the-end ranges, empty documents and unknown paths", async () => {
    const past = await search.read(LIB, "docs/setup.md", { startLine: 50 });
    expect(past).toMatchObject({ lines: [], lineCount: 4, nextLine: null });
    await index().upsertDocuments(LIB, [{ sourceId: "e", path: "empty.txt", content: "" }]);
    expect(await search.read(LIB, "empty.txt")).toMatchObject({ lines: [], lineCount: 0 });
    expect(await search.read(LIB, "missing.md")).toBeNull();
  });

  it("caps output by characters and clips huge lines", async () => {
    await index().upsertDocuments(LIB, [
      { sourceId: "h", path: "huge.txt", content: `${"q".repeat(10_000)}\nshort\n` },
    ]);
    const r = await search.read(LIB, "huge.txt");
    expect(r!.lines[0]!.length).toBeLessThan(2100);
    expect(r!.lines[0]!.endsWith("…")).toBe(true);
    expect(r!.lines[1]).toBe("short");
  });
});

describe("stats and fan-out", () => {
  it("counts documents", async () => {
    expect(await search.stats(LIB)).toMatchObject({ documents: 3 });
    expect(await search.stats("test-none")).toEqual({
      documents: 0,
      approxChunks: 0,
      approxBytes: 0,
    });
  });

  it("returns failures per library instead of throwing", async () => {
    const res = await fanOut([1, 2, 3], async (n) => {
      if (n === 2) throw new Error("boom");
      return n * 10;
    });
    expect(res).toEqual([
      { library: 1, value: 10 },
      { library: 2, error: new Error("boom") },
      { library: 3, value: 30 },
    ]);
  });
});
