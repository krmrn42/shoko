/**
 * Issue #354: query embeddings are bounded per organization per UTC day (in Postgres, shared
 * by every mcp instance) and per instance per minute, so a few organizations can neither run
 * up Voyage's bill nor take the request limit that every tenant's syncs share.
 *
 * Every test goes through the real MCP handler and the `search` tool, with real Postgres, the
 * in-memory turbopuffer and an embedder that records what it receives.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import type { Principal } from "@shoko/access";
import { schema } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  createFakeEmbedder,
  createLibraryIndex,
  createSearchService,
  queryEmbedderResolver,
  type Embedder,
  type SearchService,
} from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import {
  CALLER_KEY,
  createQueryEmbeddingLimiter,
  createShokoMcpHandler,
  MCP_MAX_INSTANCES,
  QUERY_EMBED_DAILY_TOKENS,
  QUERY_EMBED_REQUESTS_PER_MINUTE,
  QUERY_EMBED_REQUESTS_PER_MINUTE_ALL_INSTANCES,
  queryTokenCount,
  type QueryEmbeddingLimiter,
} from "../src/index";

const t = await setupTestDatabase();
const f = fixtures(t.db);
afterAll(() => t.close());

const tp = createMemoryTurbopuffer();
const index = createLibraryIndex({ client: tp, embedder: createFakeEmbedder() });

/** The fake embedder, recording every text it is asked to embed. */
function countingEmbedder(): Embedder & { received: string[] } {
  const fake = createFakeEmbedder();
  const received: string[] = [];
  return {
    ...fake,
    received,
    embed: async (texts, kind) => {
      received.push(...texts);
      return fake.embed(texts, kind);
    },
  };
}

function serviceWith(embedder: Embedder): SearchService {
  return createSearchService({ client: tp, embedderFor: () => embedder });
}

/** One mcp instance: its own handler and in-memory limits, the shared database. */
function instance(search: SearchService, queryEmbeddings: QueryEmbeddingLimiter) {
  const handler = createShokoMcpHandler({
    db: t.db,
    search,
    rateLimiter: null,
    orgRateLimiter: null,
    grepConcurrency: null,
    queryEmbeddings,
  });
  return async (principal: Principal, args: Record<string, unknown>) => {
    const res = await handler.fetch(
      new Request("http://mcp.test/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": "2025-06-18",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "search", arguments: args },
        }),
      }),
      {
        authInfo: {
          token: "t",
          clientId: "c",
          scopes: ["libraries:read"],
          extra: { [CALLER_KEY]: { principal, via: "api_key", clientId: "c" } },
        },
      },
    );
    const body = (await res.json()) as {
      result: { content: Array<{ text: string }>; isError?: boolean };
    };
    return {
      text: body.result.content.map((c) => c.text).join("\n"),
      isError: body.result.isError === true,
    };
  };
}

const QUERY = "pnpm install";
/** What one embedding of QUERY counts against the daily bound. */
const COST = queryTokenCount(QUERY);
const DAY1 = Date.parse("2026-12-03T10:00:00.000Z");
const LAST_MS = Date.parse("2026-12-03T23:59:59.999Z");
const DAY2 = Date.parse("2026-12-04T00:00:00.000Z");

let a: Principal;
let b: Principal;
let libA: string;

beforeEach(async () => {
  await t.truncateAll();
  const [orgA, orgB] = [await f.organization("A"), await f.organization("B")];
  const [ownerA, ownerB] = [await f.user("a"), await f.user("b")];
  await f.member(orgA.id, ownerA.id, "owner");
  await f.member(orgB.id, ownerB.id, "owner");
  const [la, lb] = [await f.library(orgA.id, "handbook"), await f.library(orgB.id, "notes")];
  libA = la.id;
  a = { type: "user", id: ownerA.id, organizationId: orgA.id };
  b = { type: "user", id: ownerB.id, organizationId: orgB.id };
  const docs = [{ sourceId: "s", path: "docs/setup.md", content: "Install with pnpm install.\n" }];
  await index.upsertDocuments(la.id, docs);
  await index.upsertDocuments(lb.id, docs);
});

