import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";

/**
 * The "Everyone" group: every person who joins an organization is put in it, so granting
 * a library to Everyone shares it with the whole organization (D17). Shared by
 * `@shoko/auth` (organization hooks) and the dashboard (grant Everyone on create).
 */
export const EVERYONE_GROUP = "Everyone";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** A database handle or an open transaction. */
export type Executor = Database | Tx;

async function findEveryoneGroupId(db: Executor, organizationId: string) {
  const rows = await db
    .select({ id: schema.groups.id })
    .from(schema.groups)
    .where(
      and(eq(schema.groups.organizationId, organizationId), eq(schema.groups.name, EVERYONE_GROUP)),
    )
    .limit(1);
  return rows[0]?.id ?? null;
}

/**
 * The organization's Everyone group, created with every current member when missing.
 * Returns its id. Called when an organization is created, and by owners and admins when
 * they grant Everyone a library or agent (which re-creates the group if it was deleted).
 */
export async function ensureEveryoneGroup(
  db: Executor,
  organizationId: string,
  addedByUserId: string | null,
): Promise<string> {
  const existing = await findEveryoneGroupId(db, organizationId);
  if (existing) return existing;
  const [group] = await db
    .insert(schema.groups)
    .values({
      organizationId,
      name: EVERYONE_GROUP,
      description: "Every person in the organization.",
    })
    .onConflictDoNothing()
    .returning({ id: schema.groups.id });
  // Lost a race with another creator: the unique (organization, name) row exists now.
  const groupId = group?.id ?? (await findEveryoneGroupId(db, organizationId))!;
  const people = await db
    .select({ userId: schema.members.userId })
    .from(schema.members)
    .where(eq(schema.members.organizationId, organizationId));
  if (people.length > 0) {
    await db
      .insert(schema.groupMembers)
      .values(
        people.map((p) => ({
          organizationId,
          groupId,
          principalType: "user" as const,
          principalId: p.userId,
          addedByUserId,
        })),
      )
      .onConflictDoNothing();
  }
  return groupId;
}

/**
 * Put a person who has just joined the organization into its Everyone group. Runs from
 * Better Auth's organization hooks (invitation accepted, member added), never from
 * anything a member can call, so it cannot be used to undo an admin's decision.
 *
 * Does nothing when:
 * - the organization has no Everyone group (an owner deleted it; granting Everyone a
 *   library re-creates it with every member);
 * - the person is not a member of the organization;
 * - the latest change an owner or admin made to this person's Everyone membership was a
 *   removal (audit log `group_member.remove`). This also holds when that person later
 *   left or was removed from the organization and was invited again: re-inviting
 *   restores membership of the organization, not of Everyone. An admin who wants them
 *   back adds them to Everyone by hand, which records a `group_member.add` and lifts the
 *   rule for future rejoins.
 *
 * Returns whether a row was added.
 */
export async function joinEveryoneGroup(
  db: Executor,
  person: { organizationId: string; userId: string },
): Promise<boolean> {
  const { organizationId, userId } = person;
  const groupId = await findEveryoneGroupId(db, organizationId);
  if (!groupId) return false;
  const member = await db
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(
      and(eq(schema.members.organizationId, organizationId), eq(schema.members.userId, userId)),
    )
    .limit(1);
  if (member.length === 0) return false;
  const [lastChange] = await db
    .select({ action: schema.auditLog.action })
    .from(schema.auditLog)
    .where(
      and(
        eq(schema.auditLog.organizationId, organizationId),
        inArray(schema.auditLog.action, ["group_member.add", "group_member.remove"]),
        eq(schema.auditLog.targetType, "group"),
        eq(schema.auditLog.targetId, groupId),
        sql`${schema.auditLog.metadata}->>'principalType' = 'user'`,
        sql`${schema.auditLog.metadata}->>'principalId' = ${userId}`,
      ),
    )
    .orderBy(desc(schema.auditLog.createdAt))
    .limit(1);
  if (lastChange?.action === "group_member.remove") return false;
  const inserted = await db
    .insert(schema.groupMembers)
    .values({ organizationId, groupId, principalType: "user", principalId: userId })
    .onConflictDoNothing()
    .returning({ id: schema.groupMembers.id });
  return inserted.length > 0;
}
