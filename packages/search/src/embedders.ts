/**
 * D13 embedding providers behind the `Embedder` interface (512 dimensions).
 *
 * - Voyage `voyage-4-lite`: production. Batched by count and by an estimated token budget,
 *   `input_type` document/query, retries 429/5xx/network errors with backoff.
 * - Vertex `gemini-embedding-001`: fallback, Application Default Credentials. Vertex takes
 *   one input per request for this model, so texts are sent with bounded concurrency.
 * - fake: deterministic, offline (index.ts).
 */
import type { Config, EmbeddingProvider } from "@shoko/config";
import { createFakeEmbedder, type EmbedKind, type Embedder } from "./embedder";
import { SearchUnavailableError } from "./errors";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class EmbeddingError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "EmbeddingError";
  }
}

export interface RetryOptions {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  sleep: (ms: number) => Promise<void>;
}

const defaultRetry: RetryOptions = {
  maxRetries: 6,
  baseDelayMs: 1000,
  maxDelayMs: 30_000,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

const retryable = (status: number) => status === 429 || status === 408 || status >= 500;

/** POST JSON with retries on 429/408/5xx and network errors. Never puts secrets in errors. */
async function postJson(
  fetchImpl: Fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  retry: RetryOptions,
  what: string,
): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    let res: Response | undefined;
    let networkError: unknown;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      networkError = error;
    }
    if (res?.ok) return res.json();
    const status = res?.status;
    const canRetry = status === undefined || retryable(status);
    if (!canRetry || attempt >= retry.maxRetries) {
      const detail = res ? (await res.text().catch(() => "")).slice(0, 300) : String(networkError);
      throw new EmbeddingError(`${what} failed (${status ?? "network error"}): ${detail}`, status);
    }
    const retryAfter = Number(res?.headers.get("retry-after"));
    const backoff = Math.min(retry.maxDelayMs, retry.baseDelayMs * 2 ** attempt);
    const delay =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retry.maxDelayMs, retryAfter * 1000)
        : backoff / 2 + Math.random() * (backoff / 2);
    await res?.body?.cancel().catch(() => undefined);
    await retry.sleep(delay);
  }
}

/** Conservative token estimate (code is token-dense): about 3 characters per token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3);
}

/** Group texts into batches under both an item cap and an estimated-token cap. */
export function batchByTokens(texts: string[], maxItems: number, maxTokens: number): number[][] {
  const batches: number[][] = [];
  let current: number[] = [];
  let tokens = 0;
  texts.forEach((text, i) => {
    const t = estimateTokens(text);
    if (current.length > 0 && (current.length >= maxItems || tokens + t > maxTokens)) {
      batches.push(current);
      current = [];
      tokens = 0;
    }
    current.push(i);
    tokens += t;
  });
  if (current.length > 0) batches.push(current);
  return batches;
}

function checkVector(v: unknown, dimensions: number, what: string): number[] {
  if (!Array.isArray(v) || v.length !== dimensions) {
    throw new EmbeddingError(`${what} returned a vector of the wrong size`);
  }
  return v as number[];
}

export interface VoyageOptions {
  apiKey: string;
  model?: string;
  dimensions?: number;
  /** Voyage allows 1,000 inputs and 1M tokens (voyage-4-lite) per request; stay well under. */
  maxBatchItems?: number;
  maxBatchTokens?: number;
  fetch?: Fetch;
  retry?: Partial<RetryOptions>;
  baseUrl?: string;
}

export function createVoyageEmbedder(options: VoyageOptions): Embedder {
  const model = options.model ?? "voyage-4-lite";
  const dimensions = options.dimensions ?? 512;
  const fetchImpl = options.fetch ?? fetch;
  const retry = { ...defaultRetry, ...options.retry };
  const url = `${options.baseUrl ?? "https://api.voyageai.com"}/v1/embeddings`;
  const maxItems = options.maxBatchItems ?? 128;
  const maxTokens = options.maxBatchTokens ?? 100_000;
  return {
    provider: "voyage",
    model,
    dimensions,
    async embed(texts: string[], kind: EmbedKind) {
      const out = new Array<number[]>(texts.length);
      for (const batch of batchByTokens(texts, maxItems, maxTokens)) {
        const body = {
          input: batch.map((i) => texts[i]!),
          model,
          input_type: kind,
          output_dimension: dimensions,
          output_dtype: "float",
          truncation: true,
        };
        const res = (await postJson(
          fetchImpl,
          url,
          { Authorization: `Bearer ${options.apiKey}` },
          body,
          retry,
          "Voyage embeddings",
        )) as { data?: Array<{ embedding: unknown; index: number }> };
        if (!res.data || res.data.length !== batch.length) {
          throw new EmbeddingError("Voyage embeddings returned the wrong number of vectors");
        }
        for (const item of res.data) {
          out[batch[item.index]!] = checkVector(item.embedding, dimensions, "Voyage");
        }
      }
      return out;
    },
  };
}