describe("the daily bound per organization", () => {
  it("past it, sends nothing more to the embedder: hybrid answers by keyword with a note, semantic with an error", async () => {
    const embedder = countingEmbedder();
    let now = DAY1;
    const call = instance(serviceWith(embedder), createQueryEmbeddingLimiter({ now: () => now }));
    // The default bound, with all but two queries' worth of it used earlier in the day.
    const used = await consumeCounter(t.db, {
      key: `query-embed-tokens:2026-12-03:${a.organizationId}`,
      windowMs: 26 * 60 * 60_000,
      max: QUERY_EMBED_DAILY_TOKENS,
      amount: QUERY_EMBED_DAILY_TOKENS - 2 * COST,
      now: new Date(DAY1),
    });
    expect(used.allowed).toBe(true);

    // Within the bound: two embeddings, both ranked semantically too.
    for (let i = 0; i < 2; i++) {
      const res = await call(a, { query: QUERY });
      expect(res.isError).toBe(false);
      expect(res.text).not.toContain("Note:");
    }
    expect(embedder.received).toEqual([QUERY, QUERY]);

    now = LAST_MS; // the last millisecond of the same UTC day
    const hybrid = await call(a, { query: QUERY });
    expect(hybrid.isError).toBe(false);
    expect(hybrid.text).toContain("handbook:docs/setup.md:1");
    expect(hybrid.text).toContain(
      "Note: semantic ranking was unavailable for handbook; keyword results shown. Your organization has used today's semantic search allowance (10,000,000 query tokens a UTC day); it resets at 00:00 UTC.",
    );

    const semantic = await call(a, { query: QUERY, mode: "semantic" });
    expect(semantic).toEqual({
      isError: true,
      text: "Your organization has used today's semantic search allowance (10,000,000 query tokens a UTC day). Use mode keyword or hybrid, or wait until 00:00 UTC.",
    });

    // keyword never embeds and is not limited.
    const keyword = await call(a, { query: QUERY, mode: "keyword" });
    expect(keyword.isError).toBe(false);
    expect(keyword.text).toContain("handbook:docs/setup.md:1");

    expect(embedder.received).toHaveLength(2);
  });

  it("is per organization: another organization still embeds", async () => {
    const embedder = countingEmbedder();
    const call = instance(
      serviceWith(embedder),
      createQueryEmbeddingLimiter({ dailyTokens: COST, now: () => DAY1 }),
    );
    expect((await call(a, { query: QUERY })).text).not.toContain("Note:");
    expect((await call(a, { query: QUERY })).text).toContain("semantic search allowance");
    expect((await call(b, { query: QUERY })).text).not.toContain("Note:");
    expect(embedder.received).toEqual([QUERY, QUERY]);
  });

  it("is shared by two server instances on one database", async () => {
    const embedder = countingEmbedder();
    const search = serviceWith(embedder);
    const limits = { dailyTokens: 3 * COST, now: () => DAY1 };
    const one = instance(search, createQueryEmbeddingLimiter(limits));
    const two = instance(search, createQueryEmbeddingLimiter(limits));

    expect((await one(a, { query: QUERY })).text).not.toContain("Note:");
    expect((await two(a, { query: QUERY })).text).not.toContain("Note:");
    expect((await one(a, { query: QUERY })).text).not.toContain("Note:");
    expect((await two(a, { query: QUERY })).text).toContain("semantic search allowance");
    expect((await one(a, { query: QUERY })).text).toContain("semantic search allowance");
    expect(embedder.received).toHaveLength(3);
  });

  it("resets on the next UTC day", async () => {
    const embedder = countingEmbedder();
    let now = DAY1;
    const call = instance(
      serviceWith(embedder),
      createQueryEmbeddingLimiter({ dailyTokens: COST, now: () => now }),
    );
    expect((await call(a, { query: QUERY })).text).not.toContain("Note:");
    now = LAST_MS;
    expect((await call(a, { query: QUERY })).text).toContain("semantic search allowance");
    now = DAY2;
    expect((await call(a, { query: QUERY })).text).not.toContain("Note:");
    expect(embedder.received).toHaveLength(2);
  });

  it("counts long queries more than short ones, by their bytes", async () => {
    const embedder = countingEmbedder();
    const long = "é".repeat(1000); // 2,000 bytes
    const call = instance(
      serviceWith(embedder),
      createQueryEmbeddingLimiter({ dailyTokens: queryTokenCount(long) + COST, now: () => DAY1 }),
    );
    expect((await call(a, { query: long })).text).not.toContain("allowance");
    // What is left fits one short query, not another long one.
    expect((await call(a, { query: long })).text).toContain("semantic search allowance");
    expect((await call(a, { query: QUERY })).text).not.toContain("allowance");
    expect(embedder.received).toEqual([long, QUERY]);
  });

  it("does not count an embedding that failed", async () => {
    let fail = true;
    const fake = createFakeEmbedder();
    const flaky: Embedder = {
      ...fake,
      embed: async (texts, kind) => {
        if (fail) throw new Error("socket hang up");
        return fake.embed(texts, kind);
      },
    };
    const call = instance(
      serviceWith(flaky),
      createQueryEmbeddingLimiter({ dailyTokens: COST, now: () => DAY1 }),
    );
    const failed = await call(a, { query: QUERY });
    expect(failed.text).toContain(
      "Note: semantic ranking was unavailable for handbook; keyword results shown.",
    );
    fail = false;
    expect((await call(a, { query: QUERY })).text).not.toContain("Note:");
  });
});

