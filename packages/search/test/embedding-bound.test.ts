/**
 * #398: what the embedding provider is sent for a document is bounded by what is counted
 * for it. Every budget and limit counts a document's content bytes (`contentBytes`, D5,
 * D33); the provider is sent each chunk with context (title, path, the tail of the previous
 * chunk). The rule these tests hold the real chunker and index to:
 *
 *   For every document, the UTF-8 bytes of all texts sent to the embedder for it are at most
 *   2 x `contentBytes(doc.content)`. An empty document sends nothing.
 *
 * Measured through `createLibraryIndex` with an embedder that records the texts it receives,
 * one document per upsert so every text belongs to the document under test.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  contentBytes,
  createFakeEmbedder,
  createLibraryIndex,
  createSearchService,
  embedderResolver,
  EMBEDDED_BYTES_PER_COUNTED_BYTE,
  embeddingText,
  type Embedder,
  type IndexableDocument,
} from "../src/index";
import { createMemoryTurbopuffer, type MemoryTurbopuffer } from "../src/testing";

const LIB = "bound-lib";
const DEEP_PATH = `${"deep-directory/".repeat(260)}notes.md`; // 3,908 bytes
const LONG_TITLE = `${"A very long page title ".repeat(46)}end`; // 1,061 bytes

let tp: MemoryTurbopuffer;
let calls: string[][];

function recordingEmbedder(): Embedder {
  const fake = createFakeEmbedder();
  return {
    ...fake,
    embed: async (texts, kind, onEmbedded) => {
      calls.push([...texts]);
      return fake.embed(texts, kind, onEmbedded);
    },
  };
}

/** Index one document; return the bytes sent for it and the bytes counted for it. */
async function measure(doc: Omit<IndexableDocument, "sourceId"> & { sourceId?: string }) {
  calls = [];
  const index = createLibraryIndex({ client: tp, embedder: recordingEmbedder() });
  const full = { sourceId: doc.sourceId ?? "d", ...doc };
  const [result] = await index.upsertDocuments(LIB, [full]);
  const texts = calls.flat();
  const sent = texts.reduce((n, t) => n + Buffer.byteLength(t, "utf8"), 0);
  const counted = contentBytes(full.content);
  expect(result!.bytes).toBe(counted);
  return { sent, counted, texts, chunks: result!.chunkCount };
}

/** The reviewer's shape (#397): 1-character lines between 2,000-character lines. */
function shortAndLongLines(bytes: number) {
  let s = "";
  while (s.length < bytes) s += `a\n${"x".repeat(2000)}\n`;
  return s;
}

/** Ordinary prose: paragraphs of sentences, about `bytes` long. */
function prose(bytes: number) {
  const sentence = "The quick brown fox jumps over the lazy dog near the river bank. ";
  let s = "";
  for (let p = 0; s.length < bytes; p++) {
    s += `## Section ${p}\n\n${sentence.repeat(6)}\n${sentence.repeat(5)}\n\n`;
  }
  return s;
}

beforeEach(() => {
  tp = createMemoryTurbopuffer();
});

