import { createHash, randomUUID } from "node:crypto";
import { and, count, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import {
  formatBytes,
  freePoolKey,
  type FreeOwner,
  MAX_FILE_BYTES,
  recordIngestedBytes,
  SYNC_INTERVAL_MS,
  type VolumeSwitches,
} from "@shoko/billing";
import { consumeCounter, refundCounter } from "@shoko/db/counters";
import { FREE_PERSON_DAILY_EMBED_BYTES } from "@shoko/config";
import type { Logger } from "@shoko/config/logger";
import {
  ConnectorError,
  decryptCredential,
  type ChangesPage,
  type Connector,
  type ConnectorContext,
  type DeltaSince,
  type EncryptionKey,
  type SourceDocument,
  type SourceDocumentRef,
  type SourceType,
} from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import type { SyncJob } from "@shoko/jobs";
import {
  contentBytes,
  contentHash,
  EmbeddingRateLimitedError,
  sameEmbeddingSpec,
  type EmbeddingSpec,
  type IndexableDocument,
  type LibraryIndex,
} from "@shoko/search";
import { fetchAll } from "./fetch-all";
import {
  decideKind,
  fallbackFullAllowed,
  fingerprint,
  type DeltaState,
  type FullReason,
  type SyncKind,
} from "./kind";
import { effectiveFrequency, loadLimits, type OrgLimits } from "./limits";

/** A short, stable stand-in for a customer's path or source id in logs (I-2). */
const logHash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 16);

/**
 * One sync slice (D14). Pure logic over injected dependencies; the Hono handler only maps
 * the outcome to an HTTP status.
 *
 *   lease the library -> find or create the run -> decide full or delta (D14a) ->
 *   list pages from the saved cursor -> diff each page against the manifest -> fetch
 *   what changed -> upsert in batches -> full: when the listing is complete, delete what
 *   was not seen; delta: apply the deletions the source reported -> mark the run
 *   succeeded and save where the next delta starts.
 *
 * When the time budget runs out the cursor is saved, the lease released and the next slice
 * enqueued. Safe under retries and duplicate deliveries:
 * - a lease (`libraries.locked_until` with the holder's `lock_token`) stops two slices of one
 *   library running at once; it is renewed, conditionally on the token, right before every
 *   index write, so a slice that outlived its lease or whose library is being deleted
 *   writes nothing more (second security review N2, I-5);
 * - the library row's status and totals are only written while no deletion was requested
 *   (`deletion_requested_at` is null), so a sync can never undo a deletion;
 * - a continuation names its slice number, and a slice already completed is not re-run;
 * - every step is idempotent: re-listing a page re-diffs it, and documents handled earlier
 *   in the run compare equal and are skipped.
 */

export interface SyncRequest {
  organizationId: string;
  libraryId: string;
  trigger: "initial" | "scheduled" | "manual";
  syncRunId?: string | undefined;
  slice?: number | undefined;
  /** Ask for a full sync (complete listing, deletions caught) instead of a delta. */
  full?: boolean | undefined;
}

/**
 * D13: which embedding model new libraries get, and whether this deployment can embed with
 * a library's recorded one. Absent (unit tests): no stamping or checking.
 */
export interface EmbeddingPolicy {
  /** The model this deployment embeds with; stamped on a library at its first index. */
  current: EmbeddingSpec;
  canEmbed(spec: EmbeddingSpec): boolean;
}

export interface SyncDeps {
  db: Database;
  logger: Logger;
  index: LibraryIndex;
  connectorFor: (type: SourceType) => Connector;
  enqueue: (job: SyncJob) => Promise<void>;
  encryptionKeys: EncryptionKey[];
  /**
   * D24: the credential and settings a library is read with, when they do not come from a
   * stored token (GitHub: an installation token minted for this slice after the
   * installation checks, see github-access.ts). Null: decrypt the stored token. Throws a
   * `ConnectorError` to fail the sync with its message.
   */
  resolveAccess?: (
    library: typeof schema.libraries.$inferSelect,
  ) => Promise<{ credential: string | null; config: Record<string, unknown> } | null>;
  /**
   * D25: the source refused the credential (a `ConnectorError` of kind `auth`). For a
   * library read through a connection the worker renews and checks the token
   * (connections.ts) and returns the error the slice fails with instead: "needs
   * reconnecting", or "try again". `"renewed"`: the provider had only ended the access
   * token early and `resolveAccess` now returns a working one, so the run carries on in
   * its next slice at once and the library shows no error (issue #52). Null: not its
   * library, the connector's error stands.
   */
  accessRefused?: (
    library: typeof schema.libraries.$inferSelect,
  ) => Promise<ConnectorError | "renewed" | null>;
  embedding?: EmbeddingPolicy;
  /** Soft budget: no new work starts after it. */
  sliceBudgetMs: number;
  maxFileBytes?: number;
  fetchConcurrency?: number;
  /**
   * Security review H2, second review N3: take `bytes` from the person's daily allowance
   * and the global daily budget for free-plan embedding before a free-plan batch is
   * embedded (`owner`: from `freeOwnerFor`). Refused: the sync pauses until `resumeAt`;
   * `reason` says whose budget refused.
   */
  reserveFreeEmbedBytes?: (
    bytes: number,
    owner: FreeOwner | string,
  ) => Promise<{ allowed: boolean; resumeAt: Date; reason?: "person" | "global" }>;
  /**
   * Third review F4: whose per-person free budget an organization draws on (its creator's
   * address identity, `freeOwnerOf`). Default: the free allowance's key (`freePoolKey`).
   */
  freeOwnerFor?: (organizationId: string) => Promise<FreeOwner | string>;
  /** Free-plan slices end after this long (default FREE_SLICE_MS, capped by sliceBudgetMs). */
  freeSliceMs?: number;
  /** Free-plan slices end after fetching this much text (default FREE_SLICE_FETCH_BYTES). */
  freeSliceFetchBytes?: number;
  /**
   * D33, #374: which volume limits are enforced (default `VOLUME_SWITCHES` in
   * @shoko/billing, what production runs). Tests turn a switch on here.
   */
  volumeSwitches?: VolumeSwitches;
  /**
   * The limits a slice reads (default `loadOrgLimits` in @shoko/billing). Tests only: a plan
   * no organization can be on yet (Team, until #379) is a fixture built on the real one.
   */
  loadLimits?: typeof loadLimits;
  /** Upsert batch bounds. */
  batchDocs?: number;
  batchBytes?: number;
  now?: () => number;
}

export type SliceOutcome =
  | { outcome: "succeeded"; runId: string }
  | { outcome: "continued"; runId: string; nextSlice: number; notBefore?: string }
  | { outcome: "failed"; runId: string; error: string }
  /** Another slice holds the lease. */
  | { outcome: "locked" }
  /** This slice (or the whole run) already finished. */
  | { outcome: "duplicate"; runId?: string }
  /** The library or run no longer exists, or is being deleted. */
  | { outcome: "gone" }
  /**
   * No delta was possible and a full sync already ran within the full-sync interval: the
   * run was cancelled and the library waits until `until`.
   */
  | { outcome: "postponed"; runId: string; until: string };

