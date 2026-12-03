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
 * 2. **Per instance per minute**, in process memory (`InstanceMinute`):
 *    `QUERY_EMBED_REQUESTS_PER_MINUTE`, so all instances together send at most
 *    `QUERY_EMBED_REQUESTS_PER_MINUTE_ALL_INSTANCES`, half of Voyage tier 1's 2,000, and
 *    syncs keep the rest. The minute is shared fairly (review of PR #359): one organization
 *    takes at most `QUERY_EMBED_REQUESTS_PER_MINUTE_PER_ORG` of it, and the last
 *    `QUERY_EMBED_RESERVE_PER_MINUTE` are kept for organizations that sent fewer than
 *    `QUERY_EMBED_LIGHT_PER_MINUTE` in the minute, so a few organizations cannot take
 *    semantic search away from everyone else. A 429 from the provider holds this instance's
 *    query embeddings back for its Retry-After (at most a minute).
 *
 * Refused, the embedding throws `QueryEmbeddingLimitError`: `hybrid` falls back to keyword
 * with a note that says why, `semantic` answers with its message. Refusals are counted, and
 * `onRefused` gets the counts at most once a minute (apps/mcp logs them; no query text, no
 * organization), so saturation is visible in the logs.
 */
import type { Database } from "@shoko/db";
import { consumeCounter, refundCounter } from "@shoko/db/counters";
import { EmbeddingRateLimitedError, QueryEmbeddingLimitError, type Embedder } from "@shoko/search";

/** Tokens of query text one organization may embed in a UTC day, on every plan. */
export const QUERY_EMBED_DAILY_TOKENS = 10_000_000;

/** Query embeddings all mcp instances together may send in a minute (Voyage tier 1: 2,000). */
export const QUERY_EMBED_REQUESTS_PER_MINUTE_ALL_INSTANCES = 1000;

/** `max_instance_count` of the mcp service in infra/services.tf (a test keeps them equal). */
export const MCP_MAX_INSTANCES = 3;

/** Query embeddings one mcp instance may send in a minute (333). */
export const QUERY_EMBED_REQUESTS_PER_MINUTE = Math.floor(
  QUERY_EMBED_REQUESTS_PER_MINUTE_ALL_INSTANCES / MCP_MAX_INSTANCES,
);

/** The most of an instance's minute one organization may take: a fifth (66, about 1 a second). */
export const QUERY_EMBED_REQUESTS_PER_MINUTE_PER_ORG = Math.floor(
  QUERY_EMBED_REQUESTS_PER_MINUTE / 5,
);

/** The last quarter of an instance's minute (83), kept for organizations that use it lightly. */
export const QUERY_EMBED_RESERVE_PER_MINUTE = Math.floor(QUERY_EMBED_REQUESTS_PER_MINUTE / 4);

/** An organization that sent fewer than this in the minute may use the reserve. */
export const QUERY_EMBED_LIGHT_PER_MINUTE = 5;

/**
 * Room for what the provider adds to a query: Voyage prepends "Represent the query for
 * retrieving supporting documents: " to `input_type: query` (57 ASCII bytes;
 * docs.voyageai.com/docs/embeddings, read 2026-12-03; whether its tokens are billed is not
 * documented, so they are counted), and some to spare.
 */
const QUERY_OVERHEAD_TOKENS = 64;

/**
 * What one query counts against the daily bound: the UTF-8 bytes of its NFC form plus 64.
 * Never fewer than Voyage's tokens: voyage-4-lite's tokenizer
 * (huggingface.co/voyageai/voyage-4-lite, `tokenizer.json`, read 2026-12-03) normalizes to
 * NFC, then runs byte-level BPE, whose every token covers at least one byte, and adds no
 * special tokens. NFC matters: a character that NFC decomposes (U+0FB9) is 3 bytes as typed
 * but 6 after normalization (review of PR #359). A typical 60-character question counts
 * 124; the longest query, 1,000 characters of ASCII, 1,064.
 */
export function queryTokenCount(query: string): number {
  return Buffer.byteLength(query.normalize("NFC"), "utf8") + QUERY_OVERHEAD_TOKENS;
}

const DAY_MS = 24 * 60 * 60_000;
/** Longer than a day, so a day's window never restarts; the next day has its own key. */
const WINDOW_MS = DAY_MS + 2 * 60 * 60_000;
const MINUTE_MS = 60_000;
/** The longest a provider's 429 holds this instance's queries back. */
const MAX_HOLD_MS = 60_000;

type Refusal = "organization" | "busy";

/** Refusals since the last report, by reason. */
export interface QueryEmbeddingRefusals {
  daily: number;
  organization: number;
  busy: number;
}

/**
 * One instance's minute of query embeddings, shared fairly between organizations: a sliding
 * 60-second log of what was sent. A request is refused when its organization already sent
 * `perOrg` in the minute, when the minute is full, or when only the reserve is left and the
 * organization already sent `light` (the reserve is for light users only).
 */
class InstanceMinute {
  private sent: Array<{ at: number; organization: string }> = [];
  private blockedUntil = 0;
  constructor(
    private readonly total: number,
    private readonly perOrg: number,
    private readonly reserve: number,
    private readonly light: number,
    private readonly now: () => number,
  ) {}

  /** Records the request and returns null, or says why it is refused. */
  take(organization: string): Refusal | null {
    const t = this.now();
    this.sent = this.sent.filter((e) => e.at > t - MINUTE_MS);
    if (t < this.blockedUntil) return "busy";
    const mine = this.sent.reduce((n, e) => n + (e.organization === organization ? 1 : 0), 0);
    if (mine >= this.perOrg) return "organization";
    const used = this.sent.length;
    if (used >= this.total) return "busy";
    if (used >= this.total - this.reserve && mine >= this.light) return "busy";
    this.sent.push({ at: t, organization });
    return null;
  }

  /** The provider said 429: send nothing before `ms` from now. */
  block(ms: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + ms);
  }
}

