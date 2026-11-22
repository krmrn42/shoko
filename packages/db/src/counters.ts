import { lt, sql } from "drizzle-orm";
import type { Database } from "./client";
import { counters } from "./schema/shoko";

/**
 * Fixed-window counters in Postgres, shared by every instance (security review H2):
 * sign-up and email rate limits, and the daily free-plan embedding budget.
 *
 * `consumeCounter` adds `amount` to the window's count only if the result stays within
 * `max`, in one statement: `INSERT ... ON CONFLICT DO UPDATE ... WHERE` takes the row lock,
 * so concurrent callers can never push a window past its limit together.
 */
export interface ConsumeOptions {
  key: string;
  windowMs: number;
  max: number;
  /** Units to take (1 for a request, bytes for a byte budget). */
  amount?: number;
  now?: Date;
}

export interface ConsumeResult {
  allowed: boolean;
  /** The count in the current window after this call (unchanged when refused). */
  count: number;
  /** When the current window ends. */
  resetAt: Date;
}

type Executor = Pick<Database, "execute">;

export async function consumeCounter(db: Executor, o: ConsumeOptions): Promise<ConsumeResult> {
  const amount = o.amount ?? 1;
  const now = o.now ?? new Date();
  const staleBefore = new Date(now.getTime() - o.windowMs);
  const expires = new Date(now.getTime() + o.windowMs);
  const fresh = sql`counters.window_start <= ${staleBefore.toISOString()}::timestamptz`;
  const { rows } = await db.execute<{ count: string; window_start: Date | string }>(sql`
    INSERT INTO counters (key, window_start, count, expires_at)
    SELECT ${o.key}, ${now.toISOString()}::timestamptz, ${amount}::bigint, ${expires.toISOString()}::timestamptz
     WHERE ${amount}::bigint <= ${o.max}::bigint
    ON CONFLICT (key) DO UPDATE SET
      window_start = CASE WHEN ${fresh} THEN excluded.window_start ELSE counters.window_start END,
      count = CASE WHEN ${fresh} THEN excluded.count ELSE counters.count + excluded.count END,
      expires_at = CASE WHEN ${fresh} THEN excluded.expires_at ELSE counters.expires_at END
    WHERE ${fresh} OR counters.count + excluded.count <= ${o.max}::bigint
    RETURNING count, window_start`);
  const row = rows[0];
  if (row) {
    return {
      allowed: true,
      count: Number(row.count),
      resetAt: new Date(new Date(row.window_start).getTime() + o.windowMs),
    };
  }
  const current = await peekCounter(db, o.key, o.windowMs, now);
  return { allowed: false, count: current.count, resetAt: current.resetAt };
}

/**
 * Give back `amount` taken by a `consumeCounter` call, if its window is still the current one
 * (`resetAt` from that call identifies the window). Used when the request that took it was
 * refused afterwards, so it must not have spent anything (review 5, A).
 */
export async function refundCounter(
  db: Executor,
  o: { key: string; windowMs: number; resetAt: Date; amount?: number },
): Promise<void> {
  const windowStart = new Date(o.resetAt.getTime() - o.windowMs);
  await db.execute(sql`
    UPDATE counters SET count = GREATEST(count - ${o.amount ?? 1}::bigint, 0)
     WHERE key = ${o.key} AND window_start = ${windowStart.toISOString()}::timestamptz`);
}

/** The current window's count without changing it. */
export async function peekCounter(
  db: Executor,
  key: string,
  windowMs: number,
  now: Date = new Date(),
): Promise<{ count: number; resetAt: Date }> {
  const { rows } = await db.execute<{ count: string; window_start: Date | string }>(
    sql`SELECT count, window_start FROM counters WHERE key = ${key}`,
  );
  const row = rows[0];
  const start = row ? new Date(row.window_start).getTime() : 0;
  if (!row || start <= now.getTime() - windowMs) {
    return { count: 0, resetAt: new Date(now.getTime() + windowMs) };
  }
  return { count: Number(row.count), resetAt: new Date(start + windowMs) };
}

/** Drop rows whose window ended (the tick calls this). Returns how many were deleted. */
export async function deleteExpiredCounters(
  db: Pick<Database, "delete">,
  now: Date = new Date(),
): Promise<number> {
  const deleted = await db
    .delete(counters)
    .where(lt(counters.expiresAt, now))
    .returning({ key: counters.key });
  return deleted.length;
}