describe("the per-instance request cap", () => {
  it("holds under a burst: past it, hybrid answers by keyword and says semantic search is busy", async () => {
    const embedder = countingEmbedder();
    let now = DAY1;
    const call = instance(serviceWith(embedder), createQueryEmbeddingLimiter({ now: () => now }));
    const burst = QUERY_EMBED_REQUESTS_PER_MINUTE + 20;
    const results = await Promise.all(
      Array.from({ length: burst }, (_, i) => call(i % 2 ? a : b, { query: QUERY })),
    );
    expect(embedder.received).toHaveLength(QUERY_EMBED_REQUESTS_PER_MINUTE);
    const busy = results.filter((r) => r.text.includes("busy"));
    expect(busy).toHaveLength(20);
    for (const r of busy) {
      expect(r.isError).toBe(false);
      expect(r.text).toContain("docs/setup.md:1");
      expect(r.text).toContain(
        "keyword results shown. Semantic search is busy across Shoko right now; retry in a minute.",
      );
    }
    const semantic = await call(a, { query: QUERY, mode: "semantic" });
    expect(semantic).toEqual({
      isError: true,
      text: "Semantic search is busy across Shoko right now. Use mode keyword or hybrid, or retry in a minute.",
    });

    // A refused request takes nothing from the organization's day.
    const { rows } = await t.db.execute<{ count: string }>(
      sql`SELECT sum(count) AS count FROM counters WHERE key LIKE 'query-embed-tokens:%'`,
    );
    expect(Number(rows[0]!.count)).toBe(QUERY_EMBED_REQUESTS_PER_MINUTE * COST);

    now += 60_001 + 500;
    expect((await call(a, { query: QUERY })).text).not.toContain("Note:");
  });

  it("is 1,000 a minute across the instance cap in infra/services.tf", () => {
    const tf = readFileSync(new URL("../../../infra/services.tf", import.meta.url), "utf8");
    const caps = [...tf.matchAll(/max_instance_count\s*=\s*(\d+)/g)].map((m) => Number(m[1]));
    expect(caps.length).toBeGreaterThan(0);
    for (const cap of caps) expect(cap).toBe(MCP_MAX_INSTANCES);
    expect(QUERY_EMBED_REQUESTS_PER_MINUTE_ALL_INSTANCES).toBe(1000);
    expect(QUERY_EMBED_REQUESTS_PER_MINUTE * MCP_MAX_INSTANCES).toBeLessThanOrEqual(1000);
    expect(QUERY_EMBED_REQUESTS_PER_MINUTE).toBe(Math.floor(1000 / MCP_MAX_INSTANCES));
  });
});

describe("a 429 from Voyage", () => {
  it("falls back to keyword at once, without retrying, and holds this instance's queries back", async () => {
    await t.db
      .update(schema.libraries)
      .set({ embeddingProvider: "voyage", embeddingModel: "voyage-4-lite" })
      .where(eq(schema.libraries.id, libA));
    let requests = 0;
    const voyage429 = async () => {
      requests++;
      return new Response("rate limited", { status: 429, headers: { "retry-after": "30" } });
    };
    let now = DAY1;
    const search = createSearchService({
      client: tp,
      // Production's query-time resolver, with Voyage at the HTTP edge.
      embedderFor: queryEmbedderResolver(
        {
          provider: "voyage",
          apiKey: "k",
          model: "voyage-4-lite",
          dimensions: 512,
          requestsPerMinute: null,
          tokensPerMinute: null,
        },
        { fetch: voyage429 },
      ),
    });
    const call = instance(search, createQueryEmbeddingLimiter({ now: () => now }));

    const started = Date.now();
    const res = await call(a, { query: QUERY });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(requests).toBe(1);
    expect(res.isError).toBe(false);
    expect(res.text).toContain("handbook:docs/setup.md:1");
    expect(res.text).toContain(
      "Note: semantic ranking was unavailable for handbook; keyword results shown.",
    );

    // For the Retry-After, this instance sends no query embedding at all.
    const held = await call(a, { query: QUERY });
    expect(held.text).toContain("Semantic search is busy across Shoko right now");
    expect(requests).toBe(1);
    now += 30_000 + 600;
    await call(a, { query: QUERY });
    expect(requests).toBe(2);
  });
});

describe("the default bound", () => {
  it("costs one organization at most $1 a day of Voyage at $0.02 per million tokens", () => {
    expect(QUERY_EMBED_DAILY_TOKENS).toBe(10_000_000);
    expect((QUERY_EMBED_DAILY_TOKENS / 1_000_000) * 0.02).toBeLessThanOrEqual(1);
  });

  it("counts a query as its UTF-8 bytes plus 64, never less than its characters", () => {
    expect(queryTokenCount("")).toBe(64);
    expect(queryTokenCount("pnpm install")).toBe(12 + 64);
    expect(queryTokenCount("é")).toBe(2 + 64);
    expect(queryTokenCount("😀")).toBe(4 + 64);
  });
});