export interface VertexOptions {
  project: string;
  location?: string;
  model?: string;
  dimensions?: number;
  /** Defaults to Application Default Credentials via google-auth-library. */
  getAccessToken?: () => Promise<string>;
  concurrency?: number;
  fetch?: Fetch;
  retry?: Partial<RetryOptions>;
}

function adcTokenProvider(): () => Promise<string> {
  let auth: Promise<{ getAccessToken(): Promise<string | null | undefined> }> | undefined;
  return async () => {
    auth ??= import("google-auth-library").then(
      ({ GoogleAuth }) =>
        new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] }),
    );
    const token = await (await auth).getAccessToken();
    if (!token) throw new EmbeddingError("No Google Cloud access token (ADC)");
    return token;
  };
}

function normalize(v: number[]): number[] {
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

export function createVertexEmbedder(options: VertexOptions): Embedder {
  const location = options.location ?? "us-central1";
  const model = options.model ?? "gemini-embedding-001";
  const dimensions = options.dimensions ?? 512;
  const fetchImpl = options.fetch ?? fetch;
  const retry = { ...defaultRetry, ...options.retry };
  const token = options.getAccessToken ?? adcTokenProvider();
  const concurrency = options.concurrency ?? 4;
  const url = `https://${location}-aiplatform.googleapis.com/v1/projects/${options.project}/locations/${location}/publishers/google/models/${model}:predict`;
  return {
    provider: "vertex",
    model,
    dimensions,
    async embed(texts: string[], kind: EmbedKind) {
      const out = new Array<number[]>(texts.length);
      let next = 0;
      const work = async () => {
        while (next < texts.length) {
          const i = next++;
          const res = (await postJson(
            fetchImpl,
            url,
            { Authorization: `Bearer ${await token()}` },
            {
              instances: [
                {
                  content: texts[i],
                  task_type: kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
                },
              ],
              parameters: { outputDimensionality: dimensions, autoTruncate: true },
            },
            retry,
            "Vertex embeddings",
          )) as { predictions?: Array<{ embeddings?: { values?: unknown } }> };
          const values = checkVector(
            res.predictions?.[0]?.embeddings?.values,
            dimensions,
            "Vertex",
          );
          // Truncated (MRL) gemini vectors are not unit length; normalise for cosine.
          out[i] = normalize(values);
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, texts.length) }, work));
      return out;
    },
  };
}

export interface EmbeddingSpec {
  provider: EmbeddingProvider;
  model: string;
  dimensions: number;
}

/** The embedder configured for this deployment (used for new libraries and ingestion). */
export function createEmbedder(embedding: Config["embedding"]): Embedder {
  switch (embedding.provider) {
    case "voyage":
      return createVoyageEmbedder({
        apiKey: embedding.apiKey,
        model: embedding.model,
        dimensions: embedding.dimensions,
      });
    case "vertex":
      return createVertexEmbedder({
        project: embedding.project,
        location: embedding.location,
        model: embedding.model,
        dimensions: embedding.dimensions,
      });
    case "fake":
      return createFakeEmbedder(embedding.dimensions);
  }
}

/**
 * An embedder for a library recorded with `spec` (D13: the provider is recorded per
 * library). Query vectors must come from the same model that embedded the documents, so a
 * library whose provider this deployment has no credentials for cannot be searched
 * semantically; keyword search and grep still work.
 */
export function embedderResolver(
  embedding: Config["embedding"],
  extra: {
    voyageApiKey?: string | null;
    vertexProject?: string | null;
    /** Query-time callers want a short retry budget, not minutes of backoff. */
    retry?: Partial<RetryOptions>;
  } = {},
): (spec: EmbeddingSpec) => Embedder {
  const cache = new Map<string, Embedder>();
  return (spec) => {
    const key = `${spec.provider}:${spec.model}:${spec.dimensions}`;
    const hit = cache.get(key);
    if (hit) return hit;
    let embedder: Embedder;
    if (spec.provider === "fake") embedder = createFakeEmbedder(spec.dimensions);
    else if (spec.provider === "voyage") {
      const apiKey = embedding.provider === "voyage" ? embedding.apiKey : extra.voyageApiKey;
      if (!apiKey)
        throw new SearchUnavailableError(
          "Semantic search is unavailable for this library (its embedding provider is not configured). Use mode keyword or grep.",
        );
      embedder = createVoyageEmbedder({
        apiKey,
        model: spec.model,
        dimensions: spec.dimensions,
        retry: extra.retry,
      });
    } else {
      const project = embedding.provider === "vertex" ? embedding.project : extra.vertexProject;
      if (!project)
        throw new SearchUnavailableError(
          "Semantic search is unavailable for this library (its embedding provider is not configured). Use mode keyword or grep.",
        );
      embedder = createVertexEmbedder({
        project,
        location: embedding.provider === "vertex" ? embedding.location : undefined,
        model: spec.model,
        dimensions: spec.dimensions,
        retry: extra.retry,
      });
    }
    cache.set(key, embedder);
    return embedder;
  };
}
