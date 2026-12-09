import { and, eq, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { finishOrganizationDeletion, organizationsBeingDeleted } from "@shoko/access";
import { recordStorageSnapshot, SYNC_INTERVAL_MS } from "@shoko/billing";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { deleteExpiredCounters } from "@shoko/db/counters";
import type { SyncJob } from "@shoko/jobs";
import { sendBudgetAlerts, type BudgetAlertDeps } from "./budget-alert";
import { connectionHousekeeping, type Connections } from "./connections";
import { deleteExpiredOAuthTokens, deleteUnusedOAuthClients } from "./maintenance/oauth-clients";
import { enforceNonPayment } from "./nonpayment";
import { effectiveFrequency, isPaid } from "./sync/limits";

/**
 * The 5-minute tick (D14), called by Cloud Scheduler:
 * 1. enqueue libraries whose next sync is due, advancing `next_sync_at` first so two
 *    overlapping ticks never enqueue the same library twice (a free organization's library
 *    by 5 minutes, #377), paid and free organizations in separate batches; libraries of an
 *    organization that has never paid are stored at every 5 minutes first;
 * 2. resume runs that stopped without a successor (lost task, crashed instance), and fail
 *    the ones that have been stuck too long;
 * 3. write today's `usage_days` storage snapshot for every organization with libraries;
 * 4. re-ask for deletions that did not finish (the worker refused while a slice held the
 *    lease, or a direct local call was lost), so a library whose deletion was requested
 *    (`deletion_requested_at`, second security review N2) never lingers;
 * 5. finish organization deletions (security review H1): an organization whose deletion
 *    was requested is removed once none of its libraries is left;
 * 6. delete OAuth access- and refresh-token rows expired over a minute ago (issue #352),
 *    then dynamically registered OAuth clients a day old with no consent and no token row
 *    left, counter rows whose window is over, and expired entries of the revoked-token list;
 * 7. after a paid plan ended for non-payment (security review N7), withhold libraries over
 *    the free allowance from the hide date and delete them from the delete date
 *    (nonpayment.ts);
 * 8. connections (D25, connections.ts): the connections of organizations being deleted
 *    become `removed`; revocations of removed connections that still hold tokens are sent
 *    (again); authorization flows whose state or result expired and removed connections
 *    nothing references are deleted; refreshes whose answer was lost are retried, and
 *    connections whose refresh token would expire unused are refreshed;
 * 9. issue #277: email each owner of a paid organization once per period when the
 *    projected bill reaches the spending limit (budget-alert.ts), when email is configured.
 */
export interface TickDeps {
  db: Database;
  logger: Logger;
  enqueue: (job: SyncJob) => Promise<void>;
  enqueueDeletion?: (job: { organizationId: string; libraryId: string }) => Promise<void>;
  /** D25: ask for a removed connection's tokens to be revoked and deleted. */
  enqueueRevocation?: (job: { organizationId: string; connectionId: string }) => Promise<void>;
  /** D25: the worker's connections (refresh). Absent: step 8 refreshes nothing. */
  connections?: Pick<Connections, "refreshDue">;
  sliceBudgetMs: number;
  now?: () => number;
  /** Max libraries enqueued per tick. */
  batch?: number;
  /** Issue #277: how to send the spending-limit email. Absent: step 9 is off. */
  budgetAlerts?: Pick<BudgetAlertDeps, "send" | "webUrl">;
}

export interface TickResult {
  enqueued: number;
  resumed: number;
  abandoned: number;
  usageOrganizations: number;
  deletionsRetried: number;
  organizationsDeleted: number;
  /** Issue #352: OAuth token rows whose expiry has passed, revoked or not. */
  oauthAccessTokensDeleted: number;
  oauthRefreshTokensDeleted: number;
  oauthClientsDeleted: number;
  countersDeleted: number;
  revokedTokensDeleted: number;
  /** D24: GitHub authorizations whose state or repository list expired. */
  githubLinkFlowsDeleted: number;
  /** D25: connection authorizations whose state or result expired. */
  connectionFlowsDeleted: number;
  /** D25: revocations of removed connections sent (or sent again) to the worker. */
  connectionRevocationsSent: number;
  /** D25: removed connections without tokens that no library references any more. */
  connectionsDeleted: number;
  /** D25: connections refreshed to keep them alive or to recover a lost answer. */
  connectionsRefreshed: number;
  /** N7: libraries withheld, made searchable again, and deleted for non-payment. */
  librariesWithheld: number;
  librariesRestored: number;
  nonPaymentDeletions: number;
  /** Issue #277: spending-limit emails sent, and sends that failed. */
  budgetAlertsSent: number;
  budgetAlertsFailed: number;
}

/** A freshly created library gets its initial sync from the dashboard; give it this long. */
const NEW_LIBRARY_GRACE_MS = 2 * 60_000;
/** A running run untouched for this long after its lease expired has lost its task. */
const STALL_EXTRA_MS = 10 * 60_000;
/** Give up on a run that has made no progress for this long. */
const ABANDON_AFTER_MS = 6 * 60 * 60_000;
/** A library still not deleted this long after its deletion was requested gets it re-sent. */
const DELETION_RETRY_MS = 10 * 60_000;
/** A removed connection still holding tokens this long gets its revocation re-sent. */
const REVOCATION_RETRY_MS = 2 * 60_000;

export async function runTick(deps: TickDeps): Promise<TickResult> {
  const now = deps.now ?? Date.now;
  const at = new Date(now());
  const { db } = deps;
  const L = schema.libraries;
  const R = schema.syncRuns;
  const result: TickResult = {
    enqueued: 0,
    resumed: 0,
    abandoned: 0,
    usageOrganizations: 0,
    deletionsRetried: 0,
    organizationsDeleted: 0,
    oauthAccessTokensDeleted: 0,
    oauthRefreshTokensDeleted: 0,
    oauthClientsDeleted: 0,
    countersDeleted: 0,
    revokedTokensDeleted: 0,
    githubLinkFlowsDeleted: 0,
    connectionFlowsDeleted: 0,
    connectionRevocationsSent: 0,
    connectionsDeleted: 0,
    connectionsRefreshed: 0,
    librariesWithheld: 0,
    librariesRestored: 0,
    nonPaymentDeletions: 0,
    budgetAlertsSent: 0,
    budgetAlertsFailed: 0,
  };
  const paidCache = new Map<string, boolean>();
  const paid = async (org: string) => {
    if (!paidCache.has(org)) paidCache.set(org, await isPaid(db, org));
    return paidCache.get(org)!;
  };

  // 1. Due libraries without an active run.
  //
  // #377: libraries of an organization that has never paid sync every 5 minutes and say so.
  // Their stored frequency was never a choice (Free offered only daily before) and never
  // billed, so it becomes `live`, the frequency it keeps if the organization pays, and a
  // schedule left from the daily interval is brought within 5 minutes. Once an organization
  // has paid, only its owner changes a library's stored frequency (it is what the library
  // is billed at); when the plan ends the library syncs every 5 minutes without it changing.
  const S = schema.subscriptions;
  await db
    .update(L)
    .set({
      syncFrequency: "live",
      nextSyncAt: sql`CASE WHEN ${L.nextSyncAt} IS NULL THEN NULL ELSE LEAST(${L.nextSyncAt}, ${new Date(now() + SYNC_INTERVAL_MS.live)}) END`,
    })
    .where(
      and(
        ne(L.syncFrequency, "live"),
        ne(L.status, "paused"),
        isNull(L.deletionRequestedAt),
        sql`NOT EXISTS (SELECT 1 FROM ${S} WHERE ${S.organizationId} = ${L.organizationId} AND (${S.plan} = 'paid' OR ${S.paidSince} IS NOT NULL))`,
      ),
    );

  // Paid and free organizations each get a batch, so however many free libraries are due,
  // a paid library is still enqueued at its interval (#377 review M1). Paid is
  // `isPaidRow`: the paid plan, active or past due.
  const paidOrg = sql`EXISTS (SELECT 1 FROM ${S} WHERE ${S.organizationId} = ${L.organizationId} AND ${S.plan} = 'paid' AND ${S.state} IN ('active', 'past_due'))`;
  const dueFor = (plan: "paid" | "free") =>
    db
      .select({
        id: L.id,
        organizationId: L.organizationId,
        syncFrequency: L.syncFrequency,
        nextSyncAt: L.nextSyncAt,
        status: L.status,
      })
      .from(L)
      .where(
        and(
          isNull(L.deletionRequestedAt),
          ne(L.status, "paused"),
          or(
            lte(L.nextSyncAt, at),
            and(isNull(L.nextSyncAt), lt(L.createdAt, new Date(now() - NEW_LIBRARY_GRACE_MS))),
          ),
          sql`NOT EXISTS (SELECT 1 FROM ${R} WHERE ${R.libraryId} = ${L.id} AND ${R.status} IN ('queued', 'running'))`,
          plan === "paid" ? paidOrg : sql`NOT ${paidOrg}`,
        ),
      )
      .orderBy(sql`${L.nextSyncAt} ASC NULLS FIRST`)
      .limit(deps.batch ?? 100);
  const due = [...(await dueFor("paid")), ...(await dueFor("free"))];

  for (const lib of due) {
    const frequency = effectiveFrequency(await paid(lib.organizationId), lib.syncFrequency);
    const next = new Date(now() + SYNC_INTERVAL_MS[frequency]);
    const claimed = await db
      .update(L)
      .set({ nextSyncAt: next })
      .where(
        and(
          eq(L.id, lib.id),
          // Still due: a concurrent tick that claimed it has moved it into the future.
          or(isNull(L.nextSyncAt), lte(L.nextSyncAt, at)),
        ),
      )
      .returning({ id: L.id });
    if (!claimed.length) continue; // another tick got it
    // The run is created here, `queued`, and the job names it (slice 1): while it waits in
    // the queue or runs, the NOT EXISTS above keeps the library from being enqueued again,
    // so a slow queue cannot stack up syncs of one library; a duplicate delivery of the job
    // is dropped by the worker as a finished slice; a lost one is resumed by step 2.
    const trigger = lib.nextSyncAt === null && lib.status === "pending" ? "initial" : "scheduled";
    const [run] = await db
      .insert(R)
      .values({ organizationId: lib.organizationId, libraryId: lib.id, trigger, status: "queued" })
      .onConflictDoNothing()
      .returning({ id: R.id });
    if (!run) continue; // a run started meanwhile (Sync now)
    try {
      await deps.enqueue({
        organizationId: lib.organizationId,
        libraryId: lib.id,
        trigger,
        syncRunId: run.id,
        slice: 1,
      });
      result.enqueued++;
    } catch (error) {
      deps.logger.error("tick could not enqueue a sync", { libraryId: lib.id, error });
      await db.delete(R).where(and(eq(R.id, run.id), eq(R.status, "queued"), eq(R.slices, 0)));
      await db.update(L).set({ nextSyncAt: lib.nextSyncAt }).where(eq(L.id, lib.id));
    }
  }

  // 2. Stalled runs: active, lease free or expired, no update for a while.
  const stalledBefore = new Date(now() - deps.sliceBudgetMs - STALL_EXTRA_MS);
  const stalled = await db
    .select({
      id: R.id,
      organizationId: R.organizationId,
      libraryId: R.libraryId,
      trigger: R.trigger,
      slices: R.slices,
      updatedAt: R.updatedAt,
    })
    .from(R)
    .innerJoin(L, eq(L.id, R.libraryId))
    .where(
      and(
        inArray(R.status, ["queued", "running"]),
        lt(R.updatedAt, stalledBefore),
        or(isNull(L.lockedUntil), lt(L.lockedUntil, at)),
        isNull(L.deletionRequestedAt),
      ),
    )
    .limit(deps.batch ?? 100);
  for (const run of stalled) {
    if (run.updatedAt.getTime() < now() - ABANDON_AFTER_MS) {
      const message =
        "The sync stopped and could not be resumed. The next scheduled sync will start again.";
      await db
        .update(R)
        .set({ status: "failed", error: message, finishedAt: at })
        .where(and(eq(R.id, run.id), inArray(R.status, ["queued", "running"])));
      await db
        .update(L)
        .set({ status: "error", lastError: message })
        .where(and(eq(L.id, run.libraryId), isNull(L.deletionRequestedAt)));
      result.abandoned++;
      continue;
    }
    try {
      await deps.enqueue({
        organizationId: run.organizationId,
        libraryId: run.libraryId,
        trigger: run.trigger,
        syncRunId: run.id,
        slice: run.slices + 1,
      });
      result.resumed++;
    } catch (error) {
      deps.logger.error("tick could not resume a run", { syncRunId: run.id, error });
    }
  }

  // 3. Usage snapshot, per organization with libraries, weighted by each library's stored
  // frequency: what it is billed at once paid. A free organization's day is billed only if
  // it upgrades that day, and then from the upgrade on (#377: at the frequency the owner
  // chose while paid, not at the 5-minute interval the free plan syncs it at).
  const orgs = await db.selectDistinct({ id: L.organizationId }).from(L);
  for (const org of orgs) {
    await recordStorageSnapshot(db, org.id, { at });
    result.usageOrganizations++;
  }

  // 4. Deletions that did not finish.
  if (deps.enqueueDeletion) {
    const stuck = await db
      .select({ id: L.id, organizationId: L.organizationId })
      .from(L)
      .where(
        and(
          isNotNull(L.deletionRequestedAt),
          or(isNull(L.lockedUntil), lt(L.lockedUntil, at)),
          lt(L.deletionRequestedAt, new Date(now() - DELETION_RETRY_MS)),
        ),
      )
      .limit(deps.batch ?? 100);
    for (const lib of stuck) {
      try {
        await deps.enqueueDeletion({ organizationId: lib.organizationId, libraryId: lib.id });
        result.deletionsRetried++;
      } catch (error) {
        deps.logger.error("tick could not re-send a deletion", { libraryId: lib.id, error });
      }
    }
  }

  // 5. Organizations being deleted: every library is marked (step 4 keeps re-sending their
  // deletions); the organization row goes when the last library has.
  const deletedOrganizations = await organizationsBeingDeleted(db, deps.batch ?? 100);
  for (const organizationId of deletedOrganizations) {
    await db
      .update(L)
      .set({ status: "deleting", deletionRequestedAt: at })
      .where(and(eq(L.organizationId, organizationId), isNull(L.deletionRequestedAt)));
    if (await finishOrganizationDeletion(db, organizationId)) result.organizationsDeleted++;
  }

  // 6. Housekeeping (security review H2). OAuth token rows expired over a minute ago,
  // revoked or not (issue #352; unexpired revoked rows stay for Better Auth's reuse
  // detection, and the minute lets a refresh accepted just before the expiry finish).
  // Then dynamically registered OAuth clients registered over a day ago with no consent and
  // no token row left: one nobody approved, or one disconnected on the Connect page in the
  // tick that deletes its last expired refresh row. Then counter windows that are over, and
  // revoked access-token ids whose token has expired anyway (RFC 7009 list; revocation also
  // prunes it).
  try {
    const expired = await deleteExpiredOAuthTokens(db, at);
    result.oauthAccessTokensDeleted = expired.accessTokens;
    result.oauthRefreshTokensDeleted = expired.refreshTokens;
    result.oauthClientsDeleted = await deleteUnusedOAuthClients(db, at);
    result.countersDeleted = await deleteExpiredCounters(db, at);
    result.revokedTokensDeleted = (
      await db
        .delete(schema.oauthRevokedAccessTokens)
        .where(lt(schema.oauthRevokedAccessTokens.expiresAt, at))
        .returning({ jti: schema.oauthRevokedAccessTokens.jti })
    ).length;
    // D24: what a person's GitHub authorization showed is kept 30 minutes (the privacy
    // page promises it is deleted within minutes after that).
    result.githubLinkFlowsDeleted = (
      await db
        .delete(schema.githubLinkFlows)
        .where(lt(schema.githubLinkFlows.expiresAt, at))
        .returning({ id: schema.githubLinkFlows.id })
    ).length;
  } catch (error) {
    deps.logger.error("tick housekeeping failed", { error });
  }

  // 7. Non-payment steps (N7).
  try {
    const np = await enforceNonPayment(
      {
        db,
        logger: deps.logger,
        ...(deps.enqueueDeletion ? { enqueueDeletion: deps.enqueueDeletion } : {}),
      },
      at,
    );
    result.librariesWithheld = np.withheld;
    result.librariesRestored = np.restored;
    result.nonPaymentDeletions = np.deletionsRequested;
  } catch (error) {
    deps.logger.error("tick non-payment step failed", { error });
  }

  // 8. Connections (D25).
  try {
    const housekeeping = await connectionHousekeeping(db, at, {
      organizationsBeingDeleted: deletedOrganizations,
      resendAfterMs: REVOCATION_RETRY_MS,
      limit: deps.batch ?? 100,
    });
    result.connectionFlowsDeleted = housekeeping.flowsDeleted;
    result.connectionsDeleted = housekeeping.connectionsDeleted;
    if (deps.enqueueRevocation) {
      for (const job of housekeeping.revocations) {
        try {
          await deps.enqueueRevocation(job);
          result.connectionRevocationsSent++;
        } catch (error) {
          deps.logger.error("tick could not send a connection revocation", {
            connectionId: job.connectionId,
            error,
          });
        }
      }
    }
    if (deps.connections) {
      const refreshed = await deps.connections.refreshDue();
      result.connectionsRefreshed = refreshed.refreshed;
    }
  } catch (error) {
    deps.logger.error("tick connections step failed", { error });
  }

  // 9. Spending-limit emails (issue #277), after step 3's snapshot.
  if (deps.budgetAlerts) {
    try {
      const alerts = await sendBudgetAlerts(
        { db, logger: deps.logger, ...deps.budgetAlerts, clock: () => new Date(now()) },
        at,
      );
      result.budgetAlertsSent = alerts.sent;
      result.budgetAlertsFailed = alerts.failed;
    } catch (error) {
      deps.logger.error("tick budget alert step failed", { error });
    }
  }

  return result;
}