/** Saved in `sync_runs.cursor`. */
interface EngineCursor {
  /** The connector cursor of the page being processed (null = first page). */
  listCursor: Record<string, unknown> | null;
  listDone: boolean;
  /** Consecutive unexpected failures; the run fails for good after MAX_FAILURES. */
  failures: number;
  /**
   * Slices in a row that ended because the source refused an access token the provider
   * then renewed (`accessRefused` answered `"renewed"`). Back to zero when a listing page
   * completes; after MAX_RENEWALS the run fails as "try again later" instead of looping.
   */
  renewals?: number;
  /**
   * Documents this run could not embed within a slice because of the embedding provider's
   * rate limit (one document alone needed more than the wait budget). Not retried in this
   * run; the run then ends failed, so the library is never `ready` with them missing.
   */
  deferred?: string[];
  /**
   * New or grown documents this run left out because of the plan's storage cap (counted in
   * earlier slices). They have no manifest row, or keep their old one, so a later sync
   * fetches them again; the library ends `limit_reached`.
   */
  capped?: number;
  /**
   * Documents this run held back because of the updates limit (D33, #374, #393; counted in
   * earlier slices). A changed one keeps its indexed version and old source version; a new
   * one that is not a first import (renamed, moved, re-added) gets no manifest row. Either
   * way the next full sync fetches it again; the library ends `limit_reached`.
   */
  held?: number;
  /**
   * Ids on the page at `listCursor` that this run already skipped and counted (too big,
   * blank, gone, invalid, or left out by the storage cap). A resumed slice re-lists that
   * page; documents the run indexed or marked seen are recognised by their manifest row
   * (`last_seen_run_id`), these have none to go by. Cleared when the page completes, so it
   * never holds more than one page.
   */
  pageSkipped?: string[];
  /** D14a, decided by the first slice. Absent on runs started by an older worker: full. */
  kind?: SyncKind;
  reason?: FullReason;
  /** When the run's first slice started (ISO, worker clock); the next delta's `since`. */
  runStartedAt?: string;
  /** `fingerprint()` of the library when the run was decided. */
  fingerprint?: string;
  /** Delta runs: where this delta starts (the library's delta state at decision time). */
  from?: DeltaState;
  /** The last `deltaCursor` a page reported; saved for the next delta on success. */
  deltaCursor?: Record<string, unknown> | null;
  /**
   * Most documents per batch, while lowered. Halved whenever a batch of several documents
   * hit the embedding provider's rate limit: such a batch is not written, and the next slice
   * would otherwise build the same batch and hit the same limit forever (seen in production
   * on 2026-11-22: a public repository whose first batch held an SVG never progressed under
   * Voyage's 10K tokens a minute). It shrinks down to single documents, which are indexed or
   * deferred, and doubles again after every batch that goes in, so one hard document does
   * not slow the rest of the run.
   */
  batchDocs?: number;
}

/** Documents per upsert batch unless SyncDeps.batchDocs says otherwise. */
const DEFAULT_BATCH_DOCS = 32;

/** Keep the cursor small: remember at most this many deferred ids. */
const MAX_DEFERRED_IDS = 1000;
/** turbopuffer caps filterable strings (path, doc_id) at 4 KiB; @shoko/search rejects more. */
const MAX_KEY_BYTES = 4000;

/** Library status when the global free-plan daily budget is used up (H2). */
export const FREE_BUDGET_PAUSED =
  "Free-plan indexing is paused until 00:00 UTC: today's shared capacity for free accounts is used up. What is already indexed stays searchable, and the sync resumes by itself after midnight UTC. Paid plans are not affected.";

/** Library status when the person's own free daily allowance is used up (N3). */
export const FREE_PERSON_PAUSED = `Indexing is paused until 00:00 UTC: the free plan indexes up to ${formatBytes(FREE_PERSON_DAILY_EMBED_BYTES)} of text a day per person, across the free organizations you created, and today's is used (deleting a library does not give it back). What is already indexed stays searchable, and the sync resumes by itself after midnight UTC. Paid plans have no daily limit.`;

/**
 * Second security review N3: free-plan syncs share one queue slot (`TASKS_QUEUE_FREE`,
 * one at a time), so a free slice is short: it ends after this long or after fetching
 * FREE_SLICE_FETCH_BYTES of text, whichever comes first, and its continuation is queued
 * behind the free syncs already waiting. A paid slice may run SYNC_SLICE_SECONDS (900 s).
 * Three minutes and 25 MB are enough to make progress on any source (at least one listing
 * page or one batch per slice) while a queue of free libraries moves every few minutes.
 * Work already in flight finishes (one batch of at most 4 MB, plus up to 2 minutes of
 * waiting on the embedding provider's rate limit).
 */
export const FREE_SLICE_MS = 3 * 60_000;
export const FREE_SLICE_FETCH_BYTES = 25_000_000;

const MAX_FAILURES = 5;
/** A token is normally renewed once per slice at most; twice without progress is a fault. */
const MAX_RENEWALS = 2;
const MAX_SLICES = 500;
const LEASE_EXTRA_MS = 5 * 60_000;
const RETRY_AFTER_TRANSIENT_MS = 15 * 60_000;

type Library = typeof schema.libraries.$inferSelect;
type Run = typeof schema.syncRuns.$inferSelect;

interface ManifestRow {
  sourceId: string;
  path: string;
  title: string | null;
  url: string | null;
  contentHash: string;
  sourceVersion: string | null;
  lastSeenRunId: string | null;
  bytes: number;
}

interface Counters {
  seen: number;
  added: number;
  updated: number;
  deleted: number;
  skipped: number;
  /** Of `skipped`: left out by the storage cap (see EngineCursor.capped). */
  capped: number;
  /** Of `skipped`: held back by the updates limit (see EngineCursor.held). */
  held: number;
  bytesIngested: number;
}

class StopSlice extends Error {
  constructor(
    readonly reason: "budget" | "gone" | "lease_lost" | "rate_limited" | "free_budget",
    readonly retryAfterMs = 0,
    /** For `free_budget`: the status shown on the library. */
    readonly userMessage?: string,
  ) {
    super(reason);
  }
}

