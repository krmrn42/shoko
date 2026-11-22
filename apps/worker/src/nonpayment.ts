import { and, eq, inArray, isNotNull, isNull, ne, notInArray } from "drizzle-orm";
import { librariesOverFreeAllowance, nonPaymentSchedule } from "@shoko/billing";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";

/**
 * Security review N7: what happens after a paid plan ended for non-payment (the dates are
 * `nonPaymentSchedule` in @shoko/billing; the owners were emailed by the web app when it
 * ended). Run by the 5-minute tick:
 *
 * - from the hide date, libraries of the organization that are over the free allowance
 *   (`librariesOverFreeAllowance`) are withheld: `libraries.withheld_for_nonpayment_at`
 *   is set and `@shoko/access` stops returning them. The set is recomputed every tick, so
 *   deleting libraries until the rest fits makes the others searchable again;
 * - from the delete date, those libraries are deleted through `requestLibraryDeletion`.
 *
 * Paying again (a new or recovered subscription) clears all of this in the webhook.
 */
export interface NonPaymentResult {
  withheld: number;
  restored: number;
  deletionsRequested: number;
}

export async function enforceNonPayment(
  deps: {
    db: Database;
    logger: Logger;
    enqueueDeletion?: (job: { organizationId: string; libraryId: string }) => Promise<void>;
  },
  at: Date,
): Promise<NonPaymentResult> {
  const { db } = deps;
  const S = schema.subscriptions;
  const L = schema.libraries;
  const result: NonPaymentResult = { withheld: 0, restored: 0, deletionsRequested: 0 };
  const ended = await db
    .select()
    .from(S)
    .where(and(isNotNull(S.endedForNonpaymentAt), eq(S.plan, "free")));
  for (const row of ended) {
    const schedule = nonPaymentSchedule(row);
    if (!schedule?.ended || at < schedule.hideAt) continue;
    const orgId = row.organizationId;
    const over = await librariesOverFreeAllowance(db, orgId, row.endedForNonpaymentAt!);
    const overIds = over.map((l) => l.id);
    if (overIds.length) {
      result.withheld += (
        await db
          .update(L)
          .set({ withheldForNonpaymentAt: at })
          .where(
            and(
              eq(L.organizationId, orgId),
              inArray(L.id, overIds),
              isNull(L.withheldForNonpaymentAt),
              ne(L.status, "deleting"),
            ),
          )
          .returning({ id: L.id })
      ).length;
    }
    result.restored += (
      await db
        .update(L)
        .set({ withheldForNonpaymentAt: null })
        .where(
          and(
            eq(L.organizationId, orgId),
            isNotNull(L.withheldForNonpaymentAt),
            ...(overIds.length ? [notInArray(L.id, overIds)] : []),
          ),
        )
        .returning({ id: L.id })
    ).length;
    if (at < schedule.deleteAt) continue;
    for (const lib of over) {
      if (await requestLibraryDeletion(deps, { organizationId: orgId, libraryId: lib.id })) {
        result.deletionsRequested++;
        deps.logger.info("library deleted for non-payment", {
          organizationId: orgId,
          libraryId: lib.id,
        });
      }
    }
  }
  return result;
}

/**
 * Delete a library the way the dashboard does (apps/web/lib/dashboard/libraries.ts,
 * `deleteLibrary`): mark it `deleting` (agents stop seeing it at once) and ask the worker
 * to drop its index and rows. A job that cannot be queued is re-sent by the tick's
 * deletion retry. Returns false when it was already being deleted.
 *
 * MERGE NOTE: this is the one place the non-payment rule deletes; adapt it when the
 * dashboard's deletion path changes (e.g. a `libraries.deletion_requested_at` marker).
 */
export async function requestLibraryDeletion(
  deps: {
    db: Database;
    logger: Logger;
    enqueueDeletion?: (job: { organizationId: string; libraryId: string }) => Promise<void>;
  },
  job: { organizationId: string; libraryId: string },
): Promise<boolean> {
  const L = schema.libraries;
  const marked = await deps.db
    .update(L)
    .set({ status: "deleting" })
    .where(
      and(
        eq(L.id, job.libraryId),
        eq(L.organizationId, job.organizationId),
        ne(L.status, "deleting"),
      ),
    )
    .returning({ id: L.id });
  if (!marked.length) return false;
  try {
    await deps.enqueueDeletion?.(job);
  } catch (error) {
    deps.logger.error("could not queue a deletion; the tick re-sends it", {
      libraryId: job.libraryId,
      error,
    });
  }
  return true;
}
