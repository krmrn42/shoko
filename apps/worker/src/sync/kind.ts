import { createHash } from "node:crypto";
import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
import type { Connector } from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";

/**
 * D14a: full or delta. Each library gets one full sync (complete listing, id-diff,
 * deletions caught) per FULL_SYNC_INTERVAL_MS; every other run asks the source only for
 * what changed since the last successful sync.
 */
export const FULL_SYNC_INTERVAL_MS = 24 * 60 * 60_000;

export type SyncKind = "full" | "delta";

/** Why a run is full; logged, and kept in the run's cursor while it runs. */
export type FullReason =
  /** The library has never completed a full sync, or a full re-sync was requested. */
  | "first"
  /** The last successful full sync started FULL_SYNC_INTERVAL_MS ago or more. */
  | "due"
  /** The request asked for a full re-sync. */
  | "requested"
  /** Sync now on a library at its storage cap: offer everything that was left out again. */
  | "limit_reached"
  /** The source settings or the stored credential changed since the last success. */
  | "config_changed"
  /** No delta state (it was written by an older worker, or is unreadable). */
  | "no_delta_state"
  /** The connector has no delta. */
  | "unsupported"
  /** The connector could not answer from the stored state. */
  | "unavailable";

/** Saved in `libraries.delta_state` after each successful sync. */
export interface DeltaState {
  v: 1;
  /** Start of the last successful sync (ISO, worker clock): the next delta's `since`. */
  since: string;
  /** The connector's `deltaCursor` from that sync. */
  cursor: Record<string, unknown> | null;
  /** Source type, settings and credential the state was taken with (see `fingerprint`). */
  fingerprint: string;
}

type Library = typeof schema.libraries.$inferSelect;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/**
 * Changes when the source type, its settings or the stored credential change. The
 * credential is covered through its ciphertext, which is re-encrypted with a fresh IV on
 * every replacement, so pasting a token again (even the same one) forces a full sync.
 */
export function fingerprint(
  library: Pick<Library, "sourceType" | "sourceConfig" | "credentialCiphertext">,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        library.sourceType,
        canonical(library.sourceConfig ?? {}),
        library.credentialCiphertext
          ? createHash("sha256").update(library.credentialCiphertext).digest("hex")
          : null,
      ]),
    )
    .digest("hex")
    .slice(0, 32);
}

export function readDeltaState(raw: unknown): DeltaState | null {
  const s = raw as Partial<DeltaState> | null;
  if (!s || s.v !== 1 || typeof s.since !== "string" || typeof s.fingerprint !== "string") {
    return null;
  }
  if (Number.isNaN(Date.parse(s.since))) return null;
  const cursor = s.cursor && typeof s.cursor === "object" ? s.cursor : null;
  return { v: 1, since: s.since, cursor, fingerprint: s.fingerprint };
}

export type KindDecision =
  | { kind: "full"; reason: FullReason }
  | { kind: "delta"; state: DeltaState }
  /** A full sync is needed only because no delta is possible, and one ran too recently. */
  | { kind: "postpone"; reason: FullReason; until: Date };

/**
 * When the last full sync of this library started (any outcome, other than `exceptRunId`),
 * so fallback full syncs stay within one per interval even when they fail.
 */
export async function lastFullStart(
  db: Database,
  libraryId: string,
  exceptRunId: string,
): Promise<Date | null> {
  const R = schema.syncRuns;
  const [row] = await db
    .select({ startedAt: R.startedAt })
    .from(R)
    .where(
      and(
        eq(R.libraryId, libraryId),
        eq(R.kind, "full"),
        ne(R.status, "cancelled"),
        ne(R.id, exceptRunId),
        isNotNull(R.startedAt),
      ),
    )
    .orderBy(desc(R.startedAt))
    .limit(1);
  return row?.startedAt ?? null;
}

/**
 * A full sync that is needed only because no delta is possible ("unsupported",
 * "unavailable") runs at most once per FULL_SYNC_INTERVAL_MS; otherwise the run is
 * postponed until it may.
 */
export async function fallbackFullAllowed(
  db: Database,
  library: Pick<Library, "id" | "lastFullSyncAt">,
  runId: string,
  now: number,
): Promise<{ allowed: true } | { allowed: false; until: Date }> {
  const starts = [library.lastFullSyncAt, await lastFullStart(db, library.id, runId)]
    .filter((d): d is Date => d instanceof Date)
    .map((d) => d.getTime());
  if (!starts.length) return { allowed: true };
  const until = Math.max(...starts) + FULL_SYNC_INTERVAL_MS;
  return until <= now ? { allowed: true } : { allowed: false, until: new Date(until) };
}

/**
 * Full or delta for a new run. In order: a requested full re-sync; never fully synced
 * (or a re-sync requested by clearing `last_full_sync_at`); the full sync is due; a manual
 * sync of a `limit_reached` library (so documents left out at the cap are offered again
 * once there is room); settings or credential changed; no usable delta state; the
 * connector has no delta (at most one full per interval). Otherwise a delta from the last
 * successful sync. The delta state only ever advances when a run succeeds, so a failed or
 * abandoned run leaves the next delta starting where the last good one did, and redoing
 * that work is idempotent.
 */
export async function decideKind(args: {
  db: Database;
  library: Library;
  connector: Connector;
  runId: string;
  requestedFull: boolean;
  trigger: "initial" | "scheduled" | "manual";
  now: number;
}): Promise<KindDecision> {
  const { db, library, connector, runId, requestedFull, now } = args;
  if (requestedFull) return { kind: "full", reason: "requested" };
  if (args.trigger === "initial") return { kind: "full", reason: "first" };
  if (!library.lastFullSyncAt) return { kind: "full", reason: "first" };
  if (now - library.lastFullSyncAt.getTime() >= FULL_SYNC_INTERVAL_MS) {
    return { kind: "full", reason: "due" };
  }
  if (args.trigger === "manual" && library.status === "limit_reached") {
    return { kind: "full", reason: "limit_reached" };
  }
  const state = readDeltaState(library.deltaState);
  if (state && state.fingerprint !== fingerprint(library)) {
    return { kind: "full", reason: "config_changed" };
  }
  if (!state) return { kind: "full", reason: "no_delta_state" };
  if (!connector.listChanges) {
    const gate = await fallbackFullAllowed(db, library, runId, now);
    return gate.allowed
      ? { kind: "full", reason: "unsupported" }
      : { kind: "postpone", reason: "unsupported", until: gate.until };
  }
  return { kind: "delta", state };
}

/**
 * Ask for a full re-sync of a library: its next run lists the whole source and deletes
 * what is gone, whatever triggers it. (The `full` flag on a sync request does the same for
 * that one run.) Manual "Sync now" stays a delta when one is possible.
 */
export async function requestFullResync(
  db: Database,
  organizationId: string,
  libraryId: string,
): Promise<void> {
  const L = schema.libraries;
  await db
    .update(L)
    .set({ lastFullSyncAt: null })
    .where(and(eq(L.id, libraryId), eq(L.organizationId, organizationId)));
}
