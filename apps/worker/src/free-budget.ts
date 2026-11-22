import {
  FREE_EMBED_RESERVE_BYTES,
  FREE_PERSON_DAILY_EMBED_BYTES,
  FREE_RESERVE_PER_PERSON_BYTES,
} from "@shoko/config";
import type { FreeOwner } from "@shoko/billing";
import type { Database } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";

/**
 * Daily budgets for embedding free-plan text (security review H2, second review N3). One
 * Postgres counter per UTC day for each budget, shared by every instance; a free-plan batch
 * takes its bytes from them atomically, in one transaction, before it is embedded:
 *
 * 1. the person's allowance (`personBytes`, 150 MB): the creator of the free organizations,
 *    keyed by their address identity (`freeOwnerOf` in @shoko/billing, third review F4:
 *    plus-addresses, Gmail dots and a deleted and re-created account share one allowance).
 *    Bytes stay counted for the day whatever is deleted afterwards, so deleting and
 *    re-adding a library, or the whole account, does not reset it;
 * 2. the shared budget minus the reserve (`dailyBytes - reserveBytes`, 175 MB);
 * 3. only when that is used up, the reserve (`reserveBytes`, 25 MB), for a person whose day
 *    so far, this batch included, is at most `reservePerPersonBytes` (5 MB) and whose
 *    account is at least `reserveMinAccountAgeMs` (24 h) old (F4): an established person's
 *    first sync of the day still runs when others used up the rest, and fresh accounts
 *    cannot drain it.
 *
 * What this guarantees, exactly: `personBytes < dailyBytes - reserveBytes` (enforced when
 * the configuration is parsed), so one address identity can never use up the shared budget;
 * at least 25 MB of it and the whole reserve stay for everybody else. It does NOT stop
 * several identities together: two distinct addresses can use up the unreserved 175 MB
 * (150 + 25), and five more accounts at least a day old, 5 MB each, the reserve; seven
 * distinct real addresses with day-old accounts pause free indexing until 00:00 UTC. When
 * the shared budget runs out, one warning a day is logged (`onExhausted`).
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
  /** An account must be this old to draw on the reserve (default 24 hours). */
  reserveMinAccountAgeMs?: number;
  /** Called once per UTC day, the first time the shared budget refuses a batch. */
  onExhausted?: (day: string) => void;
}

/** The default `reserveMinAccountAgeMs`. */
export const RESERVE_MIN_ACCOUNT_AGE_MS = 24 * 60 * 60_000;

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
  const minAge = limits.reserveMinAccountAgeMs ?? RESERVE_MIN_ACCOUNT_AGE_MS;
  /**
   * `owner`: whose budget (`freeOwnerOf`). A bare string is a key with an unknown account
   * age (no recorded creator), treated as old enough for the reserve.
   */
  return async (bytes: number, ownerOrKey: FreeOwner | string): Promise<FreeEmbedDecision> => {
    const owner =
      typeof ownerOrKey === "string" ? { key: ownerOrKey, accountCreatedAt: null } : ownerOrKey;
    const at = new Date(now());
    const oldEnough =
      owner.accountCreatedAt === null || at.getTime() - owner.accountCreatedAt.getTime() >= minAge;
    const day = at.toISOString().slice(0, 10);
    const resumeAt = new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS);
    const amount = Math.max(0, Math.ceil(bytes));
    const take = (tx: Parameters<typeof consumeCounter>[0], key: string, max: number) =>
      consumeCounter(tx, { key, windowMs: WINDOW_MS, max, amount, now: at });
    try {
      await db.transaction(async (tx) => {
        const person = await take(tx, `free-embed-person:${day}:${owner.key}`, personBytes);
        if (!person.allowed) throw new Refused("person");
        const shared = await take(tx, `free-embed-bytes:${day}`, limits.dailyBytes - reserveBytes);
        if (shared.allowed) return;
        if (oldEnough && person.count <= reservePerPerson) {
          const reserve = await take(tx, `free-embed-reserve:${day}`, reserveBytes);
          if (reserve.allowed) return;
        }
        throw new Refused("global");
      });
      return { allowed: true, resumeAt };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      if (error.message === "global" && limits.onExhausted) {
        const alert = await consumeCounter(db, {
          key: `free-embed-exhausted-alert:${day}`,
          windowMs: WINDOW_MS,
          max: 1,
          now: at,
        });
        if (alert.allowed) limits.onExhausted(day);
      }
      return {
        allowed: false,
        resumeAt,
        reason: error.message === "person" ? "person" : "global",
      };
    }
  };
}