export async function runSyncSlice(deps: SyncDeps, req: SyncRequest): Promise<SliceOutcome> {
  const now = deps.now ?? Date.now;
  const startedAt = now();
  const leaseMs = deps.sliceBudgetMs + LEASE_EXTRA_MS;
  const { db } = deps;
  const L = schema.libraries;

  // 1. Lease, with a token of its own: every later write of this slice checks it.
  let leaseUntil = new Date(startedAt + leaseMs);
  const lockToken = randomUUID();
  const [library] = await db
    .update(L)
    .set({ lockedUntil: leaseUntil, lockToken })
    .where(
      and(
        eq(L.id, req.libraryId),
        eq(L.organizationId, req.organizationId),
        isNull(L.deletionRequestedAt),
        or(isNull(L.lockedUntil), lt(L.lockedUntil, new Date(startedAt))),
      ),
    )
    .returning();
  if (!library) {
    const [exists] = await db
      .select({ deletionRequestedAt: L.deletionRequestedAt })
      .from(L)
      .where(and(eq(L.id, req.libraryId), eq(L.organizationId, req.organizationId)));
    if (!exists || exists.deletionRequestedAt) return { outcome: "gone" };
    return { outcome: "locked" };
  }

  /** This slice still holds the lease (nobody took it after it expired). */
  const mine = () =>
    and(eq(L.id, library.id), eq(L.lockToken, lockToken), eq(L.lockedUntil, leaseUntil));
  /**
   * Let go of the lease. `set` (status, totals, schedule) is written only while no deletion
   * was requested: a library being deleted keeps its `deleting` state whatever this slice
   * found (N2).
   */
  const release = async (set: Partial<typeof L.$inferInsert> = {}) => {
    const done = await db
      .update(L)
      .set({ ...set, lockedUntil: null, lockToken: null })
      .where(and(mine(), isNull(L.deletionRequestedAt)))
      .returning({ id: L.id });
    if (!done.length) {
      await db.update(L).set({ lockedUntil: null, lockToken: null }).where(mine());
    }
  };

  // 2. Run.
  let run: Run | undefined;
  try {
    run = await findOrCreateRun(db, library, req, new Date(startedAt));
  } catch (error) {
    await release();
    throw error;
  }
  if (!run) {
    await release();
    return req.syncRunId ? { outcome: "gone" } : { outcome: "duplicate" };
  }
  if (run.status !== "queued" && run.status !== "running") {
    await release();
    return { outcome: "duplicate", runId: run.id };
  }
  if (req.slice !== undefined && run.slices >= req.slice) {
    await release();
    return { outcome: "duplicate", runId: run.id };
  }

  const log = deps.logger.child({
    libraryId: library.id,
    organizationId: library.organizationId,
    syncRunId: run.id,
    slice: run.slices + 1,
  });
  const state: EngineCursor = {
    listCursor: null,
    listDone: false,
    failures: 0,
    ...(run.cursor as Partial<EngineCursor> | null),
  };
  const counters: Counters = {
    seen: 0,
    added: 0,
    updated: 0,
    deleted: 0,
    skipped: 0,
    capped: 0,
    held: 0,
    bytesIngested: 0,
  };
  let limits: OrgLimits | undefined;
  const runId = run.id;

  await db
    .update(schema.syncRuns)
    .set({
      status: "running",
      startedAt: run.startedAt ?? new Date(startedAt),
      error: null,
    })
    .where(eq(schema.syncRuns.id, runId));
  if (library.status !== "syncing") {
    await db
      .update(L)
      .set({ status: "syncing" })
      .where(and(mine(), isNull(L.deletionRequestedAt)));
  }

  /** Persist counters and cursor; mark the slice as completed. */
  const deferred = new Set(state.deferred ?? []);
  const pageSkipped = new Set(state.pageSkipped ?? []);
  const checkpoint = async (
    extra: Partial<typeof schema.syncRuns.$inferInsert> = {},
    sliceDone = true,
  ) => {
    const r = schema.syncRuns;
    state.deferred = [...deferred].slice(0, MAX_DEFERRED_IDS);
    state.pageSkipped = [...pageSkipped];
    state.capped = (state.capped ?? 0) + counters.capped;
    state.held = (state.held ?? 0) + counters.held;
    await db
      .update(r)
      .set({
        cursor: state as unknown as Record<string, unknown>,
        slices: sliceDone ? sql`${r.slices} + 1` : r.slices,
        documentsSeen: sql`${r.documentsSeen} + ${counters.seen}`,
        documentsAdded: sql`${r.documentsAdded} + ${counters.added}`,
        documentsUpdated: sql`${r.documentsUpdated} + ${counters.updated}`,
        documentsDeleted: sql`${r.documentsDeleted} + ${counters.deleted}`,
        documentsSkipped: sql`${r.documentsSkipped} + ${counters.skipped}`,
        bytesIngested: sql`${r.bytesIngested} + ${counters.bytesIngested}`,
        ...extra,
      })
      .where(eq(r.id, runId));
    Object.assign(counters, {
      seen: 0,
      added: 0,
      updated: 0,
      deleted: 0,
      skipped: 0,
      capped: 0,
      held: 0,
      bytesIngested: 0,
    });
  };

  const nextSyncAt = (paid: boolean) =>
    new Date(now() + SYNC_INTERVAL_MS[effectiveFrequency(paid, library.syncFrequency)]);

  /**
   * `retry`: a transient failure. The source is not asked again before `retry.at` (its own
   * retry time) nor within 15 minutes, whatever the plan or interval: a 5-minute interval,
   * paid or free, must not ask a rate-limited or failing source again sooner (#377 review L2).
   * Nor later than a day, so a far retry time cannot stop a library being scheduled (L3).
   * `retry.until`: not before then, whatever the interval (a free budget renews at 00:00
   * UTC; a free library's 5-minute interval must not retry it all day, #377).
   * No `retry`: nothing changes until someone acts (the plan, a credential, the source), so a
   * free library tries again a day later, as before #377, not every 5 minutes; a paid one at
   * its own interval.
   */
  const fail = async (message: string, retry?: { at?: Date; until?: Date }) => {
    log.warn("sync failed", { error: message, retryable: Boolean(retry) });
    await checkpoint({ status: "failed", error: message, finishedAt: new Date(now()) });
    const paid = limits?.plan === "paid";
    // Never more than a day: a source's retry time has no ceiling of its own (#377 review L3).
    const delay = retry
      ? Math.min(
          SYNC_INTERVAL_MS.daily,
          Math.max(RETRY_AFTER_TRANSIENT_MS, (retry.at?.getTime() ?? 0) - now()),
        )
      : undefined;
    const until =
      retry?.until ?? (!retry && !paid ? new Date(now() + SYNC_INTERVAL_MS.daily) : undefined);
    await release({
      status: "error",
      lastError: message,
      nextSyncAt: until ?? (delay !== undefined ? new Date(now() + delay) : nextSyncAt(paid)),
      ...(await totals(db, library.id)),
    });
    return { outcome: "failed" as const, runId, error: message };
  };

  /**
   * Renew the lease, only while this slice still holds it and no deletion was requested.
   * Called after every page and batch and right before every index write (N2, I-5), so a
   * slice that lost its lease or whose library is being deleted stops before it writes.
   */
  const guard = async () => {
    const next = new Date(now() + leaseMs);
    const [row] = await db
      .update(L)
      .set({ lockedUntil: next })
      .where(and(mine(), isNull(L.deletionRequestedAt)))
      .returning({ id: L.id });
    if (row) {
      leaseUntil = next;
      return;
    }
    const [current] = await db
      .select({ deletionRequestedAt: L.deletionRequestedAt })
      .from(L)
      .where(eq(L.id, library.id));
    if (!current || current.deletionRequestedAt) throw new StopSlice("gone");
    throw new StopSlice("lease_lost");
  };

  /** Save, release the lease without touching the library's state, and queue the next slice. */
  const handOff = async (reason: string, notBefore?: string): Promise<SliceOutcome> => {
    await checkpoint();
    await release(await totals(db, library.id));
    const nextSlice = run.slices + 2;
    try {
      await deps.enqueue({
        organizationId: library.organizationId,
        libraryId: library.id,
        trigger: run.trigger,
        syncRunId: runId,
        slice: nextSlice,
        ...(notBefore ? { notBefore } : {}),
      });
    } catch (enqueueError) {
      // The tick's reaper resumes runs that stopped without a successor.
      log.error("could not enqueue the next slice", { error: enqueueError });
    }
    log.info("slice handed off", { nextSlice, reason, notBefore });
    return { outcome: "continued", runId, nextSlice, ...(notBefore ? { notBefore } : {}) };
  };

  try {
    // 3. Limits, credential, connector.
    limits = await (deps.loadLimits ?? loadLimits)(
      db,
      library.organizationId,
      library.id,
      new Date(now()),
      deps.volumeSwitches,
    );
    if (limits.blocked) return await fail(limits.blocked);
    if (run.slices >= MAX_SLICES) {
      return await fail(
        "This library is too large to sync. Narrow it down (fewer projects, spaces or teams) and try again.",
      );
    }

    // D13: a library is stamped with the model that actually embeds its first documents,
    // and is never embedded with another one afterwards.
    if (deps.embedding) {
      const recorded: EmbeddingSpec = {
        provider: library.embeddingProvider,
        model: library.embeddingModel,
        dimensions: library.embeddingDimensions,
      };
      const { current } = deps.embedding;
      if (!sameEmbeddingSpec(recorded, current)) {
        const indexed = (await totals(db, library.id)).documentCount;
        if (indexed === 0) {
          // Nothing recorded as indexed: drop any rows a crashed attempt left behind, so
          // the namespace holds only the new model's vectors, then stamp the library.
          await guard();
          await deps.index.deleteLibrary(library.id);
          await db
            .update(L)
            .set({
              embeddingProvider: current.provider,
              embeddingModel: current.model,
              embeddingDimensions: current.dimensions,
            })
            .where(and(mine(), isNull(L.deletionRequestedAt)));
          log.info("library stamped with embedding model", { ...current, was: recorded });
        } else if (!deps.embedding.canEmbed(recorded)) {
          return await fail(
            `This library was indexed with ${recorded.provider} embeddings (${recorded.model}), which this Shoko server is not configured for, so it cannot be updated. Keyword search and grep still work. Delete and re-add the library to re-index it.`,
          );
        }
        // Otherwise keep embedding with the recorded model (the index resolves it per
        // library), so old and new chunks share one vector space.
      }
    }

    // D24: GitHub libraries get a fresh installation token here, every slice, after the
    // installation checks; a refusal fails the sync below (ConnectorError).
    const access = deps.resolveAccess ? await deps.resolveAccess(library) : null;
    let credential: string | null = access?.credential ?? null;
    if (!access && library.credentialCiphertext && library.credentialKeyId) {
      try {
        credential = decryptCredential(
          library.credentialCiphertext,
          library.id,
          library.credentialKeyId,
          deps.encryptionKeys,
        );
      } catch {
        return await fail(
          "Shoko could not read the saved token. Paste the token again in the library settings.",
        );
      }
    }
    const connector = deps.connectorFor(library.sourceType);
    const free = limits.plan === "free";
    const hardStop = new AbortController();
    const hardTimer = setTimeout(
      () => hardStop.abort(new Error("slice hard deadline")),
      deps.sliceBudgetMs + LEASE_EXTRA_MS / 2,
    );
    const ctx: ConnectorContext = {
      config: access?.config ?? library.sourceConfig,
      credential,
      signal: hardStop.signal,
    };

    const pageCtx: PageContext = {
      deps,
      library,
      runId,
      deferred,
      pageSkipped,
      log,
      counters,
      limits,
      ctx,
      connector,
      libStored: (await totals(db, library.id)).storedBytes,
      // N3: a free slice is short, so the free queue's one slot moves on.
      deadline:
        startedAt +
        (free
          ? Math.min(deps.sliceBudgetMs, deps.freeSliceMs ?? FREE_SLICE_MS)
          : deps.sliceBudgetMs),
      fetchedBytes: 0,
      maxFetchBytes: free ? (deps.freeSliceFetchBytes ?? FREE_SLICE_FETCH_BYTES) : null,
      freeOwner: free
        ? await (deps.freeOwnerFor ?? ((org) => freePoolKey(db, org)))(library.organizationId)
        : null,
      cappedSoFar: () => (state.capped ?? 0) + counters.capped,
      now,
      isDelta: () => state.kind === "delta",
      heartbeat: guard,
      batchDocs: () => state.batchDocs ?? null,
      shrinkBatches: (size) => {
        state.batchDocs = Math.max(1, Math.min(state.batchDocs ?? size, Math.floor(size / 2)));
      },
      growBatches: () => {
        if (state.batchDocs === undefined) return;
        const next = state.batchDocs * 2;
        if (next >= (deps.batchDocs ?? DEFAULT_BATCH_DOCS)) delete state.batchDocs;
        else state.batchDocs = next;
      },
    };

    /** Turn this run into a full one (decided, or a delta the connector could not do). */
    const becomeFull = async (reason: FullReason) => {
      state.kind = "full";
      state.reason = reason;
      state.listCursor = null;
      state.listDone = false;
      delete state.from;
      await db.update(schema.syncRuns).set({ kind: "full" }).where(eq(schema.syncRuns.id, runId));
      log.info("full sync", { reason });
    };
    /** No delta possible and the day's full sync already ran: wait for the next one. */
    const postpone = async (reason: FullReason, until: Date) => {
      const message = `This source could not report its changes, so Shoko syncs it in full once a day. The next sync is at ${until.toISOString().slice(0, 16).replace("T", " ")} UTC.`;
      log.info("sync postponed", { reason, until: until.toISOString() });
      await checkpoint({
        status: "cancelled",
        kind: "delta", // it read nothing; never counted as the day's full sync
        error: message,
        finishedAt: new Date(now()),
      });
      await release({
        status:
          library.status === "syncing" || library.status === "pending" ? "ready" : library.status,
        nextSyncAt: new Date(
          Math.max(until.getTime(), nextSyncAt(limits!.plan === "paid").getTime()),
        ),
        ...(await totals(db, library.id)),
      });
      return { outcome: "postponed" as const, runId, until: until.toISOString() };
    };

    try {
      // 4. Full or delta (D14a), decided once per run by its first slice. A run started by
      // an older worker (slices done, no kind recorded) carries on as the full sync it was.
      if (!state.kind) {
        // The run's first start (a slice retried after a crash keeps it), so no change made
        // while this run was going can fall between it and the next delta.
        state.runStartedAt = (run.startedAt ?? new Date(startedAt)).toISOString();
        state.fingerprint = fingerprint(library);
        if (run.slices > 0) {
          state.kind = "full";
          state.reason = "no_delta_state";
        } else {
          const decision = await decideKind({
            db,
            library,
            connector,
            runId,
            requestedFull: req.full === true,
            trigger: run.trigger,
            now: now(),
          });
          if (decision.kind === "postpone") return await postpone(decision.reason, decision.until);
          if (decision.kind === "full") {
            await becomeFull(decision.reason);
          } else {
            state.kind = "delta";
            state.from = decision.state;
            await db
              .update(schema.syncRuns)
              .set({ kind: "delta" })
              .where(eq(schema.syncRuns.id, runId));
          }
        }
      }

      // 5. Listing pages: the whole source, or what changed since the last success.
      while (!state.listDone) {
        if (now() >= pageCtx.deadline) throw new StopSlice("budget");
        let next: Record<string, unknown> | null;
        if (state.kind === "delta" && state.from && connector.listChanges) {
          const since: DeltaSince = {
            cursor: state.from.cursor,
            lastSyncStartedAt: new Date(state.from.since),
          };
          const page = await connector.listChanges(ctx, since, state.listCursor);
          if ("unavailable" in page) {
            const gate = await fallbackFullAllowed(db, library, runId, now());
            log.info("delta unavailable", { reason: page.unavailable.slice(0, 200) });
            if (!gate.allowed) return await postpone("unavailable", gate.until);
            await becomeFull("unavailable");
            continue;
          }
          await applyChanges(pageCtx, page);
          if (page.deltaCursor !== undefined) state.deltaCursor = page.deltaCursor;
          next = page.cursor;
        } else {
          if (state.kind === "delta") await becomeFull("unsupported");
          const page = await connector.list(ctx, state.listCursor);
          await processPage(pageCtx, page.documents);
          if (page.deltaCursor !== undefined) state.deltaCursor = page.deltaCursor;
          next = page.cursor;
        }
        state.listCursor = next;
        state.listDone = next === null;
        state.failures = 0;
        delete state.renewals;
        pageSkipped.clear();
        await checkpoint({}, false);
        await pageCtx.heartbeat();
      }
    } finally {
      clearTimeout(hardTimer);
    }

    // 6. Full sync only: deletions, whatever the complete listing did not see. (A delta
    // applied the deletions the source reported, page by page.)
    if (state.kind === "full") {
      const [{ seen } = { seen: 0 }] = await db
        .select({ seen: schema.syncRuns.documentsSeen })
        .from(schema.syncRuns)
        .where(eq(schema.syncRuns.id, runId));
      const stale = await db
        .select({ sourceId: schema.documents.sourceId })
        .from(schema.documents)
        .where(
          and(
            eq(schema.documents.libraryId, library.id),
            or(isNull(schema.documents.lastSeenRunId), ne(schema.documents.lastSeenRunId, runId)),
          ),
        );
      const [{ total } = { total: 0 }] = await db
        .select({ total: count() })
        .from(schema.documents)
        .where(eq(schema.documents.libraryId, library.id));
      if (seen === 0 && total > 0 && stale.length === total) {
        return await fail(
          "The source returned no documents this time, so Shoko kept the existing index. Check that the token still has access to the content. To empty the library on purpose, delete it.",
        );
      }
      for (let i = 0; i < stale.length; i += 500) {
        const ids = stale.slice(i, i + 500).map((s) => s.sourceId);
        await guard();
        await deps.index.deleteDocuments(library.id, ids);
        await db
          .delete(schema.documents)
          .where(
            and(
              eq(schema.documents.libraryId, library.id),
              inArray(schema.documents.sourceId, ids),
            ),
          );
        counters.deleted += ids.length;
      }
    }

    // 7. Done, unless some documents are still waiting for embeddings.
    if (deferred.size > 0) {
      return await fail(
        `${deferred.size} document${deferred.size === 1 ? " was" : "s were"} not indexed because the embedding service's rate limit was reached. Everything else is indexed and searchable; the next sync retries the rest.`,
        {},
      );
    }
    // The storage cap left documents out: the run still did all it could (deletions,
    // updates that fit), so it succeeds and the library says what is missing.
    const capped = (state.capped ?? 0) + counters.capped;
    // D33, #374, #393: documents the updates limit held back (changed ones keep their indexed
    // version); the next full sync offers them again. Said with the use as it is now.
    const held = (state.held ?? 0) + counters.held;
    const heldMessage =
      held > 0
        ? (
            await (deps.loadLimits ?? loadLimits)(
              db,
              library.organizationId,
              library.id,
              new Date(now()),
              deps.volumeSwitches,
            )
          ).updatesMessage(held)
        : null;
    // One paragraph per limit: the library page shows each apart.
    const limitMessage =
      [capped > 0 ? limits.capMessage(capped) : null, heldMessage].filter(Boolean).join("\n\n") ||
      null;
    // Where the next delta starts: this run's start. Documents the storage cap left out are
    // offered again by the next full sync (daily, or Sync now on a `limit_reached`
    // library), or by a delta when they change again.
    const full = state.kind === "full";
    const nextState: DeltaState = {
      v: 1,
      since: state.runStartedAt ?? new Date(startedAt).toISOString(),
      cursor: state.deltaCursor ?? null,
      fingerprint: state.fingerprint ?? fingerprint(library),
    };
    await checkpoint({ status: "succeeded", finishedAt: new Date(now()), cursor: null });
    await release({
      status: limitMessage ? "limit_reached" : "ready",
      lastError: limitMessage,
      lastSyncedAt: new Date(now()),
      nextSyncAt: nextSyncAt(limits.plan === "paid"),
      deltaState: nextState as unknown as Record<string, unknown>,
      ...(full ? { lastFullSyncAt: new Date(state.runStartedAt ?? startedAt) } : {}),
      ...(await totals(db, library.id)),
    });
    log.info("sync succeeded", {
      kind: state.kind,
      ...(state.reason ? { reason: state.reason } : {}),
      ...(capped > 0 ? { notAddedForCap: capped } : {}),
      ...(held > 0 ? { heldForUpdatesLimit: held } : {}),
    });
    return { outcome: "succeeded", runId };
  } catch (error) {
    if (error instanceof StopSlice) {
      if (error.reason === "free_budget") {
        return await fail(error.userMessage ?? FREE_BUDGET_PAUSED, {
          until: new Date(now() + error.retryAfterMs),
        });
      }
      if (error.reason === "gone") {
        // Being deleted: end the run and let go of the lease at once so the deletion can
        // proceed. Nothing on the library row changes (N2).
        await checkpoint({
          status: "cancelled",
          error: "The library is being deleted.",
          finishedAt: new Date(now()),
        });
        await release();
        log.info("slice stopped", { reason: error.reason });
        return { outcome: "gone" };
      }
      if (error.reason === "lease_lost") {
        // Another holder has the lease: write nothing more, leave the run to it.
        await checkpoint({}, false);
        log.info("slice stopped", { reason: error.reason });
        return { outcome: "locked" };
      }
      // Budget used, or the embedding provider asked us to wait: save, release, hand off.
      return await handOff(
        error.reason,
        error.reason === "rate_limited"
          ? new Date(now() + error.retryAfterMs).toISOString()
          : undefined,
      );
    }
    if (error instanceof ConnectorError) {
      const answer =
        error.kind === "auth" && deps.accessRefused ? await deps.accessRefused(library) : null;
      if (answer === "renewed") {
        // The access token had only been ended early, and there is a working one now: the
        // run carries on in its next slice (which starts from `resolveAccess`), at once.
        // Nothing is shown on the library; a source that keeps refusing a token its
        // provider vouches for ends the run below instead of looping.
        state.renewals = (state.renewals ?? 0) + 1;
        if (state.renewals <= MAX_RENEWALS) return await handOff("access_renewed");
        log.warn("source keeps refusing a renewed access token", { renewals: state.renewals });
      }
      const failure =
        answer === "renewed"
          ? new ConnectorError(
              "unavailable",
              "The source kept refusing Shoko's access although its authorization is valid, so the library was not synced. Shoko will try again on the next sync.",
              { detail: "401 after renewals" },
            )
          : (answer ?? error);
      if (failure.retryable) {
        return await fail(failure.message, failure.retryAt ? { at: failure.retryAt } : {});
      }
      return await fail(failure.message);
    }
    // Unexpected (database, index, bug): keep the run alive for a retry, up to a limit.
    state.failures += 1;
    log.error("slice failed unexpectedly", { error, failures: state.failures });
    if (state.failures >= MAX_FAILURES) {
      return await fail(
        "Syncing failed repeatedly because of an error at Shoko. We have been notified; the next scheduled sync will try again.",
        {},
      );
    }
    await checkpoint({ error: "Retrying after an internal error." }, false).catch(() => undefined);
    await release().catch(() => undefined);
    throw error;
  }
}

