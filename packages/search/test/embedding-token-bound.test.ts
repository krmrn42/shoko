/**
 * #400: what the embedding provider bills for a document is bounded by what is counted for
 * it. Every budget and limit counts a document's content bytes (`contentBytes`, D5, D33);
 * Voyage bills tokens. The token count of a text is bounded by E(text), the UTF-8 bytes of
 * its NFC form (`estimateTokens`): voyage-4-lite's tokenizer normalizes to NFC, then runs
 * byte-level BPE, whose every token covers at least one byte. The rule these tests hold the
 * real chunker, index and Voyage client to:
 *
 *   For every document, the sum of E over all texts sent to the embedder for it is at most
 *   2 x `contentBytes(doc.content)`, and so is the sum of their UTF-8 bytes (#398).
 *   Every request carries at most `maxBatchTokens` of E, and the client-side token window
 *   is charged E for each request.
 *
 * Ordinary text (already NFC) is sent exactly as before; token-dense text may be embedded
 * from part of its chunk, while what is stored and searched by text stays whole.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  chunkText,
  contentBytes,
  createFakeEmbedder,
  createLibraryIndex,
  createVoyageEmbedder,
  DEFAULT_MAX_BATCH_TOKENS,
  EMBEDDED_TOKENS_PER_COUNTED_BYTE,
  embeddingText,
  estimateTokens,
  type Embedder,
  type IndexableDocument,
} from "../src/index";
import { createMemoryTurbopuffer, type MemoryTurbopuffer } from "../src/testing";

const LIB = "token-lib";
const E = (s: string) => Buffer.byteLength(s.normalize("NFC"), "utf8");
const bytes = (s: string) => Buffer.byteLength(s, "utf8");

/** U+0FB9: 3 bytes, 6 after NFC (2 tokens per byte measured). */
const FB9 = "ྐྵ";
/** U+0F76: 3 bytes, 6 after NFC. */
const F76 = "ྲྀ";
/** U+1D160: 4 bytes, 12 after NFC (the largest NFC expansion). */
const D160 = "\u{1D160}";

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

/** Index one document; return E and bytes of what was sent, and what was counted. */
async function measure(doc: Omit<IndexableDocument, "sourceId"> & { sourceId?: string }) {
  calls = [];
  const index = createLibraryIndex({ client: tp, embedder: recordingEmbedder() });
  const full = { sourceId: doc.sourceId ?? "d", ...doc };
  const [result] = await index.upsertDocuments(LIB, [full]);
  const texts = calls.flat();
  const counted = contentBytes(full.content);
  expect(result!.bytes).toBe(counted);
  return {
    tokens: texts.reduce((n, t) => n + E(t), 0),
    sent: texts.reduce((n, t) => n + bytes(t), 0),
    counted,
    texts,
  };
}

function expectBounded(m: { tokens: number; sent: number; counted: number }, what: string) {
  expect(m.tokens, `${what}: E sent`).toBeLessThanOrEqual(2 * m.counted);
  expect(m.sent, `${what}: bytes sent`).toBeLessThanOrEqual(2 * m.counted);
}

/** Lines of `chars` x `ch`, until the text has `lines` lines. */
const linesOf = (ch: string, chars: number, lines: number) => `${ch.repeat(chars)}\n`.repeat(lines);

function prose(size: number) {
  const sentence = "The quick brown fox jumps over the lazy dog near the river bank. ";
  let s = "";
  for (let p = 0; s.length < size; p++) {
    s += `## Section ${p}\n\n${sentence.repeat(6)}\n${sentence.repeat(5)}\n\n`;
  }
  return s;
}

beforeEach(() => {
  tp = createMemoryTurbopuffer();
});

describe("the token estimate (#400)", () => {
  it("is the UTF-8 bytes of the NFC form", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("pnpm install")).toBe(12);
    expect(estimateTokens("é")).toBe(2);
    expect(estimateTokens("é")).toBe(2); // NFC composes it to é
    expect(estimateTokens("😀")).toBe(4);
    expect(estimateTokens(FB9)).toBe(6);
    expect(estimateTokens(F76)).toBe(6);
    expect(estimateTokens(D160)).toBe(12);
    // A lone surrogate is sent as U+FFFD.
    expect(estimateTokens("\uD800")).toBe(3);
    // The old estimate (UTF-16 length / 3) counted 667 for this line; the tokenizer, 11,994.
    expect(estimateTokens(FB9.repeat(1999))).toBe(11_994);
  });

  it("is 2 per counted byte at most, for every document", () => {
    expect(EMBEDDED_TOKENS_PER_COUNTED_BYTE).toBe(2);
  });
});

