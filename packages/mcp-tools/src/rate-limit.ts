/**
 * Per-principal token bucket for tool calls (D5: searches are unmetered but rate-limited). The
 * bucket itself is `@shoko/config/rate-limit`, shared with web; its limits (process memory,
 * per instance) are described there.
 */
import {
  createTokenBucket as createBucket,
  type RateLimiter,
  type TokenBucketOptions,
} from "@shoko/config/rate-limit";

export type { RateLimiter, TokenBucketOptions };

export const DEFAULT_RATE_LIMIT: TokenBucketOptions = { capacity: 60, refillPerSecond: 1 };

export function createTokenBucket(options: TokenBucketOptions = DEFAULT_RATE_LIMIT): RateLimiter {
  return createBucket(options);
}

/** Per-organization limit on all tool calls, on top of the per-principal one (M1). */
export const DEFAULT_ORG_RATE_LIMIT: TokenBucketOptions = { capacity: 300, refillPerSecond: 5 };

/**
 * At most `max` concurrent runs per key (security review M1: greps per organization), in
 * process memory like the token bucket. `tryAcquire` never waits: a caller over the limit
 * gets null and should tell the agent to retry.
 */
export interface ConcurrencyLimiter {
  tryAcquire(key: string): (() => void) | null;
}

export function createConcurrencyLimiter(max: number): ConcurrencyLimiter {
  const running = new Map<string, number>();
  return {
    tryAcquire(key) {
      const n = running.get(key) ?? 0;
      if (n >= max) return null;
      running.set(key, n + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const left = (running.get(key) ?? 1) - 1;
        if (left <= 0) running.delete(key);
        else running.set(key, left);
      };
    },
  };
}

/** Concurrent greps one organization may run on one instance. */
export const DEFAULT_GREP_CONCURRENCY_PER_ORG = 2;
