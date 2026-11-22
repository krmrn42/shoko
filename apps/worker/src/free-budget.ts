import type { Database } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";

/**
 * The global daily budget of bytes embedded for free-plan libraries (security review H2,
 * FREE_DAILY_EMBED_BYTES): one Postgres counter per UTC day, shared by every instance and
 * taken atomically before each free-plan batch is embedded. When it is used up, free syncs
 * pause until the next UTC day; paid syncs never ask. Bytes are those of the documents'
 * text; a batch that then fails to embed still counts (the budget errs on the safe side).
 */
const DAY_MS = 24 * 60 * 60_000;

export function freeEmbedBudget(db: Database, dailyBytes: number, now: () => number = Date.now) {
  return async (bytes: number) => {
    const at = new Date(now());
    const day = at.toISOString().slice(0, 10);
    const resumeAt = new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS);
    const { allowed } = await consumeCounter(db, {
      key: `free-embed-bytes:${day}`,
      // Longer than a day, so a day's window never restarts; the next day has its own key.
      windowMs: DAY_MS + 2 * 60 * 60_000,
      max: dailyBytes,
      amount: Math.max(0, Math.ceil(bytes)),
      now: at,
    });
    return { allowed, resumeAt };
  };
}
