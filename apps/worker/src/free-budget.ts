import {
  FREE_EMBED_RESERVE_BYTES,
  FREE_PERSON_DAILY_EMBED_BYTES,
  FREE_RESERVE_PER_PERSON_BYTES,
} from "@shoko/config";
import type { Database } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";

/**
 * Daily budgets for embedding free-plan text (security review H2, second review N3). One
 * Postgres counter per UTC day for each budget, shared by every instance; a free-plan batch
 * takes its bytes from them atomically, in one transaction, before it is embedded:
 *
 * 1. the person's allowance (`personBytes`, 150 MB): the free allowance's owner, i.e. the
 *    creator of the free organizations (`freePoolKey`). Bytes stay counted for the day
 *    whatever is deleted afterwards, so deleting and re-adding a library does not reset it;
 * 2. the shared budget minus the reserve (`dailyBytes - reserveBytes`, 175 MB);
 * 3. only when that is used up, the reserve (`reserveBytes`, 25 MB), for a person whose day
 *    so far, this batch included, is at most `reservePerPersonBytes` (5 MB): their first
 *    sync of the day still runs when others used up the rest.
 *
 * The guarantee: `personBytes < dailyBytes - reserveBytes` (enforced when the
 * configuration is parsed), so one person alone can never use up the shared budget; at
 * least `dailyBytes - reserveBytes - personBytes` (25 MB) of it and the whole reserve stay
 * for everybody else. Only several people together can pause free indexing.
 *
 * Refused: nothing is taken (the transaction rolls back) and the sync pauses until the next
 * UTC day; `reason` says which budget refused. Paid syncs never ask. Bytes are those of
 * the documents' text; a batch that then fails to embed still counts (errs on the safe
 * side).
 */
const DAY_MS = 24 * 60 * 60_000;
/** Longer than a day, so a day's window never restarts; the next day has its own key. */
const WINDOW_MS = DAY_MS + 2 * 60 * 60_000;

export interface FreeEmbedLimits {
  /** FREE_DAILY_EMBED_BYTES: all free accounts together, reserve included. */
  dailyBytes: number;
  personBytes?: number;
  reserveBytes?: number;
  reservePerPersonBytes?: number;
}

export interface FreeEmbedDecision {
  allowed: boolean;
  resumeAt: Date;
  /** Which budget refused: the person's own allowance, or the shared one. */
  reason?: "person" | "global";
}

class Refused extends Error {}

export function freeEmbedBudget(
  db: Database,
  limits: FreeEmbedLimits,
  now: () => number = Date.now,
) {
  const personBytes = limits.personBytes ?? FREE_PERSON_DAILY_EMBED_BYTES;
  const reserveBytes = limits.reserveBytes ?? FREE_EMBED_RESERVE_BYTES;
  const reservePerPerson = limits.reservePerPersonBytes ?? FREE_RESERVE_PER_PERSON_BYTES;
  if (limits.dailyBytes <= personBytes + reserveBytes) {
    throw new Error("the free daily budget must exceed one person's allowance plus the reserve");
  }
  /** `owner`: the free allowance's key (`freePoolKey`), e.g. `user:<id>`. */
  return async (bytes: number, owner: string): Promise<FreeEmbedDecision> => {
    const at = new Date(now());
    const day = at.toISOString().slice(0, 10);
    const resumeAt = new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS);
    const amount = Math.max(0, Math.ceil(bytes));
    const take = (tx: Parameters<typeof consumeCounter>[0], key: string, max: number) =>
      consumeCounter(tx, { key, windowMs: WINDOW_MS, max, amount, now: at });
    try {
      await db.transaction(async (tx) => {
        const person = await take(tx, `free-embed-person:${day}:${owner}`, personBytes);
        if (!person.allowed) throw new Refused("person");
        const shared = await take(tx, `free-embed-bytes:${day}`, limits.dailyBytes - reserveBytes);
        if (shared.allowed) return;
        if (person.count <= reservePerPerson) {
          const reserve = await take(tx, `free-embed-reserve:${day}`, reserveBytes);
          if (reserve.allowed) return;
        }
        throw new Refused("global");
      });
      return { allowed: true, resumeAt };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return {
        allowed: false,
        resumeAt,
        reason: error.message === "person" ? "person" : "global",
      };
    }
  };
}
