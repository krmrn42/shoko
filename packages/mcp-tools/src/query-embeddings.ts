/**
 * Bounds on embedding search queries (issue #354; D5: searches are unmetered but
 * rate-limited). Every `semantic` and `hybrid` search embeds its query with the provider
 * that embedded the library, and production's Voyage account is shared with every tenant's
 * syncs. Two bounds, checked in this order before anything is sent:
 *
 * 1. **Per organization per UTC day**, in Postgres (`counters`, key
 *    `query-embed-tokens:<day>:<organization>`), so every mcp instance shares it:
 *    `QUERY_EMBED_DAILY_TOKENS`, counted with `queryTokenCount`, which never counts less
 *    than the provider does. At $0.02 per million tokens that is at most $0.20 a day of
 *    Voyage per organization. A refused query takes nothing; a query whose embedding fails
 *    is given back.
 * 2. **Per instance per minute**, in process memory: `QUERY_EMBED_REQUESTS_PER_MINUTE`, so
 *    all instances together send at most `QUERY_EMBED_REQUESTS_PER_MINUTE_ALL_INSTANCES`,
 *    half of Voyage tier 1's 2,000, and syncs keep the rest. A 429 from the provider holds
 *    this instance's query embeddings back for its Retry-After (at most a minute).
 *
 * Refused, the embedding throws `QueryEmbeddingLimitError`: `hybrid` falls back to keyword
 * with a note that says why, `semantic` answers with its message.
 */
import type { Database } from "@shoko/db";
import { consumeCounter, refundCounter } from "@shoko/db/counters";
import {
  EmbeddingRateLimitedError,
  QueryEmbeddingLimitError,
  RateWindow,
  type Embedder,
} from "@shoko/search";

/** Tokens of query text one organization may embed in a UTC day, on every plan. */
export const QUERY_EMBED_DAILY_TOKENS = 10_000_000;

/** Query embeddings all mcp instances together may send in a minute (Voyage tier 1: 2,000). */
export const QUERY_EMBED_REQUESTS_PER_MINUTE_ALL_INSTANCES = 1000;

/** `max_instance_count` of the mcp service in infra/services.tf (a test keeps them equal). */
export const MCP_MAX_INSTANCES = 3;

/** Query embeddings one mcp instance may send in a minute. */
export const QUERY_EMBED_REQUESTS_PER_MINUTE = Math.floor(
  QUERY_EMBED_REQUESTS_PER_MINUTE_ALL_INSTANCES / MCP_MAX_INSTANCES,
);

/**
 * Room for what the provider adds to a query: Voyage prepends "Represent the query for
 * retrieving supporting documents: " to `input_type: query` (57 ASCII bytes;
 * docs.voyageai.com/docs/embeddings, read 2026-12-03; whether its tokens are billed is not
 * documented, so they are counted) and the tokenizer adds its special tokens.
 */
const QUERY_OVERHEAD_TOKENS = 64;

/**
 * What one query counts against the daily bound: its UTF-8 bytes plus 64. Never fewer than
 * the provider's tokens: Voyage's tokens per character were measured at 0.24 to 0.33 for
 * prose and code and at most 0.9 for dense text (kb/infra.md), and a character is at least
 * one byte. A typical 60-character question counts 124; the longest query, 1,000 characters
 * of ASCII, 1,064.
 */
export function queryTokenCount(query: string): number {
  return Buffer.byteLength(query, "utf8") + QUERY_OVERHEAD_TOKENS;
}

const DAY_MS = 24 * 60 * 60_000;
/** Longer than a day, so a day's window never restarts; the next day has its own key. */
const WINDOW_MS = DAY_MS + 2 * 60 * 60_000;
/** The longest a provider's 429 holds this instance's queries back. */
const MAX_HOLD_MS = 60_000;

const fmt = (n: number) => n.toLocaleString("en-US");

export interface QueryEmbeddingLimiterOptions {
  dailyTokens?: number;
  requestsPerMinute?: number;
  now?: () => number;
}

export interface QueryEmbeddingLimiter {
  /** Embed `query` for `organizationId` within the bounds, or throw QueryEmbeddingLimitError. */
  embed(input: {
    db: Database;
    organizationId: string;
    embedder: Embedder;
    query: string;
  }): Promise<number[]>;
}

/** One per process: the per-minute window is this instance's. */
export function createQueryEmbeddingLimiter(
  options: QueryEmbeddingLimiterOptions = {},
): QueryEmbeddingLimiter {
  const dailyTokens = options.dailyTokens ?? QUERY_EMBED_DAILY_TOKENS;
  const now = options.now ?? Date.now;
  const window = new RateWindow(
    options.requestsPerMinute ?? QUERY_EMBED_REQUESTS_PER_MINUTE,
    null,
    now,
  );
  const allowance = `today's semantic search allowance (${fmt(dailyTokens)} query tokens a UTC day)`;
  const daily = new QueryEmbeddingLimitError(
    `Your organization has used ${allowance}. Use mode keyword or hybrid, or wait until 00:00 UTC.`,
    `Your organization has used ${allowance}; it resets at 00:00 UTC.`,
  );
  const busy = new QueryEmbeddingLimitError(
    "Semantic search is busy across Shoko right now. Use mode keyword or hybrid, or retry in a minute.",
    "Semantic search is busy across Shoko right now; retry in a minute.",
  );

  return {
    async embed({ db, organizationId, embedder, query }) {
      const at = new Date(now());
      const day = at.toISOString().slice(0, 10);
      const counter = {
        key: `query-embed-tokens:${day}:${organizationId}`,
        windowMs: WINDOW_MS,
        amount: queryTokenCount(query),
      };
      const taken = await consumeCounter(db, { ...counter, max: dailyTokens, now: at });
      if (!taken.allowed) throw daily;
      const giveBack = () => refundCounter(db, { ...counter, resetAt: taken.resetAt });
      // The organization's day first: an organization past it must not use up this
      // instance's minute for others.
      if (window.tryAcquire(0) > 0) {
        await giveBack();
        throw busy;
      }
      try {
        const [vector] = await embedder.embed([query], "query");
        return vector!;
      } catch (error) {
        if (error instanceof EmbeddingRateLimitedError) {
          window.block(Math.min(error.retryAfterMs, MAX_HOLD_MS));
        }
        // The embedding error is what the caller must see; a refund that fails leaves the
        // query counted, which errs on the safe side.
        await giveBack().catch(() => undefined);
        throw error;
      }
    },
  };
}