async function findOrCreateRun(
  db: Database,
  library: Library,
  req: SyncRequest,
  at: Date,
): Promise<Run | undefined> {
  const r = schema.syncRuns;
  if (req.syncRunId) {
    const [run] = await db
      .select()
      .from(r)
      .where(and(eq(r.id, req.syncRunId), eq(r.libraryId, library.id)));
    return run;
  }
  const [active] = await db
    .select()
    .from(r)
    .where(and(eq(r.libraryId, library.id), inArray(r.status, ["queued", "running"])));
  if (active) return active;
  const [created] = await db
    .insert(r)
    .values({
      organizationId: library.organizationId,
      libraryId: library.id,
      trigger: req.trigger,
      status: "running",
      startedAt: at,
    })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const [raced] = await db
    .select()
    .from(r)
    .where(and(eq(r.libraryId, library.id), inArray(r.status, ["queued", "running"])));
  return raced;
}

async function totals(db: Database, libraryId: string) {
  const [row] = await db
    .select({
      storedBytes: sql<string>`COALESCE(SUM(${schema.documents.bytes}), 0)`,
      documentCount: count(),
    })
    .from(schema.documents)
    .where(eq(schema.documents.libraryId, libraryId));
  return { storedBytes: Number(row?.storedBytes ?? 0), documentCount: row?.documentCount ?? 0 };
}

