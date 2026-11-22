import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  EVERYONE_GROUP,
  ensureEveryoneGroup,
  readableLibraries,
  readableLibraryIds,
} from "@shoko/access";
import { schema } from "@shoko/db";
import { audit, type Executor } from "./audit";
import { ActionError, NotFoundError, ValidationError, type DashboardContext } from "./context";
import { requireManage, requireMember } from "./roles";

/**
 * Groups hold people and agents; a grant gives a group read access to a library (D17).
 * Every query is scoped to the session's organization, and composite foreign keys make a
 * cross-organization row impossible in Postgres as a second line of defence.
 */

/**
 * The default group every member of an organization joins. Created with the organization
 * and joined on accepting an invitation by @shoko/auth's organization hooks.
 */
export const EVERYONE = EVERYONE_GROUP;
/** Owners and admins granting Everyone re-create it (with every member) if it was deleted. */
export { ensureEveryoneGroup };

export function validateGroupName(raw: unknown): string {
  const name = String(raw ?? "").trim();
  if (!name) throw new ValidationError({ name: "Enter a name." });
  if (name.length > 60) throw new ValidationError({ name: "Use 60 characters or fewer." });
  return name;
}

export async function findGroup(db: Executor, organizationId: string, groupId: string) {
  const rows = await db
    .select()
    .from(schema.groups)
    .where(and(eq(schema.groups.id, groupId), eq(schema.groups.organizationId, organizationId)))
    .limit(1);
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * Libraries the viewer may see named or counted on group, member and agent pages
 * (security review L4): null for owners and admins (they read everything), otherwise the
 * viewer's own readable set from @shoko/access. A plain member never learns the name,
 * status or size of a library they cannot read from someone else's grants.
 */
export async function viewerLibraryScope(ctx: DashboardContext): Promise<Set<string> | null> {
  const me = await requireMember(ctx);
  if (me.isAdmin) return null;
  return new Set(
    await readableLibraryIds(ctx.db, {
      type: "user",
      id: ctx.actor.userId,
      organizationId: ctx.actor.organizationId,
    }),
  );
}

export async function listGroups(ctx: DashboardContext) {
  const scope = await viewerLibraryScope(ctx);
  const orgId = ctx.actor.organizationId;
  const rows = await ctx.db
    .select({
      id: schema.groups.id,
      name: schema.groups.name,
      description: schema.groups.description,
      people: sql<number>`(select count(*)::int from ${schema.groupMembers} gm where gm.group_id = "groups"."id" and gm.principal_type = 'user')`,
      agents: sql<number>`(select count(*)::int from ${schema.groupMembers} gm where gm.group_id = "groups"."id" and gm.principal_type = 'agent')`,
      libraries: sql<number>`(select count(*)::int from ${schema.libraryGrants} lg where lg.group_id = "groups"."id")`,
    })
    .from(schema.groups)
    .where(eq(schema.groups.organizationId, orgId))
    .orderBy(sql`${schema.groups.name} <> ${EVERYONE}`, sql`lower(${schema.groups.name})`);
  if (!scope) return rows;
  // A plain member's library counts include only libraries they can read themselves.
  const grants = await ctx.db
    .select({ groupId: schema.libraryGrants.groupId, libraryId: schema.libraryGrants.libraryId })
    .from(schema.libraryGrants)
    .where(eq(schema.libraryGrants.organizationId, orgId));
  return rows.map((g) => ({
    ...g,
    libraries: grants.filter((x) => x.groupId === g.id && scope.has(x.libraryId)).length,
  }));
}

export async function getGroupDetail(ctx: DashboardContext, groupId: string) {
  const scope = await viewerLibraryScope(ctx);
  const orgId = ctx.actor.organizationId;
  const group = await findGroup(ctx.db, orgId, groupId);
  if (!group) return null;

  const [people, agents, libraries] = await Promise.all([
    ctx.db
      .select({
        userId: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
      })
      .from(schema.groupMembers)
      .innerJoin(schema.users, eq(schema.users.id, schema.groupMembers.userId))
      .where(
        and(
          eq(schema.groupMembers.groupId, groupId),
          eq(schema.groupMembers.organizationId, orgId),
        ),
      )
      .orderBy(sql`lower(${schema.users.name})`),
    ctx.db
      .select({
        id: schema.agentIdentities.id,
        name: schema.agentIdentities.name,
        status: schema.agentIdentities.status,
      })
      .from(schema.groupMembers)
      .innerJoin(
        schema.agentIdentities,
        and(
          eq(schema.agentIdentities.id, schema.groupMembers.agentIdentityId),
          eq(schema.agentIdentities.organizationId, schema.groupMembers.organizationId),
        ),
      )
      .where(
        and(
          eq(schema.groupMembers.groupId, groupId),
          eq(schema.groupMembers.organizationId, orgId),
        ),
      )
      .orderBy(sql`lower(${schema.agentIdentities.name})`),
    ctx.db
      .select({
        id: schema.libraries.id,
        name: schema.libraries.name,
        sourceType: schema.libraries.sourceType,
        // `deleting` whenever a deletion was requested (the marker, N2), as in libraries.ts.
        status: sql<
          (typeof schema.libraries.status.enumValues)[number]
        >`case when ${schema.libraries.deletionRequestedAt} is not null then 'deleting'::library_status else ${schema.libraries.status} end`,
      })
      .from(schema.libraryGrants)
      .innerJoin(
        schema.libraries,
        and(
          eq(schema.libraries.id, schema.libraryGrants.libraryId),
          eq(schema.libraries.organizationId, schema.libraryGrants.organizationId),
        ),
      )
      .where(
        and(
          eq(schema.libraryGrants.groupId, groupId),
          eq(schema.libraryGrants.organizationId, orgId),
        ),
      )
      .orderBy(sql`lower(${schema.libraries.name})`),
  ]);

  return {
    group,
    people,
    agents,
    libraries: scope ? libraries.filter((l) => scope.has(l.id)) : libraries,
  };
}

/** Groups a principal belongs to, in the actor's organization. */
export async function groupsOf(
  ctx: DashboardContext,
  principal: { type: "user" | "agent"; id: string },
) {
  return ctx.db
    .select({ id: schema.groups.id, name: schema.groups.name })
    .from(schema.groupMembers)
    .innerJoin(
      schema.groups,
      and(
        eq(schema.groups.id, schema.groupMembers.groupId),
        eq(schema.groups.organizationId, schema.groupMembers.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.groupMembers.organizationId, ctx.actor.organizationId),
        eq(schema.groupMembers.principalType, principal.type),
        eq(schema.groupMembers.principalId, principal.id),
      ),
    )
    .orderBy(asc(schema.groups.name));
}

/**
 * What a person or agent can read, resolved by @shoko/access (D16), never re-derived. A
 * plain member viewing someone else sees only the part they can read themselves (L4).
 */
export async function librariesReadableBy(
  ctx: DashboardContext,
  principal: { type: "user" | "agent"; id: string },
) {
  const scope = await viewerLibraryScope(ctx);
  const libraries = await readableLibraries(ctx.db, {
    ...principal,
    organizationId: ctx.actor.organizationId,
  });
  return scope ? libraries.filter((l) => scope.has(l.id)) : libraries;
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

export async function createGroup(
  ctx: DashboardContext,
  input: { name: unknown; description?: unknown },
) {
  await requireManage(ctx, "group.manage");
  const name = validateGroupName(input.name);
  const description =
    String(input.description ?? "")
      .trim()
      .slice(0, 200) || null;
  try {
    return await ctx.db.transaction(async (tx) => {
      const [group] = await tx
        .insert(schema.groups)
        .values({ organizationId: ctx.actor.organizationId, name, description })
        .returning();
      await audit(tx, ctx.actor, "group.create", { type: "group", id: group!.id }, { name });
      return group!;
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ValidationError({ name: "A group with that name exists." });
    throw error;
  }
}

export async function renameGroup(ctx: DashboardContext, groupId: string, rawName: unknown) {
  await requireManage(ctx, "group.manage");
  const name = validateGroupName(rawName);
  const group = await findGroup(ctx.db, ctx.actor.organizationId, groupId);
  if (!group) throw new NotFoundError("That group");
  if (group.name === EVERYONE && name !== EVERYONE) {
    throw new ActionError("The Everyone group keeps its name, so new members keep joining it.");
  }
  try {
    await ctx.db.transaction(async (tx) => {
      await tx
        .update(schema.groups)
        .set({ name })
        .where(
          and(
            eq(schema.groups.id, groupId),
            eq(schema.groups.organizationId, ctx.actor.organizationId),
          ),
        );
      await audit(tx, ctx.actor, "group.update", { type: "group", id: groupId }, { name });
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ValidationError({ name: "A group with that name exists." });
    throw error;
  }
}

export async function deleteGroup(ctx: DashboardContext, groupId: string) {
  await requireManage(ctx, "group.manage");
  const group = await findGroup(ctx.db, ctx.actor.organizationId, groupId);
  if (!group) throw new NotFoundError("That group");
  await ctx.db.transaction(async (tx) => {
    await tx
      .delete(schema.groups)
      .where(
        and(
          eq(schema.groups.id, groupId),
          eq(schema.groups.organizationId, ctx.actor.organizationId),
        ),
      );
    await audit(
      tx,
      ctx.actor,
      "group.delete",
      { type: "group", id: groupId },
      { name: group.name },
    );
  });
}

/** Checks the principal exists in the actor's organization (a member, or an agent identity). */
async function assertPrincipalInOrg(
  ctx: DashboardContext,
  principal: { type: "user" | "agent"; id: string },
) {
  const orgId = ctx.actor.organizationId;
  const rows =
    principal.type === "user"
      ? await ctx.db
          .select({ id: schema.members.id })
          .from(schema.members)
          .where(
            and(eq(schema.members.userId, principal.id), eq(schema.members.organizationId, orgId)),
          )
          .limit(1)
      : await ctx.db
          .select({ id: schema.agentIdentities.id })
          .from(schema.agentIdentities)
          .where(
            and(
              eq(schema.agentIdentities.id, principal.id),
              eq(schema.agentIdentities.organizationId, orgId),
            ),
          )
          .limit(1);
  if (rows.length === 0)
    throw new NotFoundError(principal.type === "user" ? "That person" : "That agent");
}

export async function addGroupMember(
  ctx: DashboardContext,
  groupId: string,
  principal: { type: "user" | "agent"; id: string },
) {
  await requireManage(ctx, "group.manage");
  if (principal.type !== "user" && principal.type !== "agent") throw new NotFoundError();
  const group = await findGroup(ctx.db, ctx.actor.organizationId, groupId);
  if (!group) throw new NotFoundError("That group");
  await assertPrincipalInOrg(ctx, principal);
  await ctx.db.transaction(async (tx) => {
    const inserted = await tx
      .insert(schema.groupMembers)
      .values({
        organizationId: ctx.actor.organizationId,
        groupId,
        principalType: principal.type,
        principalId: principal.id,
        addedByUserId: ctx.actor.userId,
      })
      .onConflictDoNothing()
      .returning({ id: schema.groupMembers.id });
    if (inserted.length > 0) {
      await audit(
        tx,
        ctx.actor,
        "group_member.add",
        { type: "group", id: groupId },
        {
          principalType: principal.type,
          principalId: principal.id,
        },
      );
    }
  });
}

export async function removeGroupMember(
  ctx: DashboardContext,
  groupId: string,
  principal: { type: "user" | "agent"; id: string },
) {
  await requireManage(ctx, "group.manage");
  const group = await findGroup(ctx.db, ctx.actor.organizationId, groupId);
  if (!group) throw new NotFoundError("That group");
  await ctx.db.transaction(async (tx) => {
    const removed = await tx
      .delete(schema.groupMembers)
      .where(
        and(
          eq(schema.groupMembers.organizationId, ctx.actor.organizationId),
          eq(schema.groupMembers.groupId, groupId),
          eq(schema.groupMembers.principalType, principal.type),
          eq(schema.groupMembers.principalId, principal.id),
        ),
      )
      .returning({ id: schema.groupMembers.id });
    if (removed.length > 0) {
      await audit(
        tx,
        ctx.actor,
        "group_member.remove",
        { type: "group", id: groupId },
        {
          principalType: principal.type,
          principalId: principal.id,
        },
      );
    }
  });
}

async function assertLibraryInOrg(ctx: DashboardContext, libraryId: string) {
  const rows = await ctx.db
    .select({ id: schema.libraries.id })
    .from(schema.libraries)
    .where(
      and(
        eq(schema.libraries.id, libraryId),
        eq(schema.libraries.organizationId, ctx.actor.organizationId),
      ),
    )
    .limit(1);
  if (rows.length === 0) throw new NotFoundError("That library");
}

export async function grantLibrary(ctx: DashboardContext, groupId: string, libraryId: string) {
  await requireManage(ctx, "group.manage");
  const group = await findGroup(ctx.db, ctx.actor.organizationId, groupId);
  if (!group) throw new NotFoundError("That group");
  await assertLibraryInOrg(ctx, libraryId);
  await ctx.db.transaction(async (tx) => {
    const inserted = await tx
      .insert(schema.libraryGrants)
      .values({
        organizationId: ctx.actor.organizationId,
        groupId,
        libraryId,
        grantedByUserId: ctx.actor.userId,
      })
      .onConflictDoNothing()
      .returning({ libraryId: schema.libraryGrants.libraryId });
    if (inserted.length > 0) {
      await audit(tx, ctx.actor, "grant.create", { type: "library", id: libraryId }, { groupId });
    }
  });
}

export async function revokeLibrary(ctx: DashboardContext, groupId: string, libraryId: string) {
  await requireManage(ctx, "group.manage");
  await ctx.db.transaction(async (tx) => {
    const removed = await tx
      .delete(schema.libraryGrants)
      .where(
        and(
          eq(schema.libraryGrants.organizationId, ctx.actor.organizationId),
          eq(schema.libraryGrants.groupId, groupId),
          eq(schema.libraryGrants.libraryId, libraryId),
        ),
      )
      .returning({ libraryId: schema.libraryGrants.libraryId });
    if (removed.length === 0) throw new NotFoundError("That grant");
    await audit(tx, ctx.actor, "grant.delete", { type: "library", id: libraryId }, { groupId });
  });
}

/** Group ids that belong to the actor's organization; rejects anything else. */
export async function assertGroupsInOrg(
  ctx: DashboardContext | { db: Executor; actor: DashboardContext["actor"] },
  groupIds: string[],
) {
  const unique = [...new Set(groupIds)];
  if (unique.length === 0) return [];
  const rows = await ctx.db
    .select({ id: schema.groups.id })
    .from(schema.groups)
    .where(
      and(
        eq(schema.groups.organizationId, ctx.actor.organizationId),
        inArray(schema.groups.id, unique),
      ),
    );
  if (rows.length !== unique.length)
    throw new ValidationError({ groups: "Choose groups from this organization." });
  return unique;
}
