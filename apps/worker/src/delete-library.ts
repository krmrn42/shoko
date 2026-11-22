import { and, eq, isNull, lt, or } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import type { LibraryIndex } from "@shoko/search";

/**
 * Delete a library: first its search namespace, then its rows (documents, runs and grants
 * cascade). Only a library the web app already marked `deleting` is touched, and only while
 * no sync slice holds its lease. Idempotent: a library already gone is success.
 */
export type DeleteOutcome = "deleted" | "gone" | "not_marked" | "locked";

export async function deleteLibrary(
  deps: { db: Database; index: LibraryIndex; now?: () => number },
  req: { organizationId: string; libraryId: string },
): Promise<DeleteOutcome> {
  const L = schema.libraries;
  const now = deps.now ?? Date.now;
  const where = and(eq(L.id, req.libraryId), eq(L.organizationId, req.organizationId));
  const [lib] = await deps.db.select({ status: L.status }).from(L).where(where);
  if (!lib) return "gone";
  if (lib.status !== "deleting") return "not_marked";
  const claimed = await deps.db
    .update(L)
    .set({ lockedUntil: new Date(now() + 10 * 60_000) })
    .where(and(where, or(isNull(L.lockedUntil), lt(L.lockedUntil, new Date(now())))))
    .returning({ id: L.id });
  if (!claimed.length) return "locked";
  await deps.index.deleteLibrary(req.libraryId);
  await deps.db.delete(L).where(where);
  return "deleted";
}