describe("the bound on the tokens sent (#400)", () => {
  // The reviewer's shapes (#399, finding M1), and lines of each character NFC expands.
  const densePath = `${FB9.repeat(40)}/${FB9.repeat(60)}.md`;
  const denseTitle = FB9.repeat(300);
  const shapes: Array<[string, Omit<IndexableDocument, "sourceId">]> = [
    ["U+0FB9 lines of 1,000, short path", { path: "a.md", content: linesOf(FB9, 1000, 60) }],
    [
      "U+0FB9 lines of 371 and 1,628, U+0FB9 path and title",
      {
        path: densePath,
        title: denseTitle,
        content: `${FB9.repeat(371)}\n${FB9.repeat(1628)}\n`.repeat(30),
      },
    ],
    [
      "ASCII lines of 1,100 and 899, U+0FB9 path and title",
      {
        path: densePath,
        title: denseTitle,
        content: `${"x".repeat(1100)}\n${"y".repeat(899)}\n`.repeat(30),
      },
    ],
    ["ordinary prose, short path", { path: "docs/a.md", title: "A", content: prose(50_000) }],
    ["U+0F76 lines", { path: "a.md", content: linesOf(F76, 1999, 20) }],
    ["U+0FB9 lines", { path: "a.md", content: linesOf(FB9, 1999, 20) }],
    ["U+1D160 lines", { path: "a.md", content: linesOf(D160, 999, 20) }],
    ["U+1D160 lines of one character", { path: "a.md", content: linesOf(D160, 1, 500) }],
    ["a single U+1D160", { path: "a.md", content: D160 }],
    [
      "U+1D160 path and title over ASCII",
      { path: `${D160.repeat(500)}.md`, title: F76.repeat(400), content: "a\nb\nc\n".repeat(50) },
    ],
    [
      "a mix of them under a dense path",
      {
        path: `${D160.repeat(300)}/${F76.repeat(200)}`,
        title: D160.repeat(100),
        content: `${F76.repeat(7)}x\n${D160.repeat(3)}\n${FB9}\nplain words here\n`.repeat(200),
      },
    ],
  ];

  for (const [name, doc] of shapes) {
    it(`holds for ${name}`, async () => {
      const m = await measure(doc);
      expectBounded(m, name);
      expect(m.texts.every((t) => t.length > 0)).toBe(true);
    });
  }

  it("holds for every document of the seeded corpus, with token-dense pieces added", async () => {
    // #399's generator, with the characters NFC expands and decomposed text among the pieces.
    let seed = 400;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const pieces = [
      "a",
      "é",
      "é",
      "̣",
      "日本",
      "😀",
      " ",
      "\n",
      "\r\n",
      "\n\n",
      "# H\n",
      "x".repeat(2100),
      FB9,
      F76,
      D160,
      FB9.repeat(700),
      D160.repeat(600),
    ];
    for (let d = 0; d < 150; d++) {
      let content = rand(4) === 0 ? "﻿" : "";
      const n = rand(4) === 0 ? rand(3) : rand(300);
      for (let i = 0; i < n; i++) content += pieces[rand(pieces.length)]!.repeat(1 + rand(30));
      const path = rand(2)
        ? `${D160.repeat(rand(900))}/${d}.md`
        : `p/${"ü".repeat(rand(1500))}/${FB9.repeat(rand(400))}${d}.md`;
      const title = rand(3) === 0 ? undefined : `T${F76}😀`.repeat(rand(300));
      const m = await measure({ sourceId: `g${d}`, path, title, content });
      expectBounded(m, `document ${d}`);
      if (m.counted === 0) expect(m.texts).toEqual([]);
      expect(m.texts.every((t) => t.length > 0 && t.isWellFormed())).toBe(true);
    }
  });
});