const fmt = (n: number) => n.toLocaleString("en-US");

export interface QueryEmbeddingLimiterOptions {
  dailyTokens?: number;
  now?: () => number;
  /**
   * Called with the refusals counted since the last call: at the first refusal, then at the
   * first refusal a minute or more after the last call. Counts only.
   */
  onRefused?: (refusals: QueryEmbeddingRefusals) => void;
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

/** One per process: the per-minute log is this instance's. */
export function createQueryEmbeddingLimiter(
  options: QueryEmbeddingLimiterOptions = {},
): QueryEmbeddingLimiter {
  const dailyTokens = options.dailyTokens ?? QUERY_EMBED_DAILY_TOKENS;
  const now = options.now ?? Date.now;
  const minute = new InstanceMinute(
    QUERY_EMBED_REQUESTS_PER_MINUTE,
    QUERY_EMBED_REQUESTS_PER_MINUTE_PER_ORG,
    QUERY_EMBED_RESERVE_PER_MINUTE,
    QUERY_EMBED_LIGHT_PER_MINUTE,
    now,
  );
  const allowance = `today's semantic search allowance (${fmt(dailyTokens)} query tokens a UTC day)`;
  const daily = new QueryEmbeddingLimitError(
    `Your organization has used ${allowance}. Use mode keyword or hybrid, or wait until 00:00 UTC.`,
    `Your organization has used ${allowance}; it resets at 00:00 UTC.`,
  );
  const refusals: Record<Refusal, QueryEmbeddingLimitError> = {
    organization: new QueryEmbeddingLimitError(
      "Your organization is sending semantic searches faster than Shoko allows (about one a second). Use mode keyword or hybrid, or retry in a minute.",
      "Your organization is sending semantic searches faster than Shoko allows (about one a second); retry in a minute.",
    ),
    busy: new QueryEmbeddingLimitError(
      "Semantic search is busy across Shoko right now. Use mode keyword or hybrid, or retry later.",
      "Semantic search is busy across Shoko right now; retry later.",
    ),
  };

  let refusedSince: QueryEmbeddingRefusals = { daily: 0, organization: 0, busy: 0 };
  let reportedAt = -Infinity;
  const refuse = (reason: keyof QueryEmbeddingRefusals, error: QueryEmbeddingLimitError) => {
    refusedSince[reason]++;
    const t = now();
    if (options.onRefused && t - reportedAt >= MINUTE_MS) {
      const report = refusedSince;
      refusedSince = { daily: 0, organization: 0, busy: 0 };
      reportedAt = t;
      options.onRefused(report);
    }
    return error;
  };

  return {
    async embed({ db, organizationId, embedder, query: asked }) {
      // What is counted is what is sent (and what Voyage normalizes it to anyway).
      const query = asked.normalize("NFC");
      const at = new Date(now());
      const day = at.toISOString().slice(0, 10);
      const counter = {
        key: `query-embed-tokens:${day}:${organizationId}`,
        windowMs: WINDOW_MS,
        amount: queryTokenCount(query),
      };
      const taken = await consumeCounter(db, { ...counter, max: dailyTokens, now: at });
      if (!taken.allowed) throw refuse("daily", daily);
      const giveBack = () => refundCounter(db, { ...counter, resetAt: taken.resetAt });
      // The organization's day first: an organization past it must not use up this
      // instance's minute for others.
      const refused = minute.take(organizationId);
      if (refused) {
        await giveBack();
        throw refuse(refused, refusals[refused]);
      }
      try {
        const [vector] = await embedder.embed([query], "query");
        return vector!;
      } catch (error) {
        if (error instanceof EmbeddingRateLimitedError) {
          minute.block(Math.min(error.retryAfterMs, MAX_HOLD_MS));
        }
        // The embedding error is what the caller must see; a refund that fails leaves the
        // query counted, which errs on the safe side.
        await giveBack().catch(() => undefined);
        throw error;
      }
    },
  };
}
