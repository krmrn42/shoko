import { and, eq, isNull, lt, or } from "drizzle-orm";
import { finishOrganizationDeletion } from "@shoko/access";
import { schema, type Database } from "@shoko/db";
import type { LibraryIndex } from "@shoko/search";

/**
 * Delete a library: first its search namespace, then its rows (documents, runs and grants
 * cascade), then, if its organization is being deleted and this was its last library, the
 * organization (security review H1). Only a library the web app already marked `deleting`
 * is touched, and only while no sync slice holds its lease.
 *
 * The namespace name derives from the library id alone, so a library whose row is already
 * gone (in no organization at all) still has its namespace deleted: that is the `gone`
 * outcome, which is idempotent. A library id that belongs to a live library, in this or
 * any other organization, is never deleted without the `deleting` mark.
 */
export type DeleteOutcome = "deleted" | "gone" | "not_marked" | "locked";

export async function deleteLibrary(
  deps: { db: Database; index: LibraryIndex; now?: () => number },
  req: { organizationId: string; libraryId: string },
): Promise<DeleteOutcome> {
  const L = schema.libraries;
  const now = deps.now ?? Date.now;
  const [lib] = await deps.db
    .select({ status: L.status, organizationId: L.organizationId })
    .from(L)
    .where(eq(L.id, req.libraryId));
  if (!lib) {
    await deps.index.deleteLibrary(req.libraryId);
    await finishOrganizationDeletion(deps.db, req.organizationId);
    return "gone";
  }
  if (lib.organizationId !== req.organizationId || lib.status !== "deleting") return "not_marked";
  const where = and(eq(L.id, req.libraryId), eq(L.organizationId, req.organizationId));
  const claimed = await deps.db
    .update(L)
    .set({ lockedUntil: new Date(now() + 10 * 60_000) })
    .where(and(where, or(isNull(L.lockedUntil), lt(L.lockedUntil, new Date(now())))))
    .returning({ id: L.id });
  if (!claimed.length) return "locked";
  await deps.index.deleteLibrary(req.libraryId);
  await deps.db.delete(L).where(where);
  await finishOrganizationDeletion(deps.db, req.organizationId);
  return "deleted";
}
