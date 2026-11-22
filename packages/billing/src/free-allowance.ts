import { sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { FREE_TIER } from "./units";

/**
 * The free allowance (D6: 100 MB, 3 libraries) belongs to a person, not to each
 * organization (security review H2): it is shared by every free organization the same
 * person created (`organization_states.created_by_user_id`), so creating more
 * organizations does not create more free indexing. An organization with no recorded
 * creator is a pool of its own. Paid organizations are not part of any pool.
 *
 * Used by the dashboard when adding a library and by the worker's limit check, so both
 * enforce the same thing.
 */

type Queryable = Pick<Database, "execute">;

/** SQL: the organization `org` is on a paid plan (same rule as the worker and dashboard). */
const isPaidSql = (org: unknown) => sql`EXISTS (
  SELECT 1 FROM ${schema.subscriptions} sub
   WHERE sub.organization_id = ${org} AND sub.plan = 'paid'
     AND sub.state IN ('active', 'past_due'))`;

/** Organizations sharing `organizationId`'s free allowance, including itself. */
export async function freePoolOrganizationIds(
  db: Queryable,
  organizationId: string,
): Promise<string[]> {
  const { rows } = await db.execute<{ id: string }>(sql`
    SELECT o.id FROM ${schema.organizations} o
      JOIN ${schema.organizationStates} s ON s.organization_id = o.id
     WHERE s.created_by_user_id IS NOT NULL
       AND s.created_by_user_id = (SELECT created_by_user_id FROM ${schema.organizationStates}
                                    WHERE organization_id = ${organizationId})
       AND s.deletion_requested_at IS NULL
       AND NOT ${isPaidSql(sql`o.id`)}
    UNION SELECT ${organizationId}`);
  return [...new Set(rows.map((r) => r.id))];
}

/** A stable lock key for "adding a library to this allowance". */
export async function freePoolKey(db: Queryable, organizationId: string): Promise<string> {
  const { rows } = await db.execute<{ owner: string | null }>(sql`
    SELECT created_by_user_id AS owner FROM ${schema.organizationStates}
     WHERE organization_id = ${organizationId}`);
  const owner = rows[0]?.owner;
  return owner ? `user:${owner}` : `org:${organizationId}`;
}

export interface PoolLibrary {
  id: string;
  organizationId: string;
  storedBytes: number;
}

/** Libraries (not being deleted) in the allowance, oldest first. */
export async function freePoolLibraries(
  db: Queryable,
  organizationId: string,
): Promise<PoolLibrary[]> {
  const orgs = await freePoolOrganizationIds(db, organizationId);
  const { rows } = await db.execute<{ id: string; organization_id: string; stored_bytes: string }>(
    sql`SELECT id, organization_id, stored_bytes FROM ${schema.libraries}
         WHERE organization_id IN (${sql.join(
           orgs.map((o) => sql`${o}`),
           sql`, `,
         )})
           AND deletion_requested_at IS NULL
         ORDER BY created_at ASC, id ASC`,
  );
  return rows.map((r) => ({
    id: r.id,
    organizationId: r.organization_id,
    storedBytes: Number(r.stored_bytes),
  }));
}

/**
 * Security review N7: the libraries of `organizationId` that do not fit in the free
 * allowance, oldest first. The allowance holds the pool's 3 oldest libraries as long as
 * their sizes fit in 100 MB together, taken oldest first (a library that does not fit is
 * skipped, a later smaller one may still fit); everything else is over it. Only libraries
 * created before `createdBefore` (the non-payment ending) are returned, so one added on the
 * free plan afterwards is never withheld or deleted by this rule.
 */
export async function librariesOverFreeAllowance(
  db: Queryable,
  organizationId: string,
  createdBefore: Date,
): Promise<Array<{ id: string; name: string }>> {
  const pool = await freePoolLibraries(db, organizationId);
  const within = new Set<string>();
  let used = 0;
  for (const lib of pool.slice(0, FREE_TIER.maxLibraries)) {
    if (used + lib.storedBytes <= FREE_TIER.maxStoredBytes) {
      within.add(lib.id);
      used += lib.storedBytes;
    }
  }
  const over = pool.filter((l) => l.organizationId === organizationId && !within.has(l.id));
  if (over.length === 0) return [];
  const { rows } = await db.execute<{ id: string; name: string }>(
    sql`SELECT id, name FROM ${schema.libraries}
         WHERE organization_id = ${organizationId}
           AND id IN (${sql.join(
             over.map((l) => sql`${l.id}`),
             sql`, `,
           )})
           AND created_at < ${createdBefore.toISOString()}
         ORDER BY created_at ASC, id ASC`,
  );
  return rows;
}

/** Library count and stored bytes across the allowance. */
export async function freePoolUsage(db: Queryable, organizationId: string) {
  const libs = await freePoolLibraries(db, organizationId);
  return {
    libraries: libs.length,
    storedBytes: libs.reduce((s, l) => s + l.storedBytes, 0),
    organizations: new Set(libs.map((l) => l.organizationId)).size,
  };
}
