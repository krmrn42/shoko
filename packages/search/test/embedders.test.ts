import { describe, expect, it } from "vitest";
import {
  batchByTokens,
  createEmbedder,
  createVertexEmbedder,
  createVoyageEmbedder,
  embedderResolver,
  EmbeddingError,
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

  it("splits by estimated tokens", () => {
    expect(batchByTokens(["x".repeat(300), "x".repeat(300), "x"], 100, 150)).toEqual([[0], [1, 2]]);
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
    const out = await e.embed(["a", "b", "c"], "document");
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

describe("factory", () => {
  it("picks the configured provider", () => {
    expect(createEmbedder({ provider: "fake", model: "fake", dimensions: 512 }).provider).toBe(
      "fake",
    );
    expect(
      createEmbedder({ provider: "voyage", apiKey: "k", model: "voyage-4-lite", dimensions: 512 }),
    ).toMatchObject({ provider: "voyage", model: "voyage-4-lite", dimensions: 512 });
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
      provider: "voyage",
      apiKey: "k",
      model: "voyage-4-lite",
      dimensions: 512,
    });
    const a = withVoyage({ provider: "voyage", model: "voyage-4-lite", dimensions: 512 });
    expect(a).toBe(withVoyage({ provider: "voyage", model: "voyage-4-lite", dimensions: 512 }));
  });
});