// ---------------------------------------------------------------------------
// One listing page
// ---------------------------------------------------------------------------

interface PageContext {
  deps: SyncDeps;
  library: Library;
  runId: string;
  /** Ids this run gave up on because of the embedding rate limit (see EngineCursor). */
  deferred: Set<string>;
  /** Ids on this page the run already skipped and counted (see EngineCursor). */
  pageSkipped: Set<string>;
  log: Logger;
  counters: Counters;
  /** Re-read under the storage lock before every batch (N10). */
  limits: OrgLimits;
  ctx: ConnectorContext;
  connector: Connector;
  libStored: number;
  /** No new work starts after this instant. */
  deadline: number;
  /** Text fetched by this slice; free slices stop at `maxFetchBytes` (N3). */
  fetchedBytes: number;
  maxFetchBytes: number | null;
  /** Free plan: whose daily embedding allowance this library draws on (`freeOwnerFor`). */
  freeOwner: FreeOwner | string | null;
  /** New or grown documents this run has left out for the storage cap so far. */
  cappedSoFar: () => number;
  now: () => number;
  /** True while the run is a delta (D14a). */
  isDelta: () => boolean;
  /**
   * Renew the lease; throws StopSlice when it is lost or the library is being deleted.
   * Called right before every index write.
   */
  heartbeat: () => Promise<void>;
  /** The lowered batch size (EngineCursor.batchDocs), or null. */
  batchDocs: () => number | null;
  /** A batch of `size` documents was rate limited: halve the batch size (EngineCursor). */
  shrinkBatches: (size: number) => void;
  /** A batch went in: double a lowered batch size again, up to the default. */
  growBatches: () => void;
}

interface Pending {
  doc: SourceDocument;
  bytes: number;
  previous: ManifestRow | undefined;
}

async function loadManifest(
  db: Database,
  libraryId: string,
  sourceIds: string[],
): Promise<Map<string, ManifestRow>> {
  const d = schema.documents;
  const out = new Map<string, ManifestRow>();
  for (let i = 0; i < sourceIds.length; i += 1000) {
    const rows = await db
      .select({
        sourceId: d.sourceId,
        path: d.path,
        title: d.title,
        url: d.url,
        contentHash: d.contentHash,
        sourceVersion: d.sourceVersion,
        lastSeenRunId: d.lastSeenRunId,
        bytes: d.bytes,
      })
      .from(d)
      .where(and(eq(d.libraryId, libraryId), inArray(d.sourceId, sourceIds.slice(i, i + 1000))));
    for (const row of rows) out.set(row.sourceId, row);
  }
  return out;
}

const sameMeta = (m: ManifestRow, ref: SourceDocumentRef) =>
  m.path === ref.path && (m.title ?? undefined) === ref.title && (m.url ?? undefined) === ref.url;

