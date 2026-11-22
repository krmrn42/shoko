import { describe, expect, it } from "vitest";
import {
  chunkText,
  countLines,
  decodeDocumentBytes,
  embeddingText,
  normalizeText,
  splitLines,
} from "../src/index";

function linesOf(text: string) {
  return splitLines(normalizeText(text));
}

/** Every chunk's start/end line must agree with the lines its content actually covers. */
function assertLineMapping(content: string, opts?: Parameters<typeof chunkText>[1]) {
  const { normalized, chunks, lineCount } = chunkText(content, opts);
  expect(chunks.map((c) => c.content).join("")).toBe(normalized);
  expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i) => i));
  let offset = 0;
  for (const c of chunks) {
    const before = normalized.slice(0, offset);
    const expectedStart = (before.match(/\n/g)?.length ?? 0) + 1;
    expect(c.startLine).toBe(expectedStart);
    const body = c.content.endsWith("\n") ? c.content.slice(0, -1) : c.content;
    expect(c.endLine).toBe(expectedStart + (body.match(/\n/g)?.length ?? 0));
    offset += c.content.length;
  }
  expect(lineCount).toBe(countLines(normalized));
  return chunks;
}

describe("text normalisation", () => {
  it("normalises CRLF, lone CR, BOM and lone surrogates", () => {
    expect(normalizeText("﻿a\r\nb\rc")).toBe("a\nb\nc");
    expect(normalizeText("x\uD800y")).toBe("x�y");
  });

  it("counts lines like an editor", () => {
    expect(countLines("")).toBe(0);
    expect(countLines("a")).toBe(1);
    expect(countLines("a\n")).toBe(1);
    expect(countLines("a\nb")).toBe(2);
    expect(countLines("\n\n")).toBe(2);
    expect(linesOf("a\r\nb\r\n")).toEqual(["a", "b"]);
  });

  it("decodes UTF-8, UTF-16 and Latin-1 bytes and flags binary", () => {
    expect(decodeDocumentBytes(Buffer.from("héllo", "utf8"))).toBe("héllo");
    expect(decodeDocumentBytes(Buffer.from([0xef, 0xbb, 0xbf, 0x61]))).toBe("a");
    expect(decodeDocumentBytes(Buffer.from([0xff, 0xfe, 0x61, 0x00]))).toBe("a");
    expect(decodeDocumentBytes(Buffer.from([0x63, 0x61, 0x66, 0xe9]))).toBe("café");
    expect(decodeDocumentBytes(Buffer.from([0x50, 0x4b, 0x00, 0x01]))).toBeNull();
  });
});

describe("chunking", () => {
  it("keeps a small document in one chunk", () => {
    const chunks = assertLineMapping("# Title\n\nHello\n");
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ startLine: 1, endLine: 3 });
  });

  it("gives an empty document one empty chunk with no lines", () => {
    const { chunks, lineCount } = chunkText("");
    expect(lineCount).toBe(0);
    expect(chunks).toEqual([{ index: 0, content: "", startLine: 1, endLine: 0 }]);
  });

  it("partitions long documents with exact line ranges and no overlap", () => {
    const doc = Array.from({ length: 500 }, (_, i) =>
      i % 12 === 0 ? "" : `line ${i + 1} ${"x".repeat(i % 70)}`,
    ).join("\n");
    const chunks = assertLineMapping(doc);
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(c.content.length).toBeLessThanOrEqual(2000);
    for (let i = 1; i < chunks.length; i++)
      expect(chunks[i]!.startLine).toBe(chunks[i - 1]!.endLine + 1);
  });

  it("prefers paragraph breaks and headings once past the soft size", () => {
    const para = (n: number) => `${"word ".repeat(40).trim()} ${n}\n`;
    const doc = [
      para(1),
      para(2),
      para(3),
      para(4),
      para(5),
      para(6),
      "\n",
      "## Next\n",
      para(7),
    ].join("");
    const chunks = assertLineMapping(doc, { softChars: 900, maxChars: 2000 });
    expect(chunks.some((c) => c.content.startsWith("## Next"))).toBe(true);
  });

  it("cuts a huge single line into pieces that all report that line", () => {
    const doc = `short\n${"y".repeat(5000)}\nafter\n`;
    const chunks = assertLineMapping(doc);
    const pieces = chunks.filter((c) => c.startLine === 2);
    expect(pieces).toHaveLength(3);
    for (const p of pieces) expect(p.endLine).toBe(2);
    expect(chunks.at(-1)!.content).toBe("after\n");
  });

  it("never splits a surrogate pair", () => {
    const doc = "😀".repeat(1500);
    const chunks = assertLineMapping(doc);
    for (const c of chunks) expect(c.content.toWellFormed()).toBe(c.content);
  });

  it("handles CRLF documents and a missing final newline", () => {
    const chunks = assertLineMapping("a\r\nb\r\nc");
    expect(chunks[0]).toMatchObject({ content: "a\nb\nc", startLine: 1, endLine: 3 });
  });

  it("adds title, path and previous-chunk overlap to the embedded text only", () => {
    const doc = Array.from({ length: 200 }, (_, i) => `line ${i + 1} ${"z".repeat(30)}`).join("\n");
    const { chunks } = chunkText(doc);
    const text = embeddingText({ path: "docs/a.md", title: "A" }, chunks, 1);
    expect(text.startsWith("A\ndocs/a.md\n\n")).toBe(true);
    expect(text.endsWith(chunks[1]!.content)).toBe(true);
    expect(text.length).toBeGreaterThan(chunks[1]!.content.length + 20);
    const lastPrevLine = chunks[0]!.content.trimEnd().split("\n").at(-1)!;
    expect(text).toContain(lastPrevLine);
  });
});
