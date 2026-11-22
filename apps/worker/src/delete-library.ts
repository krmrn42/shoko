import { randomUUID } from "node:crypto";
import { and, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import { finishOrganizationDeletion } from "@shoko/access";
import { schema, type Database } from "@shoko/db";
import type { LibraryIndex } from "@shoko/search";

/**
 * Delete a library: first its search namespace, then its rows (documents, runs and grants
 * cascade), then, if its organization is being deleted and this was its last library, the
 * organization (security review H1). Only a library whose deletion was requested
 * (`libraries.deletion_requested_at`, which the sync engine never writes: second security
 * review N2) is touched, and only while no sync slice holds its lease.
 *
 * After the namespace is deleted it is checked once more (I-5): a write already in flight
 * when the lease changed hands could re-create it. It is deleted again, up to
 * `VERIFY_ATTEMPTS` times; if it keeps coming back the row stays (outcome `retry`) and the
 * tick asks again, because the row is the only record that the namespace must go.
 *
 * The namespace name derives from the library id alone, so a library whose row is already
 * gone (in no organization at all) still has its namespace deleted: that is the `gone`
 * outcome, which is idempotent. A library id that belongs to a live library, in this or
 * any other organization, is never deleted without the deletion marker.
 */
export type DeleteOutcome = "deleted" | "gone" | "not_marked" | "locked" | "retry";

/** How long the deletion holds the library's lease. */
const DELETION_LEASE_MS = 10 * 60_000;
/** Delete-and-check rounds before leaving a namespace that keeps reappearing to the tick. */
const VERIFY_ATTEMPTS = 3;

/** Delete the namespace until it is confirmed absent; false if it is still there. */
async function deleteNamespace(index: LibraryIndex, libraryId: string): Promise<boolean> {
  for (let attempt = 0; attempt < VERIFY_ATTEMPTS; attempt++) {
    await index.deleteLibrary(libraryId);
    if (!(await index.libraryExists(libraryId))) return true;
  }
  return false;
}

export async function deleteLibrary(
  deps: { db: Database; index: LibraryIndex; now?: () => number },
  req: { organizationId: string; libraryId: string },
): Promise<DeleteOutcome> {
  const L = schema.libraries;
  const now = deps.now ?? Date.now;
  const [lib] = await deps.db
    .select({ deletionRequestedAt: L.deletionRequestedAt, organizationId: L.organizationId })
    .from(L)
    .where(eq(L.id, req.libraryId));
  if (!lib) {
    if (!(await deleteNamespace(deps.index, req.libraryId))) return "retry";
    await finishOrganizationDeletion(deps.db, req.organizationId);
    return "gone";
  }
  if (lib.organizationId !== req.organizationId || !lib.deletionRequestedAt) return "not_marked";
  const where = and(
    eq(L.id, req.libraryId),
    eq(L.organizationId, req.organizationId),
    isNotNull(L.deletionRequestedAt),
  );
  // Take the lease with a token of our own: a sync slice whose lease expired finds the
  // token changed and writes nothing more.
  const lockToken = randomUUID();
  const claimed = await deps.db
    .update(L)
    .set({ lockedUntil: new Date(now() + DELETION_LEASE_MS), lockToken })
    .where(and(where, or(isNull(L.lockedUntil), lt(L.lockedUntil, new Date(now())))))
    .returning({ id: L.id });
  if (!claimed.length) return "locked";
  if (!(await deleteNamespace(deps.index, req.libraryId))) {
    // Let go, so the tick's retry can claim it at once.
    await deps.db
      .update(L)
      .set({ lockedUntil: null, lockToken: null })
      .where(and(where, eq(L.lockToken, lockToken)));
    return "retry";
  }
  await deps.db.delete(L).where(where);
  await finishOrganizationDeletion(deps.db, req.organizationId);
  return "deleted";
}