describe("what is stored and what ordinary text sends (#400)", () => {
  it("stores the whole chunk, path and title of token-dense text, and embeds part of it", async () => {
    const content = linesOf(D160, 999, 4);
    const path = `${D160.repeat(500)}.md`;
    const title = F76.repeat(400);
    const m = await measure({ path, title, content, sourceId: "dense" });
    const rows = [...tp.store.get(`lib_${LIB}`)!.rows.values()].sort(
      (a, b) => Number(a.chunk) - Number(b.chunk),
    );
    expect(rows.map((r) => r.content).join("")).toBe(content);
    expect(rows.every((r) => r.path === path && r.title === title)).toBe(true);
    // Each chunk is embedded from its own start, without the header, within 2 x its bytes.
    expect(m.texts).toHaveLength(rows.length);
    m.texts.forEach((text, i) => {
      const chunk = rows[i]!.content as string;
      expect(chunk.startsWith(text)).toBe(true);
      expect(text.length).toBeLessThan(chunk.length);
      expect(E(text)).toBeLessThanOrEqual(2 * bytes(chunk));
      // As much of it as fits: one more character would not.
      expect(E(chunk.slice(0, text.length + 2))).toBeGreaterThan(2 * bytes(chunk));
    });
  });

  it("sends ordinary text exactly as #399 did: header, overlap from a line start, chunk", async () => {
    const content = prose(60_000);
    const m = await measure({ path: "docs/handbook.md", title: "Handbook", content });
    const { chunks } = chunkText(content);
    expect(m.texts).toHaveLength(chunks.length);
    chunks.forEach((chunk, i) => {
      let overlap = "";
      if (i > 0) {
        overlap = chunks[i - 1]!.content.slice(-200);
        const nl = overlap.indexOf("\n");
        if (nl !== -1 && nl < overlap.length - 1) overlap = overlap.slice(nl + 1);
      }
      expect(m.texts[i]).toBe(`Handbook\ndocs/handbook.md\n\n${overlap}${chunk.content}`);
    });
  });

  it("sends Japanese and emoji text, already NFC, as before", () => {
    const chunks = [
      { index: 0, content: `${"日本語の文章。".repeat(30)}\n`, startLine: 1, endLine: 1 },
      { index: 1, content: `${"😀".repeat(300)}\n`, startLine: 2, endLine: 2 },
    ];
    const text = embeddingText({ path: "ja.md", title: "題名" }, chunks, 1);
    expect(text).toBe(`題名\nja.md\n\n${chunks[0]!.content.slice(-200)}${chunks[1]!.content}`);
  });

  it("measures the same text for a chunk's header whatever the title's length (review of #474, L1)", () => {
    // A connector can give a title of any length (Notion joins up to 100 rich-text objects
    // of 2,000 characters). Only the title's first 256 bytes go in the header, so the work
    // per chunk must not grow with the rest: count the characters NFC-normalized.
    const chunks = chunkText(prose(20_000)).chunks;
    const normalized = (title: string) => {
      const spy = vi.spyOn(String.prototype, "normalize");
      try {
        chunks.forEach((_, i) => embeddingText({ path: "notion/page.md", title }, chunks, i));
        return spy.mock.contexts.reduce((n: number, s) => n + String(s).length, 0);
      } finally {
        spy.mockRestore();
      }
    };
    for (const ch of ["t", FB9, "e\u0301"]) {
      const short = normalized(ch.repeat(1_000));
      expect(normalized(ch.repeat(200_000)), ch).toBe(short);
    }
  });

  it("drops the overlap when NFC joins it with the chunk past the bound", () => {
    // "é" then U+0323: NFC reorders and composes them into U+1EB9 U+0301, 5 bytes from 4.
    expect(E("ẹ́")).toBe(E("é") + E("̣") + 1);
    const k = 40;
    const chunks = [
      { index: 0, content: "é".repeat(150), startLine: 1, endLine: 1 },
      { index: 1, content: `̣${"y".repeat(k)}`, startLine: 1, endLine: 1 },
    ];
    // Room for the context is 2 x 42 - 42 - 2 = 40: "a.md" (4), then 36 bytes of overlap
    // (18 x é), which fill it exactly until NFC joins the last é with U+0323.
    const text = embeddingText({ path: "a.md" }, chunks, 1);
    expect(text).toBe(`a.md\n\n${chunks[1]!.content}`);
    expect(E(text)).toBeLessThanOrEqual(2 * bytes(chunks[1]!.content));
  });
});

