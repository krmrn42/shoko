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
import { createFakeEmbedder, type EmbedKind, type Embedder, type OnEmbedded } from "./embedder";
import { SearchUnavailableError } from "./errors";
import { cutWithin } from "./chunking";
import { estimateTokens } from "./text";

export { estimateTokens };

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

/**
 * The provider kept answering 429 (or the client-side rate window was full) for longer than
 * the caller's wait budget. Nothing was embedded for the texts of this call; retry after
 * `retryAfterMs`. The sync engine treats this as "continue in a later slice", not a failure.
 */
export class EmbeddingRateLimitedError extends EmbeddingError {
  constructor(
    message: string,
    readonly retryAfterMs: number,
  ) {
    super(message, 429);
    this.name = "EmbeddingRateLimitedError";
  }
}

/**
 * Client-side rate limit for an embedding account (Voyage without a payment method, for
 * example, allows 3 requests and 10K tokens per minute). Requests are spaced to fit a
 * sliding 60-second window, and a 429 blocks the window for its Retry-After.
 */
export interface RateLimitOptions {
  requestsPerMinute?: number | null;
  tokensPerMinute?: number | null;
  /**
   * Longest total time one `embed()` call may spend waiting (window plus Retry-After)
   * before it throws `EmbeddingRateLimitedError`. Keeps a sync slice inside its lease.
   */
  maxWaitMs?: number;
  now?: () => number;
}

const WINDOW_MS = 60_000;
/** Slack so our window and the provider's do not disagree by a few milliseconds. */
const WINDOW_SLACK_MS = 500;

/** Sliding one-minute window of requests and estimated tokens. Exported for tests. */
export class RateWindow {
  private entries: Array<{ at: number; tokens: number }> = [];
  private blockedUntil = 0;
  constructor(
    private readonly rpm: number | null,
    private readonly tpm: number | null,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * 0 when a request of `tokens` may go now (and is recorded with all of them); else ms to
   * wait first. The Voyage embedder never asks for more than the window's tokens per minute
   * (review of PR #474, L2).
   */
  tryAcquire(tokens: number): number {
    const t = this.now();
    this.entries = this.entries.filter((e) => e.at > t - WINDOW_MS);
    let wait = Math.max(0, this.blockedUntil - t);
    if (this.rpm && this.entries.length >= this.rpm) {
      const expires = this.entries[this.entries.length - this.rpm]!.at + WINDOW_MS;
      wait = Math.max(wait, expires - t + WINDOW_SLACK_MS);
    }
    if (this.tpm) {
      let excess = this.entries.reduce((n, e) => n + e.tokens, 0) + tokens - this.tpm;
      for (const e of this.entries) {
        if (excess <= 0) break;
        excess -= e.tokens;
        if (excess <= 0) wait = Math.max(wait, e.at + WINDOW_MS - t + WINDOW_SLACK_MS);
      }
    }
    if (wait > 0) return wait;
    this.entries.push({ at: t, tokens });
    return 0;
  }

  /** The provider said 429: nothing goes out before `ms` from now. */
  block(ms: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + ms);
  }
}

interface WaitBudget {
  window: RateWindow | null;
  /** Epoch ms after which waiting longer throws EmbeddingRateLimitedError. */
  giveUpAt: number;
  now: () => number;
  /** Estimated tokens of this request. */
  tokens: number;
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

/**
 * POST JSON with retries on 429/408/5xx and network errors. Never puts secrets in errors.
 * With a `budget` (document embedding under a rate limit), every request first takes a
 * slot in the rate window, and a 429 waits its full Retry-After (blocking the window) while
 * the wait budget allows; past it, `EmbeddingRateLimitedError` is thrown.
 */
async function postJson(
  fetchImpl: Fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  retry: RetryOptions,
  what: string,
  budget?: WaitBudget,
): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    if (budget?.window) {
      for (;;) {
        const wait = budget.window.tryAcquire(budget.tokens);
        if (wait === 0) break;
        if (budget.now() + wait > budget.giveUpAt) {
          throw new EmbeddingRateLimitedError(`${what} is rate limited; try again later`, wait);
        }
        await retry.sleep(wait);
      }
    }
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
    const retryAfter = Number(res?.headers.get("retry-after"));
    const hinted = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null;
    const backoff = Math.min(retry.maxDelayMs, retry.baseDelayMs * 2 ** attempt);
    if (status === 429 && budget) {
      // Rate limited with a wait budget: wait what the provider asked for, not less. Without
      // a hint, a third of the window (one slot at 3 requests per minute).
      const delay = hinted ?? Math.max(backoff, WINDOW_MS / 3);
      budget.window?.block(delay);
      await res?.body?.cancel().catch(() => undefined);
      if (attempt >= retry.maxRetries || budget.now() + delay > budget.giveUpAt) {
        throw new EmbeddingRateLimitedError(
          `${what} is rate limited (429); try again later`,
          delay,
        );
      }
      // With a window, the next acquire waits for the block.
      if (!budget.window) await retry.sleep(delay);
      continue;
    }
    if (!canRetry || attempt >= retry.maxRetries) {
      const detail = res ? (await res.text().catch(() => "")).slice(0, 300) : String(networkError);
      if (status === 429) {
        throw new EmbeddingRateLimitedError(
          `${what} failed (429): ${detail}`,
          hinted ?? retry.maxDelayMs,
        );
      }
      throw new EmbeddingError(`${what} failed (${status ?? "network error"}): ${detail}`, status);
    }
    const delay =
      hinted !== null
        ? Math.min(retry.maxDelayMs, hinted)
        : backoff / 2 + Math.random() * (backoff / 2);
    await res?.body?.cancel().catch(() => undefined);
    await retry.sleep(delay);
  }
}

