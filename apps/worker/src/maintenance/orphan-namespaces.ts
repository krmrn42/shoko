import { inArray } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { isNotFound, type TpufClient } from "@shoko/search";

/**
 * Find (and with `apply`, delete) search namespaces that no library row owns: indexes left
 * behind by the organization-deletion bug fixed in the security review (H1), or by any
 * future path that drops a library row without its namespace.
 *
 * Only names that start with `prefix` and end in a library-id-shaped suffix are looked at,
 * so another environment's namespaces (a different prefix, I5) are never touched. A
 * library that still has a row, in any state including `deleting`, is not an orphan: the
 * worker deletes those itself.
 */
export interface OrphanReport {
  scanned: number;
  orphans: string[];
  deleted: string[];
  /** Names under the prefix that are not a library namespace; listed, never deleted. */
  skipped: string[];
}

const LIBRARY_ID = /^[A-Za-z0-9-]{1,100}$/;

export async function cleanOrphanNamespaces(
  deps: { db: Pick<Database, "select">; client: TpufClient; prefix: string },
  options: { apply: boolean },
): Promise<OrphanReport> {
  if (!deps.client.namespaces) throw new Error("this turbopuffer client cannot list namespaces");
  if (!deps.prefix) throw new Error("a namespace prefix is required");
  const report: OrphanReport = { scanned: 0, orphans: [], deleted: [], skipped: [] };
  const candidates = new Map<string, string>(); // library id -> namespace
  for await (const ns of deps.client.namespaces({ prefix: deps.prefix })) {
    if (!ns.id.startsWith(deps.prefix)) continue;
    report.scanned++;
    const libraryId = ns.id.slice(deps.prefix.length);
    if (LIBRARY_ID.test(libraryId)) candidates.set(libraryId, ns.id);
    else report.skipped.push(ns.id);
  }
  const ids = [...candidates.keys()];
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await deps.db
      .select({ id: schema.libraries.id })
      .from(schema.libraries)
      .where(inArray(schema.libraries.id, ids.slice(i, i + 500)));
    for (const r of rows) known.add(r.id);
  }
  for (const [libraryId, ns] of candidates) {
    if (known.has(libraryId)) continue;
    report.orphans.push(ns);
    if (!options.apply) continue;
    try {
      await deps.client.namespace(ns).deleteAll();
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    report.deleted.push(ns);
  }
  report.orphans.sort();
  return report;
}
