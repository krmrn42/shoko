import { describe, expect, it } from "vitest";
import {
  batchByTokens,
  createEmbedder,
  createVertexEmbedder,
  createVoyageEmbedder,
  embedderResolver,
  EmbeddingError,
  EmbeddingRateLimitedError,
  QUERY_EMBED_RETRY,
  queryEmbedderResolver,
  RateWindow,
  SearchUnavailableError,
} from "../src/index";

type Call = { url: string; body: Record<string, unknown>; headers: Headers };

function mockFetch(responder: (call: Call, n: number) => Response) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const call = { url, body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) };
    calls.push(call);
    return responder(call, calls.length);
  };
  return { fetch, calls };
}

const vec = (dim: number, seed = 1) => Array.from({ length: dim }, (_, i) => ((i + seed) % 7) - 3);
const noSleep = { sleep: async () => undefined };

describe("Voyage embedder", () => {
  it("batches by count and tokens, sends input_type and 512 dims, keeps order", async () => {
    const { fetch, calls } = mockFetch((call) => {
      const input = call.body.input as string[];
      return Response.json({
        data: input.map((_, index) => ({ embedding: vec(512, index), index })).reverse(),
        usage: { total_tokens: 10 },
      });
    });
    const e = createVoyageEmbedder({ apiKey: "k", fetch, maxBatchItems: 2, retry: noSleep });
    const texts = ["a", "b", "c", "d", "e"];
    const out = await e.embed(texts, "document");
    expect(calls).toHaveLength(3);
    expect(calls[0]!.url).toBe("https://api.voyageai.com/v1/embeddings");
    expect(calls[0]!.body).toMatchObject({
      model: "voyage-4-lite",
      input_type: "document",
      output_dimension: 512,
      input: ["a", "b"],
    });
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer k");
    expect(out[1]).toEqual(vec(512, 1));
    expect(out[4]).toEqual(vec(512, 0));
    await e.embed(["q"], "query");
    expect(calls.at(-1)!.body.input_type).toBe("query");
  });

  it("reports each request that returned vectors, and none that was refused", async () => {
    const { fetch } = mockFetch((call, n) => {
      if (n === 2) return new Response("slow down", { status: 429 });
      const input = call.body.input as string[];
      return Response.json({ data: input.map((_, index) => ({ embedding: vec(512), index })) });
    });
    const e = createVoyageEmbedder({
      apiKey: "k",
      fetch,
      maxBatchItems: 2,
      retry: { ...noSleep, maxRetries: 0 },
    });
    const reported: number[][] = [];
    await expect(
      e.embed(["a", "b", "c", "d"], "document", (i) => reported.push(i)),
    ).rejects.toBeInstanceOf(EmbeddingRateLimitedError);
    // The first request (a, b) is embedded and paid for; the refused one (c, d) is not.
    expect(reported).toEqual([[0, 1]]);
  });

  it("splits by estimated tokens: UTF-8 bytes of the NFC form (#400)", () => {
    expect(batchByTokens(["x".repeat(100), "x".repeat(100), "x"], 100, 150)).toEqual([[0], [1, 2]]);
    // U+0FB9 is 6 after NFC: 20 of them are 120, so 30 more bytes fit 150 and 31 do not.
    const dense = "\u0FB9".repeat(20);
    expect(batchByTokens([dense, "x".repeat(30)], 100, 150)).toEqual([[0, 1]]);
    expect(batchByTokens([dense, "x".repeat(31)], 100, 150)).toEqual([[0], [1]]);
  });

  it("retries 429 and 5xx with backoff, honouring Retry-After", async () => {
    const delays: number[] = [];
    const { fetch, calls } = mockFetch((_c, n) =>
      n === 1
        ? new Response("slow down", { status: 429, headers: { "retry-after": "2" } })
        : n === 2
          ? new Response("oops", { status: 503 })
          : Response.json({ data: [{ embedding: vec(512), index: 0 }] }),
    );
    const e = createVoyageEmbedder({
      apiKey: "k",
      fetch,
      retry: { sleep: async (ms) => void delays.push(ms), baseDelayMs: 100 },
    });
    await e.embed(["a"], "query");
    expect(calls).toHaveLength(3);
    expect(delays[0]).toBe(2000);
    expect(delays[1]).toBeGreaterThan(0);
  });

  it("query embedding sends one request and never retries, 429 or 5xx (issue #354)", async () => {
    const rateLimited = mockFetch(
      () => new Response("rate limited", { status: 429, headers: { "retry-after": "7" } }),
    );
    const resolve = queryEmbedderResolver(
      {
        provider: "voyage",
        apiKey: "k",
        model: "voyage-4-lite",
        dimensions: 512,
        requestsPerMinute: null,
        tokensPerMinute: null,
      },
      { fetch: rateLimited.fetch },
    );
    const err = await resolve({ provider: "voyage", model: "voyage-4-lite", dimensions: 512 })
      .embed(["q"], "query")
      .catch((x: unknown) => x);
    expect(err).toBeInstanceOf(EmbeddingRateLimitedError);
    expect((err as EmbeddingRateLimitedError).retryAfterMs).toBe(7000);
    expect(rateLimited.calls).toHaveLength(1);

    const failing = mockFetch(() => new Response("oops", { status: 503 }));
    const e = createVoyageEmbedder({
      apiKey: "k",
      fetch: failing.fetch,
      retry: { ...QUERY_EMBED_RETRY, ...noSleep },
    });
    await expect(e.embed(["q"], "query")).rejects.toThrow(/503/);
    expect(failing.calls).toHaveLength(1);
  });

  it("fails fast on 4xx without leaking the key", async () => {
    const { fetch, calls } = mockFetch(() =>
      Response.json({ detail: "bad model" }, { status: 400 }),
    );
    const e = createVoyageEmbedder({ apiKey: "secret-key", fetch, retry: noSleep });
    const err = await e.embed(["a"], "query").catch((x: unknown) => x);
    expect(err).toBeInstanceOf(EmbeddingError);
    expect(String((err as Error).message)).not.toContain("secret-key");
    expect(calls).toHaveLength(1);
  });

  it("gives up after maxRetries", async () => {
    const { fetch, calls } = mockFetch(() => new Response("", { status: 500 }));
    const e = createVoyageEmbedder({ apiKey: "k", fetch, retry: { ...noSleep, maxRetries: 2 } });
    await expect(e.embed(["a"], "query")).rejects.toThrow(/500/);
    expect(calls).toHaveLength(3);
  });

  it("rejects vectors of the wrong size", async () => {
    const { fetch } = mockFetch(() => Response.json({ data: [{ embedding: [1, 2], index: 0 }] }));
    const e = createVoyageEmbedder({ apiKey: "k", fetch, retry: noSleep });
    await expect(e.embed(["a"], "query")).rejects.toThrow(/wrong size/);
  });
});

