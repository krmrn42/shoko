/**
 * An in-memory token bucket per key: MCP tool calls per principal and per organization (D5,
 * M1, `@shoko/mcp-tools`), browser analytics batches per network address (web's `/ingest`,
 * issue #259).
 *
 * Limits of this implementation: state is in process memory, so each Cloud Run instance
 * (max 3, D8) keeps its own buckets: a caller spread across instances gets up to 3x the
 * budget, and a restart or scale-to-zero resets it. Good enough to stop a runaway loop and to
 * bound what one caller costs one instance; move to a shared store if abuse ever matters.
 */
export interface RateLimiter {
  /** Take one token. Returns 0 when allowed, else seconds until the next token. */
  take(key: string, now?: number): number;
}

export interface TokenBucketOptions {
  /** Burst size. */
  capacity: number;
  /** Sustained calls per second. */
  refillPerSecond: number;
  /** Forget idle keys beyond this many (memory bound). */
  maxKeys?: number;
}

export function createTokenBucket(options: TokenBucketOptions): RateLimiter {
  const { capacity, refillPerSecond } = options;
  const maxKeys = options.maxKeys ?? 10_000;
  const buckets = new Map<string, { tokens: number; at: number }>();
  return {
    take(key, now = Date.now()) {
      const b = buckets.get(key) ?? { tokens: capacity, at: now };
      b.tokens = Math.min(capacity, b.tokens + ((now - b.at) / 1000) * refillPerSecond);
      b.at = now;
      buckets.delete(key);
      buckets.set(key, b); // most recently used last
      if (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value!);
      if (b.tokens >= 1) {
        b.tokens -= 1;
        return 0;
      }
      return Math.ceil((1 - b.tokens) / refillPerSecond);
    },
  };
}