export async function processPage(p: PageContext, listed: SourceDocumentRef[]): Promise<void> {
  const { db } = p.deps;
  const maxFileBytes = p.deps.maxFileBytes ?? MAX_FILE_BYTES;

  // Dedupe within the page (a connector should not repeat ids, but be safe).
  const refs = [...new Map(listed.map((r) => [r.sourceId, r])).values()];
  const manifest = await loadManifest(
    db,
    p.library.id,
    refs.map((r) => r.sourceId),
  );

  // Counters are exact per run although a resumed slice re-lists its page: a document is
  // counted when what happens to it is recorded, in the manifest (`last_seen_run_id` was
  // not this run before) or, for one skipped without a manifest update, in `pageSkipped`,
  // which is saved with the counters.
  // A delta has no deletion step: an indexed document the source reported as changed but
  // that can no longer be indexed (now too big, blank, gone, invalid) is removed here, as a
  // full sync's deletion step would remove it.
  const dropped: string[] = [];
  const skip = (sourceId: string) => {
    p.counters.seen++;
    p.counters.skipped++;
    p.pageSkipped.add(sourceId);
    if (p.isDelta() && manifest.has(sourceId)) dropped.push(sourceId);
  };
  const dropSkipped = async () => {
    if (dropped.length) await removeDocuments(p, dropped.splice(0));
  };

  const unchanged: string[] = [];
  const toFetch: SourceDocumentRef[] = [];
  for (const ref of refs) {
    const m = manifest.get(ref.sourceId);
    // Handled earlier in this run (a resumed page): nothing to do or count.
    if (m && m.lastSeenRunId === p.runId && (!ref.version || m.sourceVersion === ref.version)) {
      continue;
    }
    // Deferred earlier in this run (embedding rate limit): not retried until the next run.
    if (p.deferred.has(ref.sourceId)) continue;
    // Skipped earlier in this run on this page: already counted, not fetched again.
    if (p.pageSkipped.has(ref.sourceId)) continue;
    if (ref.bytes !== undefined && ref.bytes > maxFileBytes) {
      skip(ref.sourceId);
      continue;
    }
    if (m && ref.version && m.sourceVersion === ref.version && sameMeta(m, ref)) {
      unchanged.push(ref.sourceId);
    } else {
      toFetch.push(ref);
    }
  }
  await markSeen(db, p.library.id, p.runId, unchanged);
  // Unchanged rows were not seen by this run yet (the first check above).
  p.counters.seen += unchanged.length;
  if (toFetch.length === 0) return await dropSkipped();

  let batch: Pending[] = [];
  let batchBytes = 0;
  /** Read per document: a rate-limited batch lowers it, and every batch that goes in raises it. */
  const maxDocs = () => Math.min(p.deps.batchDocs ?? DEFAULT_BATCH_DOCS, p.batchDocs() ?? Infinity);
  const maxBytes = p.deps.batchBytes ?? 4 * 1024 * 1024;
  const hashOnly: Array<{ sourceId: string; version: string | null; firstSeen: boolean }> = [];

  const flush = async () => {
    await dropSkipped();
    if (hashOnly.length) {
      const rows = hashOnly.splice(0);
      await markSeenWithVersions(db, p.library.id, p.runId, rows);
      p.counters.seen += rows.filter((r) => r.firstSeen).length;
    }
    if (batch.length) {
      const current = batch;
      batch = [];
      batchBytes = 0;
      await upsertBatch(p, current);
    }
    await p.heartbeat();
    if (p.now() >= p.deadline || overFetchBudget()) throw new StopSlice("budget");
  };
  /** N3: a free slice has fetched its share; it hands off at the next batch boundary. */
  const overFetchBudget = () => p.maxFetchBytes !== null && p.fetchedBytes >= p.maxFetchBytes;

  // N3: under a storage cap, documents already indexed are fetched first (their changes are
  // applied even at the cap), then new ones; and new ones are not fetched at all once this
  // run cannot add anything more: the cap already left a document out, or no room is left.
  // So a capped run over a large source lists, diffs and deletes without downloading what
  // could never be indexed.
  const underCap = p.limits.maxOrgBytes !== null;
  const known = underCap ? toFetch.filter((r) => manifest.has(r.sourceId)) : toFetch;
  const fresh = underCap ? toFetch.filter((r) => !manifest.has(r.sourceId)) : [];
  const capFull = () => {
    const max = p.limits.maxOrgBytes;
    if (max === null) return false;
    return p.cappedSoFar() > 0 || p.limits.otherLibrariesBytes + p.libStored >= max;
  };
  const mayOverflow = () => {
    const max = p.limits.maxOrgBytes;
    return max !== null && p.limits.otherLibrariesBytes + p.libStored + batchBytes > max;
  };
  /** New documents left out for the cap without being fetched, counted as capped ones. */
  const leaveOut = (refs: SourceDocumentRef[]) => {
    for (const ref of refs) {
      p.counters.seen++;
      p.counters.skipped++;
      p.counters.capped++;
      p.pageSkipped.add(ref.sourceId);
    }
  };

  const fetchAndIndex = async (refs: SourceDocumentRef[], stopWhenCapFull: boolean) => {
    const yielded = new Set<string>();
    for await (const { ref, document } of fetchAll(
      p.connector,
      p.ctx,
      refs,
      p.deps.fetchConcurrency ?? 4,
    )) {
      yielded.add(ref.sourceId);
      handle(ref, document);
      if (
        batch.length >= maxDocs() ||
        batchBytes >= maxBytes ||
        hashOnly.length >= 500 ||
        overFetchBudget() ||
        // The batch may no longer fit: settle it now, so the cap is known before more of
        // the source is downloaded.
        (stopWhenCapFull && mayOverflow())
      ) {
        await flush();
      }
      if (stopWhenCapFull && capFull()) {
        // Stop downloading (closing the stream); what was not delivered is left out.
        await flush();
        leaveOut(refs.filter((r) => !yielded.has(r.sourceId)));
        return;
      }
    }
  };

  const handle = (ref: SourceDocumentRef, document: SourceDocument | null) => {
    if (!document) {
      skip(ref.sourceId);
    } else {
      // Same definitions as the index's IndexedDocumentResult, so manifest and index agree.
      const bytes = contentBytes(document.content);
      p.fetchedBytes += bytes;
      const m = manifest.get(document.sourceId);
      const invalid = invalidDocument(document);
      if (invalid) {
        // Skip and record one bad document rather than failing the whole run.
        skip(ref.sourceId);
        // Never the customer's path or source id (I-2): their hashes identify the document.
        p.log.warn("document skipped", {
          reason: invalid,
          sourceIdHash: logHash(document.sourceId),
          pathHash: logHash(document.path),
        });
      } else if (bytes > maxFileBytes || document.content.trim() === "") {
        skip(ref.sourceId);
      } else if (m && m.contentHash === contentHash(document.content) && sameMeta(m, document)) {
        hashOnly.push({
          sourceId: document.sourceId,
          version: document.version ?? null,
          firstSeen: m.lastSeenRunId !== p.runId,
        });
      } else {
        // A connector should yield each id once; if not, the last version wins (as in the
        // index), so one upsert never carries an id twice.
        const dup = batch.findIndex((b) => b.doc.sourceId === document.sourceId);
        if (dup !== -1) {
          batchBytes -= batch[dup]!.bytes;
          batch.splice(dup, 1);
        }
        batch.push({ doc: document, bytes, previous: m });
        batchBytes += bytes;
      }
    }
  };

  await fetchAndIndex(known, false);
  if (fresh.length) {
    if (capFull()) leaveOut(fresh);
    else await fetchAndIndex(fresh, true);
  }
  await flush();
}

/**
 * One page of a delta: first the removals the source reported (which also frees room under
 * the storage cap), then the changed documents through the same diff as a full listing.
 * Idempotent on a re-listed page: a removal finds no manifest row and does nothing, a
 * change already applied compares equal.
 */
export async function applyChanges(p: PageContext, page: ChangesPage): Promise<void> {
  const removed = new Set(page.deletes.filter((id) => typeof id === "string" && id.length > 0));
  if (removed.size) {
    await removeDocuments(p, [...removed]);
    await p.heartbeat();
  }
  await processPage(
    p,
    page.upserts.filter((r) => !removed.has(r.sourceId)),
  );
}

