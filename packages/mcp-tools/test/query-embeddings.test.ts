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
  QUERY_EMBED_LIGHT_PER_MINUTE,
  QUERY_EMBED_REQUESTS_PER_MINUTE_ALL_INSTANCES,
  QUERY_EMBED_REQUESTS_PER_MINUTE_PER_ORG,
  QUERY_EMBED_RESERVE_PER_MINUTE,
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

  it("reports refusals as counts by reason, at most once a minute", async () => {
    const reports: unknown[] = [];
    let now = DAY1;
    const call = instance(
      serviceWith(countingEmbedder()),
      createQueryEmbeddingLimiter({
        dailyTokens: COST,
        now: () => now,
        onRefused: (r) => reports.push(r),
      }),
    );
    await call(a, { query: QUERY });
    expect(reports).toEqual([]);
    await call(a, { query: QUERY });
    expect(reports).toEqual([{ daily: 1, organization: 0, busy: 0 }]);
    await call(a, { query: QUERY });
    await call(a, { query: QUERY, mode: "semantic" });
    expect(reports).toHaveLength(1);
    now += 60_000;
    await call(a, { query: QUERY });
    expect(reports).toEqual([
      { daily: 1, organization: 0, busy: 0 },
      { daily: 3, organization: 0, busy: 0 },
    ]);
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

/** A new organization with an owner and one indexed library. */
async function organization(name: string): Promise<Principal> {
  const org = await f.organization(name);
  const owner = await f.user(name);
  await f.member(org.id, owner.id, "owner");
  const lib = await f.library(org.id, `lib-${name}`);
  await index.upsertDocuments(lib.id, [
    { sourceId: "s", path: "docs/setup.md", content: "Install with pnpm install.\n" },
  ]);
  return { type: "user", id: owner.id, organizationId: org.id };
}

const BUSY_NOTE =
  "keyword results shown. Semantic search is busy across Shoko right now; retry later.";
const ORG_NOTE =
  "keyword results shown. Your organization is sending semantic searches faster than Shoko allows (about one a second); retry in a minute.";

async function countedTokens() {
  const { rows } = await t.db.execute<{ count: string | null }>(
    sql`SELECT sum(count) AS count FROM counters WHERE key LIKE 'query-embed-tokens:%'`,
  );
  return Number(rows[0]!.count ?? 0);
}

describe("the per-instance request cap", () => {
  it("one organization takes at most a fifth of an instance's minute; others still embed", async () => {
    const embedder = countingEmbedder();
    let now = DAY1;
    const call = instance(serviceWith(embedder), createQueryEmbeddingLimiter({ now: () => now }));
    const burst = await Promise.all(
      Array.from({ length: QUERY_EMBED_REQUESTS_PER_MINUTE_PER_ORG + 14 }, () =>
        call(a, { query: QUERY }),
      ),
    );
    expect(QUERY_EMBED_REQUESTS_PER_MINUTE_PER_ORG).toBe(66);
    expect(embedder.received).toHaveLength(66);
    const refused = burst.filter((r) => r.text.includes("Note:"));
    expect(refused).toHaveLength(14);
    for (const r of refused) {
      expect(r.isError).toBe(false);
      expect(r.text).toContain("handbook:docs/setup.md:1");
      expect(r.text).toContain(ORG_NOTE);
    }
    expect(await call(a, { query: QUERY, mode: "semantic" })).toEqual({
      isError: true,
      text: "Your organization is sending semantic searches faster than Shoko allows (about one a second). Use mode keyword or hybrid, or retry in a minute.",
    });
    expect((await call(b, { query: QUERY })).text).not.toContain("Note:");
    // A refused request takes nothing from the organization's day.
    expect(await countedTokens()).toBe(67 * COST);

    now += 60_001;
    expect((await call(a, { query: QUERY })).text).not.toContain("Note:");
  });

  it("holds the instance's minute under a burst from many organizations, keeping a reserve for light ones", async () => {
    const embedder = countingEmbedder();
    let now = DAY1;
    const call = instance(serviceWith(embedder), createQueryEmbeddingLimiter({ now: () => now }));
    const open = QUERY_EMBED_REQUESTS_PER_MINUTE - QUERY_EMBED_RESERVE_PER_MINUTE;
    expect([QUERY_EMBED_REQUESTS_PER_MINUTE, QUERY_EMBED_RESERVE_PER_MINUTE, open]).toEqual([
      333, 83, 250,
    ]);

    // Four heavy organizations, each at its share: the open part fills at 250.
    const heavy: Awaited<ReturnType<typeof call>>[] = [];
    for (const name of ["h1", "h2", "h3", "h4"]) {
      const p = await organization(name);
      heavy.push(
        ...(await Promise.all(
          Array.from({ length: QUERY_EMBED_REQUESTS_PER_MINUTE_PER_ORG }, () =>
            call(p, { query: QUERY }),
          ),
        )),
      );
    }
    expect(embedder.received).toHaveLength(open);
    expect(heavy.filter((r) => r.text.includes(BUSY_NOTE))).toHaveLength(4 * 66 - open);

    // A light organization still gets its first 5 a minute from the reserve, not a 6th.
    for (let i = 0; i < QUERY_EMBED_LIGHT_PER_MINUTE; i++) {
      expect((await call(b, { query: QUERY })).text).not.toContain("Note:");
    }
    expect((await call(b, { query: QUERY })).text).toContain(BUSY_NOTE);

    // More light organizations use up the reserve; then the minute is full for everyone.
    const light: Awaited<ReturnType<typeof call>>[] = [];
    for (let i = 0; i < 16; i++) {
      const p = await organization(`l${i}`);
      for (let j = 0; j < QUERY_EMBED_LIGHT_PER_MINUTE; j++)
        light.push(await call(p, { query: QUERY }));
    }
    expect(embedder.received).toHaveLength(QUERY_EMBED_REQUESTS_PER_MINUTE);
    expect(light.filter((r) => r.text.includes(BUSY_NOTE))).toHaveLength(open + 5 + 80 - 333);
    const fresh = await organization("late");
    expect((await call(fresh, { query: QUERY })).text).toContain(BUSY_NOTE);
    expect(await call(fresh, { query: QUERY, mode: "semantic" })).toEqual({
      isError: true,
      text: "Semantic search is busy across Shoko right now. Use mode keyword or hybrid, or retry later.",
    });
    expect(embedder.received).toHaveLength(QUERY_EMBED_REQUESTS_PER_MINUTE);
    expect(await countedTokens()).toBe(QUERY_EMBED_REQUESTS_PER_MINUTE * COST);

    now += 60_001;
    expect((await call(fresh, { query: QUERY })).text).not.toContain("Note:");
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
    expect(held.text).toContain(BUSY_NOTE);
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

  it("counts a query as the UTF-8 bytes of its NFC form plus 64", () => {
    expect(queryTokenCount("")).toBe(64);
    expect(queryTokenCount("pnpm install")).toBe(12 + 64);
    expect(queryTokenCount("é")).toBe(2 + 64);
    expect(queryTokenCount("😀")).toBe(4 + 64);
    // U+0FB9 is 3 bytes as typed; NFC (which Voyage's tokenizer applies) makes it 6.
    expect(Buffer.byteLength("\u0FB9")).toBe(3);
    expect(queryTokenCount("\u0FB9")).toBe(6 + 64);
  });

  it("sends the NFC form it counted", async () => {
    const embedder = countingEmbedder();
    const call = instance(serviceWith(embedder), createQueryEmbeddingLimiter({ now: () => DAY1 }));
    await call(a, { query: "cafe\u0301" });
    expect(embedder.received).toEqual(["caf\u00e9"]);
    expect(await countedTokens()).toBe(queryTokenCount("caf\u00e9"));
  });
});