describe("Vertex embedder", () => {
  it("sends one instance per request with task types and normalises", async () => {
    const { fetch, calls } = mockFetch(() =>
      Response.json({ predictions: [{ embeddings: { values: vec(512) } }] }),
    );
    const e = createVertexEmbedder({
      project: "p",
      fetch,
      getAccessToken: async () => "tok",
      retry: noSleep,
    });
    const reported: number[][] = [];
    const out = await e.embed(["a", "b", "c"], "document", (i) => reported.push(i));
    expect(reported.flat().sort()).toEqual([0, 1, 2]);
    expect(calls).toHaveLength(3);
    expect(calls[0]!.url).toBe(
      "https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/gemini-embedding-001:predict",
    );
    expect(calls[0]!.body).toMatchObject({
      instances: [{ task_type: "RETRIEVAL_DOCUMENT" }],
      parameters: { outputDimensionality: 512 },
    });
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer tok");
    expect(Math.hypot(...out[0]!)).toBeCloseTo(1, 6);
    await e.embed(["q"], "query");
    expect((calls.at(-1)!.body.instances as Array<{ task_type: string }>)[0]!.task_type).toBe(
      "RETRIEVAL_QUERY",
    );
  });
});

describe("embedding progress (OnEmbedded)", () => {
  it("Vertex reports the requests in flight when one fails, all before embed() settles", async () => {
    const sent: string[] = [];
    const fetch = async (_url: string, init?: RequestInit) => {
      const content = JSON.parse(String(init?.body)).instances[0].content as string;
      sent.push(content);
      if (content === "bad") return new Response("no", { status: 400 });
      await new Promise((r) => setTimeout(r, 20));
      return Response.json({ predictions: [{ embeddings: { values: vec(512) } }] });
    };
    const e = createVertexEmbedder({
      project: "p",
      fetch,
      getAccessToken: async () => "tok",
      retry: noSleep,
      concurrency: 4,
    });
    const reported: number[] = [];
    let settled = false;
    const late: number[] = [];
    await expect(
      e.embed(["bad", "a", "b", "c", "d", "e"], "document", (i) =>
        (settled ? late : reported).push(...i),
      ),
    ).rejects.toBeInstanceOf(EmbeddingError);
    settled = true;
    await new Promise((r) => setTimeout(r, 60));
    // The three requests in flight beside the failed one are reported, before the call
    // settled; nothing new is started after the failure, and nothing is reported after.
    expect(reported.sort()).toEqual([1, 2, 3]);
    expect(late).toEqual([]);
    expect(sent.sort()).toEqual(["a", "b", "bad", "c"]);
  });

  it("Voyage reports an answered request even when its vectors fail the check", async () => {
    const { fetch } = mockFetch(() => Response.json({ data: [] }));
    const e = createVoyageEmbedder({ apiKey: "k", fetch, retry: noSleep });
    const reported: number[][] = [];
    await expect(e.embed(["a", "b"], "document", (i) => reported.push(i))).rejects.toThrow(
      "wrong number of vectors",
    );
    expect(reported).toEqual([[0, 1]]);
  });
});