/**
 * Most `estimateTokens` one request carries by default. Voyage allows 1M tokens a request
 * for voyage-4-lite, and the estimate never undercounts, so this keeps 3 times under it.
 * Ordinary text goes about as many texts a request as under the old estimate (a third of
 * the characters) and its cap of 100,000.
 */
export const DEFAULT_MAX_BATCH_TOKENS = 300_000;

/**
 * Group texts into batches under both an item cap and a cap on `estimateTokens`. A text
 * past the token cap on its own goes alone.
 */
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
  /**
   * Voyage allows 1,000 inputs and 1M tokens (voyage-4-lite) per request; stay well under
   * (docs.voyageai.com/reference/embeddings-api, read 2026-12-08).
   */
  maxBatchItems?: number;
  /** Most `estimateTokens` a request carries. Default `DEFAULT_MAX_BATCH_TOKENS`. */
  maxBatchTokens?: number;
  fetch?: Fetch;
  retry?: Partial<RetryOptions>;
  /** Client-side rate limit for this account (document embedding in the worker). */
  rateLimit?: RateLimitOptions;
  baseUrl?: string;
}

export function createVoyageEmbedder(options: VoyageOptions): Embedder {
  const model = options.model ?? "voyage-4-lite";
  const dimensions = options.dimensions ?? 512;
  const fetchImpl = options.fetch ?? fetch;
  const retry = { ...defaultRetry, ...options.retry };
  const url = `${options.baseUrl ?? "https://api.voyageai.com"}/v1/embeddings`;
  const maxItems = options.maxBatchItems ?? 128;
  const limit = options.rateLimit;
  const tpm = limit?.tokensPerMinute ?? null;
  // One request must fit the per-minute token budget, or it could never succeed.
  const maxTokens = Math.min(options.maxBatchTokens ?? DEFAULT_MAX_BATCH_TOKENS, tpm ?? Infinity);
  const clock = limit?.now ?? Date.now;
  const window =
    limit && (limit.requestsPerMinute || tpm)
      ? new RateWindow(limit.requestsPerMinute ?? null, tpm, clock)
      : null;
  return {
    provider: "voyage",
    model,
    dimensions,
    async embed(texts: string[], kind: EmbedKind, onEmbedded?: OnEmbedded) {
      const out = new Array<number[]>(texts.length);
      const giveUpAt = limit ? clock() + (limit.maxWaitMs ?? 120_000) : 0;
      // A text whose estimate is over what one request may carry (only under a tokens-per-
      // minute cap below 2 x a chunk's bytes, as on an account without a payment method) is
      // sent from its start, as much as fits, so no request is over the window's minute and
      // the window is charged what is sent (review of PR #474, L2).
      const sent = texts.map((t) =>
        estimateTokens(t) > maxTokens ? cutWithin(t, maxTokens, "head") : t,
      );
      for (const batch of batchByTokens(sent, maxItems, maxTokens)) {
        const body = {
          input: batch.map((i) => sent[i]!),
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
          limit
            ? {
                window,
                giveUpAt,
                now: clock,
                tokens: batch.reduce((n, i) => n + estimateTokens(sent[i]!), 0),
              }
            : undefined,
        )) as { data?: Array<{ embedding: unknown; index: number }> };
        // Answered: embedded and paid for, even if the vectors then fail the checks.
        onEmbedded?.(batch);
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
    async embed(texts: string[], kind: EmbedKind, onEmbedded?: OnEmbedded) {
      const out = new Array<number[]>(texts.length);
      let next = 0;
      let failed = false;
      const work = async () => {
        while (!failed && next < texts.length) {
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
          // Answered: embedded and paid for, even if the vector then fails the check.
          onEmbedded?.([i]);
          const values = checkVector(
            res.predictions?.[0]?.embeddings?.values,
            dimensions,
            "Vertex",
          );
          // Truncated (MRL) gemini vectors are not unit length; normalise for cosine.
          out[i] = normalize(values);
        }
      };
      // On a failure no worker starts another request, and the call settles only once the
      // requests in flight have: each is reported before the caller learns of the failure,
      // and nothing is reported after (`OnEmbedded`).
      const workers = Array.from({ length: Math.min(concurrency, texts.length) }, () =>
        work().catch((error: unknown) => {
          failed = true;
          throw error;
        }),
      );
      const settled = await Promise.allSettled(workers);
      const rejected = settled.find((r) => r.status === "rejected");
      if (rejected) throw rejected.reason;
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
export function createEmbedder(
  embedding: Config["embedding"],
  rateLimit?: RateLimitOptions,
): Embedder {
  switch (embedding.provider) {
    case "voyage":
      return createVoyageEmbedder({
        apiKey: embedding.apiKey,
        model: embedding.model,
        dimensions: embedding.dimensions,
        ...(rateLimit ? { rateLimit } : {}),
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
    /** Document embedding in the worker: respect the account's rate limit. */
    rateLimit?: RateLimitOptions;
    /** The HTTP client (tests fake the provider at this edge). */
    fetch?: Fetch;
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
        ...(extra.fetch ? { fetch: extra.fetch } : {}),
        ...(extra.rateLimit ? { rateLimit: extra.rateLimit } : {}),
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
        ...(extra.fetch ? { fetch: extra.fetch } : {}),
      });
    }
    cache.set(key, embedder);
    return embedder;
  };
}
