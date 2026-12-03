/**
 * Review of #345 (PoC E): an embedding budget is charged with `LibraryIndex.embeddingBytes`,
 * so that must be exactly what `upsertDocuments` sends the embedding model, for every
 * document shape: titles, long paths, overlap, lines past the chunk size, non-ASCII text,
 * lone surrogates, empty content, and any chunking. Checked here at the embedder itself.
 */
import { describe, expect, it } from "vitest";
import {
  createFakeEmbedder,
  createLibraryIndex,
  type ChunkOptions,
  type Embedder,
  type IndexableDocument,
} from "../src";
import { createMemoryTurbopuffer } from "../src/testing";

function countingIndex(chunking?: Partial<ChunkOptions>) {
  const fake = createFakeEmbedder();
  const sent = { bytes: 0 };
  const embedder: Embedder = {
    provider: "fake",
    model: "fake",
    dimensions: fake.dimensions,
    async embed(texts, kind) {
      for (const t of texts) sent.bytes += Buffer.byteLength(t, "utf8");
      return fake.embed(texts, kind);
    },
  };
  const index = createLibraryIndex({
    client: createMemoryTurbopuffer(),
    embedder,
    ...(chunking ? { chunking } : {}),
  });
  return { index, sent };
}

const LONG_PATH = `${"p".repeat(3_790)}/doc.md`;
const contents: Record<string, string> = {
  empty: "",
  "one line": "hello",
  "short and long lines (PoC E)": `${"a\n".concat("y".repeat(2_001), "\n")}`.repeat(12),
  "one line past many chunks": "z".repeat(9_001),
  "paragraphs and headings": Array.from(
    { length: 40 },
    (_, i) => `# Part ${i}\n\n${"word ".repeat(60)}\n`,
  ).join("\n"),
  "non-ASCII": "Grüße, 日本語のテキスト, emoji \u{1F600}\n".repeat(200),
  "lone surrogate": `a\uD800b\n${"c".repeat(2_500)}`,
  "CRLF and BOM": `\uFEFFline one\r\nline two\r\n`.repeat(300),
};
const heads: Record<string, Pick<IndexableDocument, "path" | "title">> = {
  "short path": { path: "a.md" },
  "long path": { path: LONG_PATH },
  "title and path": { path: "notes/a.md", title: "A long title ".repeat(30) },
  "title equal to path": { path: "same.md", title: "same.md" },
  "non-ASCII path, lone surrogate title": { path: "docs/über/日本.md", title: "t\uDC00" },
};
const chunkings: Record<string, Partial<ChunkOptions> | undefined> = {
  default: undefined,
  "small chunks, large overlap": { maxChars: 300, softChars: 150, overlapChars: 280 },
  "no overlap": { overlapChars: 0 },
};

describe("embeddingBytes is what the embedder is sent (review of #345, PoC E)", () => {
  const cases = Object.entries(chunkings).flatMap(([c, chunking]) =>
    Object.entries(heads).flatMap(([h, head]) =>
      Object.entries(contents).map(([k, content]) => ({
        name: `${c}, ${h}, ${k}`,
        chunking,
        doc: { sourceId: `${h}:${k}`, ...head, content },
      })),
    ),
  );

  it(`every chunking, head and content (${cases.length} cases), one at a time and together`, async () => {
    for (const { name, chunking, doc } of cases) {
      const { index, sent } = countingIndex(chunking);
      const expected = index.embeddingBytes(doc);
      await index.upsertDocuments("lib", [doc]);
      expect(sent.bytes, name).toBe(expected);
    }
    for (const [c, chunking] of Object.entries(chunkings)) {
      const docs = cases.filter((k) => k.chunking === chunking).map((k) => k.doc);
      const { index, sent } = countingIndex(chunking);
      const expected = docs.reduce((n, d) => n + index.embeddingBytes(d), 0);
      await index.upsertDocuments("lib", docs);
      expect(sent.bytes, c).toBe(expected);
    }
    expect(cases.length).toBe(3 * 5 * 8);
  });

  it("PoC E: a long path and lines just past the chunk size cost several times their content", () => {
    const { index } = countingIndex();
    const content = contents["short and long lines (PoC E)"]!;
    const cost = index.embeddingBytes({ sourceId: "e", path: LONG_PATH, content });
    expect(cost / Buffer.byteLength(content)).toBeGreaterThan(5);
  });
});