describe("the bound on what is sent (#398)", () => {
  it("is 2 bytes sent per byte counted", () => {
    expect(EMBEDDED_BYTES_PER_COUNTED_BYTE).toBe(2);
  });

  it("holds under a 3.9 KB path, for short and ordinary content", async () => {
    expect(Buffer.byteLength(DEEP_PATH)).toBeGreaterThanOrEqual(3900);
    for (const content of ["hi\n", "one line of text\n", prose(5_000), prose(100_000)]) {
      const m = await measure({ path: DEEP_PATH, content });
      expect(m.sent).toBeLessThanOrEqual(2 * m.counted);
    }
  });

  it("holds with a title of 1 KB, with and without a deep path", async () => {
    expect(Buffer.byteLength(LONG_TITLE)).toBeGreaterThanOrEqual(1000);
    for (const path of ["pages/a.md", DEEP_PATH]) {
      for (const content of ["x", "short page\n", prose(20_000)]) {
        const m = await measure({ path, title: LONG_TITLE, content });
        expect(m.sent).toBeLessThanOrEqual(2 * m.counted);
      }
    }
  });

  it("holds for 1-character lines between 2,000-character lines under a 3.9 KB path", async () => {
    const content = shortAndLongLines(100_000);
    const m = await measure({ path: DEEP_PATH, content });
    // The chunker cuts the 1-character lines into chunks of their own: the shape that made
    // the header and overlap 7 times the content.
    expect(m.chunks).toBeGreaterThan(90);
    expect(m.texts.some((t) => t === "a\n")).toBe(true);
    expect(m.sent).toBeLessThanOrEqual(2 * m.counted);
  });

  it("sends nothing for an empty document under a 3.9 KB path, and still stores it", async () => {
    const m = await measure({ path: DEEP_PATH, content: "", sourceId: "empty" });
    expect(m.counted).toBe(0);
    expect(m.sent).toBe(0);
    expect(calls).toEqual([]); // no provider request at all
    const search = createSearchService({
      client: tp,
      embedderFor: embedderResolver({ provider: "fake", model: "fake", dimensions: 512 }),
    });
    expect((await search.glob(LIB, "**/notes.md")).entries.map((e) => e.path)).toEqual([DEEP_PATH]);
    expect(await search.read(LIB, DEEP_PATH)).toMatchObject({ lines: [], lineCount: 0 });
  });

  it("sends at most 2 bytes for a 1-byte document under a 3.9 KB path", async () => {
    const m = await measure({ path: DEEP_PATH, content: "a" });
    expect(m.counted).toBe(1);
    expect(m.sent).toBeLessThanOrEqual(2);
    expect(m.texts).toEqual(["a"]);
  });

  it("sends at most 1.5 x for an ordinary 1 MB file under a short path", async () => {
    const content = prose(1_000_000);
    const m = await measure({ path: "docs/handbook.md", title: "Handbook", content });
    expect(m.counted).toBeGreaterThanOrEqual(1_000_000);
    expect(m.sent / m.counted).toBeLessThanOrEqual(1.5);
    // Context is still sent where it fits: the title and path open every text.
    expect(m.texts.every((t) => t.startsWith("Handbook\ndocs/handbook.md\n\n"))).toBe(true);
  });

  it("holds for an ordinary 1 MB file under a 3.9 KB path, at well under 2 x", async () => {
    const m = await measure({ path: DEEP_PATH, title: LONG_TITLE, content: prose(1_000_000) });
    expect(m.sent / m.counted).toBeLessThanOrEqual(1.5);
    // The header keeps the path's end, where the file name is.
    expect(m.texts[0]).toContain("deep-directory/notes.md\n\n");
  });

  it("holds for every shape of a generated corpus (multi-byte text, CRLF, BOM, long lines)", async () => {
    // A deterministic generator: the property must hold for every document, not on average.
    let seed = 398;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const pieces = ["a", "é", "日本", "😀", " ", "\n", "\r\n", "\n\n", "# H\n", "x".repeat(2100)];
    for (let d = 0; d < 120; d++) {
      let content = rand(4) === 0 ? "﻿" : "";
      const n = rand(4) === 0 ? rand(3) : rand(400);
      for (let i = 0; i < n; i++) content += pieces[rand(pieces.length)]!.repeat(1 + rand(30));
      const path = rand(2) ? DEEP_PATH : `p/${"ü".repeat(rand(1500))}/${d}.md`;
      const title = rand(3) === 0 ? undefined : "T😀".repeat(rand(400));
      const m = await measure({ sourceId: `g${d}`, path, title, content });
      expect(m.sent, `document ${d}`).toBeLessThanOrEqual(2 * m.counted);
      if (m.counted === 0) expect(m.texts).toEqual([]);
      // Never an empty text: the provider refuses one, and it would carry no meaning.
      expect(m.texts.every((t) => t.length > 0)).toBe(true);
    }
  });

  it("keeps the stored path, title and chunks whole", async () => {
    const content = shortAndLongLines(10_000);
    await measure({ path: DEEP_PATH, title: LONG_TITLE, content, sourceId: "kept" });
    const rows = [...tp.store.get(`lib_${LIB}`)!.rows.values()].sort(
      (a, b) => Number(a.chunk) - Number(b.chunk),
    );
    expect(rows.every((r) => r.path === DEEP_PATH && r.title === LONG_TITLE)).toBe(true);
    expect(rows.map((r) => r.content).join("")).toBe(content);
  });

  it("indexes an empty document alongside others in one request", async () => {
    calls = [];
    const index = createLibraryIndex({ client: tp, embedder: recordingEmbedder() });
    const embedded = new Set<string>();
    const results = await index.upsertDocuments(
      LIB,
      [
        { sourceId: "full", path: "a.md", content: "alpha beta\n" },
        { sourceId: "empty", path: DEEP_PATH, content: "" },
        { sourceId: "full2", path: "b.md", content: "gamma delta\n" },
      ],
      { onEmbedded: (ids) => ids.forEach((id) => embedded.add(id)) },
    );
    expect(results.map((r) => r.chunkCount)).toEqual([1, 1, 1]);
    expect(calls).toEqual([["a.md\n\nalpha beta\n", "b.md\n\ngamma delta\n"]]);
    // The documents the provider embedded text of; the empty one cost nothing.
    expect([...embedded].sort()).toEqual(["full", "full2"]);
    const rows = tp.store.get(`lib_${LIB}`)!.rows;
    expect(rows.size).toBe(3);
    for (const row of rows.values()) expect((row.vector as number[]).length).toBe(512);
  });

  it("never sends half of a character pair cut by the overlap", () => {
    // 150 emoji then "x": the overlap's 200 code units start inside a pair.
    const chunks = [
      { index: 0, content: `${"😀".repeat(150)}x`, startLine: 1, endLine: 1 },
      { index: 1, content: "y".repeat(1000), startLine: 2, endLine: 2 },
    ];
    expect(chunks[0]!.content.slice(-200).isWellFormed()).toBe(false);
    const text = embeddingText({ path: "a.md" }, chunks, 1);
    expect(text.isWellFormed()).toBe(true);
    expect(text).toBe(`a.md\n\n${"😀".repeat(99)}x${"y".repeat(1000)}`);
  });
});