const voyageConfig = {
  provider: "voyage" as const,
  apiKey: "k",
  model: "voyage-4-lite",
  dimensions: 512,
  requestsPerMinute: null,
  tokensPerMinute: null,
};

describe("Voyage under an account rate limit", () => {
  /** A fake clock that sleep() advances. */
  function clock() {
    let t = 1_000_000;
    const sleeps: number[] = [];
    return {
      now: () => t,
      sleep: async (ms: number) => {
        sleeps.push(ms);
        t += ms;
      },
      sleeps,
    };
  }
  const ok = (call: { body: Record<string, unknown> }) =>
    Response.json({
      data: (call.body.input as string[]).map((_, index) => ({ embedding: vec(512), index })),
    });

  it("spaces requests to fit 3 per minute and caps a request at the token budget", async () => {
    const c = clock();
    const { fetch, calls } = mockFetch((call) => ok(call));
    const e = createVoyageEmbedder({
      apiKey: "k",
      fetch,
      retry: { sleep: c.sleep },
      rateLimit: { requestsPerMinute: 3, tokensPerMinute: 10_000, now: c.now, maxWaitMs: 300_000 },
    });
    // 4 texts of 4K estimated tokens: two fit one 10K-token request, so 2 requests, and
    // the second must wait for the window (8K + 8K > 10K).
    const text = "x".repeat(4_000);
    await e.embed([text, text, text, text], "document");
    expect(calls).toHaveLength(2);
    expect((calls[0]!.body.input as string[]).length).toBe(2);
    expect(c.sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(60_000);
    // Three small requests then a fourth: the fourth waits for the oldest to leave.
    const c2 = clock();
    const f2 = mockFetch((call) => ok(call));
    const e2 = createVoyageEmbedder({
      apiKey: "k",
      fetch: f2.fetch,
      maxBatchItems: 1,
      retry: { sleep: c2.sleep },
      rateLimit: { requestsPerMinute: 3, now: c2.now },
    });
    await e2.embed(["a", "b", "c"], "document");
    expect(c2.sleeps).toEqual([]);
    await e2.embed(["d"], "document");
    expect(c2.sleeps.length).toBe(1);
    expect(c2.sleeps[0]).toBeGreaterThanOrEqual(60_000);
  });

  it("waits a 429's full Retry-After, then throws EmbeddingRateLimitedError past the budget", async () => {
    const c = clock();
    let n = 0;
    const { fetch, calls } = mockFetch((call) =>
      ++n === 1
        ? new Response("rate limited", { status: 429, headers: { "retry-after": "45" } })
        : ok(call),
    );
    const e = createVoyageEmbedder({
      apiKey: "k",
      fetch,
      retry: { sleep: c.sleep },
      rateLimit: { requestsPerMinute: 3, now: c.now, maxWaitMs: 120_000 },
    });
    await e.embed(["a"], "document");
    expect(calls).toHaveLength(2);
    expect(c.sleeps[0]).toBeGreaterThanOrEqual(45_000);

    const c2 = clock();
    const f2 = mockFetch(
      () => new Response("rate limited", { status: 429, headers: { "retry-after": "50" } }),
    );
    const e2 = createVoyageEmbedder({
      apiKey: "k",
      fetch: f2.fetch,
      retry: { sleep: c2.sleep },
      rateLimit: { requestsPerMinute: 3, now: c2.now, maxWaitMs: 120_000 },
    });
    const err = await e2.embed(["a"], "document").catch((x: unknown) => x);
    expect(err).toBeInstanceOf(EmbeddingRateLimitedError);
    expect((err as EmbeddingRateLimitedError).retryAfterMs).toBeGreaterThan(0);
    // Bounded: it never waited past the budget.
    expect(c2.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(120_000);
  });

  it("RateWindow counts requests and tokens over a sliding minute", () => {
    let t = 0;
    const w = new RateWindow(2, 1000, () => t);
    expect(w.tryAcquire(400)).toBe(0);
    expect(w.tryAcquire(400)).toBe(0);
    expect(w.tryAcquire(1)).toBeGreaterThan(59_000); // third request in the minute
    t = 61_000;
    expect(w.tryAcquire(900)).toBe(0);
    t = 62_000;
    expect(w.tryAcquire(200)).toBeGreaterThan(58_000); // 900 + 200 > 1000
    w.block(120_000);
    t = 130_000;
    expect(w.tryAcquire(1)).toBeGreaterThan(50_000);
  });
});

describe("factory", () => {
  it("picks the configured provider", () => {
    expect(createEmbedder({ provider: "fake", model: "fake", dimensions: 512 }).provider).toBe(
      "fake",
    );
    expect(createEmbedder({ ...voyageConfig, apiKey: "k" })).toMatchObject({
      provider: "voyage",
      model: "voyage-4-lite",
      dimensions: 512,
    });
    expect(
      createEmbedder({
        provider: "vertex",
        project: "p",
        location: "us-central1",
        model: "gemini-embedding-001",
        dimensions: 512,
      }).provider,
    ).toBe("vertex");
  });

  it("resolves a library's recorded provider, or says semantic search is unavailable", () => {
    const resolve = embedderResolver({ provider: "fake", model: "fake", dimensions: 512 });
    expect(resolve({ provider: "fake", model: "fake", dimensions: 512 }).provider).toBe("fake");
    expect(() => resolve({ provider: "voyage", model: "voyage-4-lite", dimensions: 512 })).toThrow(
      SearchUnavailableError,
    );
    const withVoyage = embedderResolver({
      ...voyageConfig,
      apiKey: "k",
      model: "voyage-4-lite",
      dimensions: 512,
    });
    const a = withVoyage({ provider: "voyage", model: "voyage-4-lite", dimensions: 512 });
    expect(a).toBe(withVoyage({ provider: "voyage", model: "voyage-4-lite", dimensions: 512 }));
  });
});