/**
 * Removes documents from the index and the manifest; ids without a manifest row are
 * ignored, so a repeat is harmless and counts nothing.
 */
async function removeDocuments(p: PageContext, sourceIds: string[]): Promise<void> {
  const d = schema.documents;
  for (let i = 0; i < sourceIds.length; i += 500) {
    const rows = await p.deps.db
      .select({ sourceId: d.sourceId })
      .from(d)
      .where(and(eq(d.libraryId, p.library.id), inArray(d.sourceId, sourceIds.slice(i, i + 500))));
    if (!rows.length) continue;
    const present = rows.map((r) => r.sourceId);
    await p.heartbeat();
    await p.deps.index.deleteDocuments(p.library.id, present);
    const gone = await p.deps.db
      .delete(d)
      .where(and(eq(d.libraryId, p.library.id), inArray(d.sourceId, present)))
      .returning({ bytes: d.bytes });
    p.counters.deleted += gone.length;
    p.libStored -= gone.reduce((sum, r) => sum + r.bytes, 0);
  }
}

/** Why @shoko/search would refuse this document, or null. */
function invalidDocument(doc: SourceDocument): string | null {
  if (!doc.sourceId) return "empty source id";
  if (!doc.path) return "empty path";
  if (Buffer.byteLength(doc.sourceId, "utf8") > MAX_KEY_BYTES) return "source id over 4000 bytes";
  if (Buffer.byteLength(doc.path, "utf8") > MAX_KEY_BYTES) return "path over 4000 bytes";
  return null;
}

async function markSeen(db: Database, libraryId: string, runId: string, sourceIds: string[]) {
  const d = schema.documents;
  for (let i = 0; i < sourceIds.length; i += 1000) {
    await db
      .update(d)
      .set({ lastSeenRunId: runId })
      .where(and(eq(d.libraryId, libraryId), inArray(d.sourceId, sourceIds.slice(i, i + 1000))));
  }
}

async function markSeenWithVersions(
  db: Database,
  libraryId: string,
  runId: string,
  rows: Array<{ sourceId: string; version: string | null }>,
) {
  await db.$client.query(
    `UPDATE documents SET last_seen_run_id = $1, source_version = v.version, updated_at = now()
       FROM unnest($3::text[], $4::text[]) AS v(source_id, version)
      WHERE documents.library_id = $2 AND documents.source_id = v.source_id`,
    [runId, libraryId, rows.map((r) => r.sourceId), rows.map((r) => r.version)],
  );
}

/**
 * Both volume limits (D33, #374, #393), decided atomically per free pool or paid organization
 * (second security review N10): under a transaction-scoped advisory lock on the pool, the
 * limits are read again (`loadOrgLimits` in @shoko/billing, which also computes the
 * spending-limit allowance, the updates used in the period and the period's highest stored
 * total) with every other library's current bytes, and the batch is cut to what fits.
 *
 * - Storage: a new document, or a change that grows one, is left out (`capped`) when it
 *   does not fit; changes that keep or shrink the size always go through. The growth the
 *   batch may add is reserved at once on this library's `stored_bytes`, so a library of the
 *   same pool syncing at the same moment sees it. Release writes the real total.
 * - Updates: what each document takes from the period's updates counter (`counters`), its
 *   `cost` (`updateCost`). Past the limit, when it is enforced, a document whose cost does
 *   not fit is held back (`held`). Switched off, the bytes are only counted.
 * - The scope's highest stored total in the period is raised, in the same transaction, to
 *   the most the batch takes the stored total to (and to the stored total itself at the
 *   period's first check).
 *
 * The invariant (#393 criterion 3; review rounds of PR #397). Every write to the scope's
 * stored bytes and two counters happens in a transaction under the scope's lock, here or in
 * `failed`, so a check never sees half of one. Each accepted document keeps a share, `taken`
 * from the updates count and `raised` on the highest stored total, whose sum covers its
 * bytes (a new one: `taken + raised = bytes`; an indexed one: `taken = bytes`), and the room
 * check is passed before anything is embedded. A share is given back only for a document of
 * which the provider embedded nothing. So, for every order of reserve, embed, store and
 * fail:
 *
 * - embedded bytes ≤ the updates counted + the highest stored total recorded, and with the
 *   limit enforced, the updates counted ≤ the limit;
 * - the highest stored total records text that is stored, reserved by a batch in flight, or
 *   embedded by a batch that failed (paid for, not stored: its retry is charged against the
 *   room and held past the limit, never free again);
 * - a batch that failed leaves no reservation: its growth on the library is given back.
 */
async function capToLimits(
  p: PageContext,
  pending: Pending[],
): Promise<{
  accepted: Pending[];
  capped: Pending[];
  held: Pending[];
  /** The batch failed, having embedded `embedded` (source ids) of it. See upsertBatch. */
  failed: (embedded: Set<string>) => Promise<void>;
}> {
  const { db } = p.deps;
  const orgId = p.library.organizationId;
  return db.transaction(async (tx) => {
    const key = p.limits.plan === "free" ? await freePoolKey(tx, orgId) : `org:${orgId}`;
    const lock = sql`select pg_advisory_xact_lock(hashtext(${`storage:${key}`}))`;
    await tx.execute(lock);
    const at = new Date(p.now());
    p.limits = await (p.deps.loadLimits ?? loadLimits)(
      tx,
      orgId,
      p.library.id,
      at,
      p.deps.volumeSwitches,
    );
    const updates = p.limits.volume.updates;
    const accepted: Pending[] = [];
    const capped: Pending[] = [];
    const held: Pending[] = [];
    /** Per accepted document: bytes taken from the updates count, and the peak it raised. */
    const shares = new Map<Pending, { taken: number; raised: number }>();
    const max = p.limits.maxOrgBytes;
    let projected = p.limits.otherLibrariesBytes + p.libStored;
    const recordedPeak = updates.storedPeak.recordedBytes;
    let peak = Math.max(recordedPeak, projected);
    let growth = 0;
    let room = updates.enforced ? updates.limitBytes - updates.usedBytes : Infinity;
    let taken = 0;
    for (const item of pending) {
      const delta = item.bytes - (item.previous?.bytes ?? 0);
      if (max !== null && delta > 0 && projected + delta > max) {
        capped.push(item);
        continue;
      }
      const cost = updateCost(item, projected, peak);
      if (cost > 0 && cost > room) {
        held.push(item);
        continue;
      }
      room -= cost;
      taken += cost;
      projected += delta;
      if (delta > 0) growth += delta;
      const raised = Math.max(0, projected - peak);
      peak += raised;
      shares.set(item, { taken: cost, raised });
      accepted.push(item);
    }
    await tx
      .update(schema.libraries)
      .set({ storedBytes: p.libStored + growth })
      .where(eq(schema.libraries.id, p.library.id));
    const take = async (counter: { key: string; windowMs: number }, amount: number) => {
      if (amount <= 0) return async (_tx: typeof tx, _back: number) => {};
      const { resetAt } = await consumeCounter(tx, {
        ...counter,
        max: Number.MAX_SAFE_INTEGER,
        amount,
        now: at,
      });
      return async (backTx: typeof tx, back: number) => {
        const bounded = Math.min(back, amount);
        if (bounded > 0) await refundCounter(backTx, { ...counter, resetAt, amount: bounded });
      };
    };
    const giveUpdates = await take(updates.counter, taken);
    // Under the lock, so the row is exactly `recordedPeak` until this adds to it.
    const givePeak = await take(updates.storedPeak.counter, peak - recordedPeak);
    const reserved = p.libStored + growth;
    const failed = async (embedded: Set<string>) => {
      const notEmbedded = accepted.filter((a) => !embedded.has(a.doc.sourceId));
      const sum = (k: "taken" | "raised") => notEmbedded.reduce((n, a) => n + shares.get(a)![k], 0);
      await db.transaction(async (back) => {
        await back.execute(lock);
        // Nothing of the batch is stored: its reserved growth goes, unless a slice that took
        // the lease since reserved its own (N10).
        await back
          .update(schema.libraries)
          .set({ storedBytes: p.libStored })
          .where(
            and(eq(schema.libraries.id, p.library.id), eq(schema.libraries.storedBytes, reserved)),
          );
        await giveUpdates(back, sum("taken"));
        await givePeak(back, sum("raised"));
      });
    };
    return { accepted, capped, held, failed };
  });
}

