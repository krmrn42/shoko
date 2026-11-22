import { and, eq, isNotNull, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";

/**
 * Organization lifecycle (security review H1). Deleting an organization is two steps:
 *
 * 1. The request (dashboard or account deletion) hides it at once: members, invitations,
 *    connections and keys go, its libraries become `deleting`, and
 *    `organization_states.deletion_requested_at` is set.
 * 2. The worker deletes each library's search namespace, then the library row, and calls
 *    `finishOrganizationDeletion`, which removes the organization row (and with it every
 *    remaining row that cascades) only once no library is left. The tick retries both.
 *
 * So the organization row never disappears while an index it owns may still exist.
 */

type Executor = Pick<Database, "select" | "execute">;

/** True when the organization is being deleted (or no longer exists). */
export async function isOrganizationGone(db: Executor, organizationId: string): Promise<boolean> {
  const rows = await db
    .select({
      id: schema.organizations.id,
      deleting: schema.organizationStates.deletionRequestedAt,
    })
    .from(schema.organizations)
    .leftJoin(
      schema.organizationStates,
      eq(schema.organizationStates.organizationId, schema.organizations.id),
    )
    .where(eq(schema.organizations.id, organizationId))
    .limit(1);
  return !rows[0] || rows[0].deleting !== null;
}

/**
 * Remove the organization row if its deletion was requested and none of its libraries is
 * left. One statement, so it cannot race a library deletion. Returns true when it deleted.
 */
export async function finishOrganizationDeletion(
  db: Pick<Database, "execute">,
  organizationId: string,
): Promise<boolean> {
  const { rows } = await db.execute<{ id: string }>(sql`
    DELETE FROM ${schema.organizations} o
     WHERE o.id = ${organizationId}
       AND EXISTS (SELECT 1 FROM ${schema.organizationStates} s
                    WHERE s.organization_id = o.id AND s.deletion_requested_at IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM ${schema.libraries} l WHERE l.organization_id = o.id)
    RETURNING o.id`);
  return rows.length > 0;
}

/** Organizations whose deletion was requested, oldest request first. */
export async function organizationsBeingDeleted(
  db: Pick<Database, "select">,
  limit = 100,
): Promise<string[]> {
  const rows = await db
    .select({ id: schema.organizationStates.organizationId })
    .from(schema.organizationStates)
    .where(and(isNotNull(schema.organizationStates.deletionRequestedAt)))
    .orderBy(schema.organizationStates.deletionRequestedAt)
    .limit(limit);
  return rows.map((r) => r.id);
}
