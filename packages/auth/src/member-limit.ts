import { and, asc, eq, sql } from "drizzle-orm";
import { APIError } from "better-auth/api";
import { schema, type Database } from "@shoko/db";

/**
 * Issue #375 (D33): how many people an organization may have. Who decides the number is the
 * caller of `createAuth` (web asks the organization's plan, `@shoko/billing`; this package
 * cannot depend on billing, which depends on it). This module only enforces it, on every
 * path that adds a member:
 *
 * - a new invitation, or one sent again (server.ts, hooks.before of invite-member);
 * - accepting an invitation, and `addMember` (organization hooks, before the member is
 *   written);
 * - and again after the member is written, under a lock per organization, because the
 *   check before counts and then writes, so two joins at the same moment could both pass
 *   it (`keepWithinMemberLimit`).
 *
 * Nobody already in is ever removed: an organization over its limit (it was paid, or the
 * limit came later) keeps everyone and takes nobody until it has fewer than the limit.
 */

/** Members an organization may have, the owner included, or null for no limit. */
export type MemberLimit = (organizationId: string) => Promise<number | null>;

export const NO_MEMBER_LIMIT: MemberLimit = async () => null;

export const MEMBER_LIMIT_REACHED = "MEMBER_LIMIT_REACHED";

/** Who reads the refusal: an owner, who can upgrade the organization, or anyone else. */
export type MemberLimitReader = "owner" | "other";

/**
 * The refusal, in the same words on every path. The way out is the paid plan: Upgrade in
 * Settings, Billing, which only an owner sees.
 */
export function memberLimitMessage(limit: number, reader: MemberLimitReader): string {
  const reached = `This organization has reached its limit of ${limit} members on the free plan.`;
  return reader === "owner"
    ? `${reached} Upgrade it in Settings, Billing to add more.`
    : `${reached} An owner can upgrade it in Settings, Billing.`;
}

export function memberLimitReached(limit: number, reader: MemberLimitReader): APIError {
  return new APIError("FORBIDDEN", {
    code: MEMBER_LIMIT_REACHED,
    message: memberLimitMessage(limit, reader),
  });
}

/** Whether an organization with `members` members takes no one more. */
export function atMemberLimit(members: number, limit: number | null): boolean {
  return limit !== null && members >= limit;
}

type Executor = Pick<Database, "select">;

async function countMembers(db: Executor, organizationId: string): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.members)
    .where(eq(schema.members.organizationId, organizationId));
  return Number(rows[0]?.n ?? 0);
}

/** Refuses, in `reader`'s words, when the organization takes no one more. */
export async function refuseAtMemberLimit(
  db: Database,
  memberLimit: MemberLimit,
  organizationId: string,
  reader: MemberLimitReader,
): Promise<void> {
  const limit = await memberLimit(organizationId);
  if (limit !== null && atMemberLimit(await countMembers(db, organizationId), limit)) {
    throw memberLimitReached(limit, reader);
  }
}

/**
 * After a member was written: under a lock per organization, count again, and if this join
 * took the organization past its limit, remove the member just written. Joins are
 * serialised here, so of two at the same moment exactly one stays. Only the member just
 * written is ever removed. Returns the limit it was removed at (the caller refuses with
 * it), or null when the member stays.
 */
export async function keepWithinMemberLimit(
  db: Database,
  memberLimit: MemberLimit,
  member: { id: string; organizationId: string },
): Promise<number | null> {
  const limit = await memberLimit(member.organizationId);
  if (limit === null) return null;
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`org-members:${member.organizationId}`}))`,
    );
    if ((await countMembers(tx, member.organizationId)) <= limit) return null;
    await tx
      .delete(schema.members)
      .where(
        and(
          eq(schema.members.id, member.id),
          eq(schema.members.organizationId, member.organizationId),
        ),
      );
    return limit;
  });
}

/**
 * Undo what accepting did besides adding the member, once `keepWithinMemberLimit` removed
 * them: the invitation waits again (it can be accepted once the organization has room), and
 * sessions that accepting switched to the organization go back to the person's first one.
 */
export async function reopenInvitation(
  db: Database,
  input: { invitationId: string; organizationId: string; userId: string },
): Promise<void> {
  await db
    .update(schema.invitations)
    .set({ status: "pending" })
    .where(
      and(eq(schema.invitations.id, input.invitationId), eq(schema.invitations.status, "accepted")),
    );
  const [first] = await db
    .select({ organizationId: schema.members.organizationId })
    .from(schema.members)
    .where(eq(schema.members.userId, input.userId))
    .orderBy(asc(schema.members.createdAt))
    .limit(1);
  await db
    .update(schema.sessions)
    .set({ activeOrganizationId: first?.organizationId ?? null })
    .where(
      and(
        eq(schema.sessions.userId, input.userId),
        eq(schema.sessions.activeOrganizationId, input.organizationId),
      ),
    );
}
