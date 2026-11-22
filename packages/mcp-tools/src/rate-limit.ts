/**
 * Per-principal token bucket for tool calls (D5: searches are unmetered but rate-limited).
 *
 * Limits of this implementation: state is in process memory, so each Cloud Run instance
 * (max 3, D8) keeps its own buckets: a caller spread across instances gets up to 3x the
 * budget, and a restart or scale-to-zero resets it. Good enough to stop a runaway agent
 * loop; move to a shared store if abuse ever matters.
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

export const DEFAULT_RATE_LIMIT: TokenBucketOptions = { capacity: 60, refillPerSecond: 1 };

export function createTokenBucket(options: TokenBucketOptions = DEFAULT_RATE_LIMIT): RateLimiter {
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