describe("requests to Voyage (#400)", () => {
  type Request = { at: number; input: string[] };

  /** A fake Voyage endpoint on a fake clock that `sleep` advances. */
  function fakeVoyage() {
    let t = 1_000_000;
    const requests: Request[] = [];
    const fetch = async (_url: string, init?: RequestInit) => {
      const input = (JSON.parse(String(init?.body)) as { input: string[] }).input;
      requests.push({ at: t, input });
      return Response.json({
        data: input.map((_, index) => ({ embedding: new Array(512).fill(0.1), index })),
        usage: { total_tokens: input.reduce((n, s) => n + E(s), 0) },
      });
    };
    const sleep = async (ms: number) => {
      t += ms;
    };
    return { fetch, sleep, now: () => t, requests };
  }

  /** The reviewer's document: 200 lines of 1,999 x U+0FB9 under a short path. */
  const dense = { sourceId: "dense", path: "a.md", content: linesOf(FB9, 1999, 200) };
  const requestE = (r: Request) => r.input.reduce((n, s) => n + E(s), 0);

  it("sends no request past maxBatchTokens of E", async () => {
    for (const maxBatchTokens of [undefined, 100_000]) {
      const v = fakeVoyage();
      const embedder = createVoyageEmbedder({
        apiKey: "test",
        fetch: v.fetch,
        retry: { sleep: v.sleep },
        ...(maxBatchTokens ? { maxBatchTokens } : {}),
      });
      await createLibraryIndex({ client: tp, embedder }).upsertDocuments(LIB, [dense]);
      const cap = maxBatchTokens ?? DEFAULT_MAX_BATCH_TOKENS;
      expect(v.requests.flatMap((r) => r.input)).toHaveLength(200);
      for (const r of v.requests) expect(requestE(r)).toBeLessThanOrEqual(cap);
      // Well under Voyage's 1M tokens a request for voyage-4-lite.
      expect(cap).toBeLessThanOrEqual(1_000_000 / 3);
      // The old estimate put 128 of these texts, 1.5M tokens, in the first request.
      expect(v.requests.length).toBeGreaterThan(1);
    }
  });

  it("sends no request past a tokens-per-minute cap below a chunk's E (review of #474, L2)", async () => {
    // An account without a payment method: 3 requests and 10,000 tokens a minute
    // (infra/variables.tf). One chunk of 1,999 x U+0FB9 is 11,995 E on its own.
    const tokensPerMinute = 10_000;
    const v = fakeVoyage();
    const embedder = createVoyageEmbedder({
      apiKey: "test",
      fetch: v.fetch,
      retry: { sleep: v.sleep },
      rateLimit: { requestsPerMinute: 3, tokensPerMinute, now: v.now, maxWaitMs: 3_600_000 },
    });
    const doc = { sourceId: "dense5", path: "a.md", content: linesOf(FB9, 1999, 5) };
    await createLibraryIndex({ client: tp, embedder }).upsertDocuments(LIB, [doc]);
    const { chunks } = chunkText(doc.content);
    const sent = v.requests.flatMap((r) => r.input);
    expect(sent).toHaveLength(5);
    // Each is its chunk's start, as much as fits the minute.
    sent.forEach((text, i) => {
      expect(chunks[i]!.content.startsWith(text)).toBe(true);
      expect(E(text)).toBeLessThanOrEqual(tokensPerMinute);
      expect(E(text)).toBeGreaterThan(tokensPerMinute - 6);
    });
    for (const r of v.requests) {
      const inMinute = v.requests.filter((q) => q.at <= r.at && q.at > r.at - 60_000);
      expect(inMinute.reduce((n, q) => n + requestE(q), 0)).toBeLessThanOrEqual(tokensPerMinute);
    }
  });

  it("charges the token window E for each request", async () => {
    const tokensPerMinute = 50_000;
    const v = fakeVoyage();
    const embedder = createVoyageEmbedder({
      apiKey: "test",
      fetch: v.fetch,
      retry: { sleep: v.sleep },
      rateLimit: { tokensPerMinute, now: v.now, maxWaitMs: 24 * 3_600_000 },
    });
    await createLibraryIndex({ client: tp, embedder }).upsertDocuments(LIB, [dense]);
    expect(v.requests.flatMap((r) => r.input)).toHaveLength(200);
    // In every sliding minute, the E sent stays within the account's tokens per minute.
    for (const r of v.requests) {
      const inMinute = v.requests.filter((q) => q.at <= r.at && q.at > r.at - 60_000);
      expect(inMinute.reduce((n, q) => n + requestE(q), 0)).toBeLessThanOrEqual(tokensPerMinute);
    }
    // 200 texts of 11,995 E at 50,000 a minute take at least 47 minutes.
    expect(v.now() - 1_000_000).toBeGreaterThanOrEqual(47 * 60_000);
  });
});