/**
 * #393: the bytes a document takes from the updates count when written at a stored total of
 * `stored`, under the period's highest stored total `peak` (never below `stored`). A
 * document already indexed takes all its bytes (#374). A new one (no manifest row: first
 * seen, renamed, moved, re-added, or in a re-created library) takes the part of its bytes
 * that only brings the stored total back towards `peak`; the part above it is a first import
 * and takes nothing.
 */
export function updateCost(
  item: { bytes: number; previous: unknown },
  stored: number,
  peak: number,
): number {
  if (item.previous) return item.bytes;
  return Math.min(item.bytes, Math.max(0, peak - stored));
}

async function upsertBatch(p: PageContext, pending: Pending[]) {
  // Storage cap and updates limit (see capToLimits). The run carries on, so the complete
  // listing still deletes what the source deleted.
  const { accepted, capped, held, failed } = await capToLimits(p, pending);
  /** Not seen by this run before (see processPage on exact counters). */
  const firstSeen = (item: Pending) => item.previous?.lastSeenRunId !== p.runId;
  /** Counted only once this batch is settled, so a rate-limit hand-off does not count twice. */
  const settleLeftOut = async () => {
    const left = [...capped, ...held];
    if (!left.length) return;
    p.counters.seen += left.filter(firstSeen).length;
    p.counters.skipped += left.length;
    p.counters.capped += capped.length;
    p.counters.held += held.length;
    for (const c of left) p.pageSkipped.add(c.doc.sourceId);
    // An indexed document that grew, or changed past the updates limit, keeps its indexed
    // version: seen, so the deletion step keeps it, but with its old source version, so the
    // next full sync fetches it again. A new one gets no manifest row, so the next sync sees
    // it as new.
    const kept = left.filter((c) => c.previous).map((c) => c.doc.sourceId);
    await markSeen(p.deps.db, p.library.id, p.runId, kept);
  };

  // What counts is what the provider embedded (see capToLimits for the invariant): the index
  // reports each document any of whose text a request embedded (paid for, whatever fails
  // after). A batch that fails stores nothing, so it gives back the growth it reserved on the
  // library; and it gives back the share (updates and raise) of every document it did not
  // report: all of them when it was refused before the index (free budget, lost lease) or no
  // request succeeded (a rate limit, an outage, an unexpected error), so retries count nothing
  // more and a first import stays one. A document embedded in part keeps its share whole, and
  // its retry is charged again (a new one as an update, held past the limit): counted bytes,
  // with the first import's, exceed embedded ones by exactly the part not embedded of the
  // documents a failed call embedded in part.
  const embedded = new Set<string>();
  let settled = false;
  const settleFailed = async () => {
    if (settled) return;
    settled = true;
    await failed(embedded);
  };
  // Once the manifest holds the batch, it is stored: what follows cannot undo it.
  const stored = () => {
    settled = true;
  };
  try {
    await writeAccepted(p, accepted, firstSeen, embedded, settleFailed, stored);
  } catch (error) {
    await settleFailed();
    throw error;
  }
  await settleLeftOut();
}

async function writeAccepted(
  p: PageContext,
  accepted: Pending[],
  firstSeen: (item: Pending) => boolean,
  /** Filled with the documents the provider embedded (see upsertBatch). */
  embedded: Set<string>,
  /** The batch failed: undo what capToLimits reserved, took and raised for it. */
  settleFailed: () => Promise<void>,
  /** The manifest holds the batch: a failure after this is not the batch's. */
  stored: () => void,
) {
  if (accepted.length && p.limits.plan === "free" && p.deps.reserveFreeEmbedBytes) {
    const bytes = accepted.reduce((s, a) => s + a.bytes, 0);
    const owner =
      p.freeOwner ??
      (await (p.deps.freeOwnerFor ?? ((org) => freePoolKey(p.deps.db, org)))(
        p.library.organizationId,
      ));
    const budget = await p.deps.reserveFreeEmbedBytes(bytes, owner);
    if (!budget.allowed) {
      throw new StopSlice(
        "free_budget",
        budget.resumeAt.getTime() - p.now(),
        budget.reason === "person" ? FREE_PERSON_PAUSED : FREE_BUDGET_PAUSED,
      );
    }
  }

  if (accepted.length) {
    const docs: IndexableDocument[] = accepted.map(({ doc }) => ({
      sourceId: doc.sourceId,
      path: doc.path,
      content: doc.content,
      ...(doc.title === undefined ? {} : { title: doc.title }),
      ...(doc.url === undefined ? {} : { url: doc.url }),
      ...(doc.updatedAt === undefined ? {} : { updatedAt: doc.updatedAt }),
    }));
    let indexed;
    // Still the lease holder, and nobody asked for deletion: only then write (N2, I-5).
    await p.heartbeat();
    try {
      indexed = await p.deps.index.upsertDocuments(p.library.id, docs, {
        onEmbedded: (ids) => ids.forEach((id) => embedded.add(id)),
      });
      for (const a of accepted) embedded.add(a.doc.sourceId);
    } catch (error) {
      if (!(error instanceof EmbeddingRateLimitedError)) throw error;
      if (accepted.length > 1) {
        // The manifest records none of this batch (the index may have written a first part:
        // it embeds and writes request by request). Hand off; the next slice re-lists the page
        // and retries these documents once the provider's window has room again, in batches
        // half this size, so a batch the limit can never take does not block the run.
        p.shrinkBatches(accepted.length);
        throw new StopSlice("rate_limited", error.retryAfterMs);
      }
      // One document needs more embedding requests than one wait budget allows under the
      // current limit. Defer it so the rest of the library makes progress; the run ends
      // failed rather than `ready` (see EngineCursor.deferred). An earlier version stays.
      const item = accepted[0]!;
      p.deferred.add(item.doc.sourceId);
      p.log.warn("document deferred by embedding rate limit", {
        pathHash: logHash(item.doc.path),
        bytes: item.bytes,
      });
      if (item.previous) await markSeen(p.deps.db, p.library.id, p.runId, [item.doc.sourceId]);
      if (firstSeen(item)) p.counters.seen++;
      await settleFailed();
      return;
    }
    const results = new Map(indexed.map((r) => [r.sourceId, r]));
    const indexedAt = new Date(p.now());
    const rows = accepted.map(({ doc }) => {
      const r = results.get(doc.sourceId);
      if (!r) throw new Error("the index returned no result for a document it was given");
      return {
        organizationId: p.library.organizationId,
        libraryId: p.library.id,
        sourceId: doc.sourceId,
        path: doc.path,
        title: doc.title ?? null,
        url: doc.url ?? null,
        contentHash: r.contentHash,
        sourceVersion: doc.version ?? null,
        lastSeenRunId: p.runId,
        bytes: r.bytes,
        chunkCount: r.chunkCount,
        sourceUpdatedAt: doc.updatedAt ?? null,
        indexedAt,
      };
    });
    const d = schema.documents;
    await p.deps.db
      .insert(d)
      .values(rows)
      .onConflictDoUpdate({
        target: [d.libraryId, d.sourceId],
        set: {
          path: sql`excluded.path`,
          title: sql`excluded.title`,
          url: sql`excluded.url`,
          contentHash: sql`excluded.content_hash`,
          sourceVersion: sql`excluded.source_version`,
          lastSeenRunId: sql`excluded.last_seen_run_id`,
          bytes: sql`excluded.bytes`,
          chunkCount: sql`excluded.chunk_count`,
          sourceUpdatedAt: sql`excluded.source_updated_at`,
          indexedAt: sql`excluded.indexed_at`,
          updatedAt: indexedAt,
        },
      });
    stored();
    let ingested = 0;
    for (const [i, item] of accepted.entries()) {
      const stored = rows[i]!.bytes;
      ingested += stored;
      p.libStored += stored - (item.previous?.bytes ?? 0);
      if (item.previous) p.counters.updated++;
      else p.counters.added++;
      if (firstSeen(item)) p.counters.seen++;
    }
    p.counters.bytesIngested += ingested;
    await recordIngestedBytes(p.deps.db, p.library.organizationId, ingested, new Date(p.now()));
    p.growBatches();
  }
}
