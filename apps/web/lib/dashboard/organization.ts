import { and, eq, gt, ne, sql } from "drizzle-orm";
import { parseRoles } from "@shoko/access";
import { schema } from "@shoko/db";
import { audit } from "./audit";
import { ActionError, ValidationError, type Actor, type DashboardContext } from "./context";
import { EVERYONE } from "./groups";
import { authErrorMessage } from "./members";
import { requireManage, requireMember } from "./roles";

function validateOrgName(raw: unknown): string {
  const name = String(raw ?? "").trim();
  if (!name) throw new ValidationError({ name: "Enter a name." });
  if (name.length > 60) throw new ValidationError({ name: "Use 60 characters or fewer." });
  return name;
}

function slugFor(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `${base || "org"}-${crypto.randomUUID().slice(0, 6)}`;
}

/** Organizations the user belongs to, with their role, oldest first. */
export async function listMyOrganizations(db: DashboardContext["db"], userId: string) {
  const rows = await db
    .select({
      id: schema.organizations.id,
      name: schema.organizations.name,
      role: schema.members.role,
    })
    .from(schema.members)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.members.organizationId))
    .where(eq(schema.members.userId, userId))
    .orderBy(schema.members.createdAt);
  return rows.map((r) => ({ ...r, roles: parseRoles(r.role) }));
}

export async function renameOrganization(ctx: DashboardContext, rawName: unknown) {
  // Renaming is organization management: owners and admins (same bar as members).
  await requireManage(ctx, "member.manage");
  const name = validateOrgName(rawName);
  await ctx.db.transaction(async (tx) => {
    await tx
      .update(schema.organizations)
      .set({ name })
      .where(eq(schema.organizations.id, ctx.actor.organizationId));
    await audit(
      tx,
      ctx.actor,
      "organization.update",
      {
        type: "organization",
        id: ctx.actor.organizationId,
      },
      { name },
    );
  });
}

/** Creates an organization owned by the actor and makes it active. */
export async function createOrganization(ctx: DashboardContext, rawName: unknown) {
  await requireMember(ctx);
  const name = validateOrgName(rawName);
  let created: { id: string } | null;
  try {
    created = (await ctx.auth.api.createOrganization({
      headers: ctx.headers,
      body: { name, slug: slugFor(name) },
    })) as { id: string } | null;
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not create the organization."));
  }
  if (!created?.id) throw new ActionError("Could not create the organization.");
  await audit(
    ctx.db,
    ctx.actor,
    "organization.create",
    { type: "organization", id: created.id },
    { name },
    created.id,
  );
  return created.id;
}

/** Switch the session's active organization; the user must belong to it. */
export async function switchOrganization(ctx: DashboardContext, organizationId: string) {
  const rows = await ctx.db
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(
      and(
        eq(schema.members.userId, ctx.actor.userId),
        eq(schema.members.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!rows[0]) throw new ActionError("You are not a member of that organization.");
  try {
    await ctx.auth.api.setActiveOrganization({ headers: ctx.headers, body: { organizationId } });
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not switch organization."));
  }
}

/**
 * Drop every library's index through the jobs API, then the organization (cascading its
 * rows). If any deletion cannot be queued, nothing is deleted and the error says so.
 */
async function deleteOrganizationData(ctx: DashboardContext, organizationId: string) {
  const libs = await ctx.db
    .update(schema.libraries)
    .set({ status: "deleting" })
    .where(eq(schema.libraries.organizationId, organizationId))
    .returning({ id: schema.libraries.id });
  try {
    for (const lib of libs) {
      await ctx.jobs.enqueueLibraryDeletion({ organizationId, libraryId: lib.id });
    }
  } catch {
    throw new ActionError(
      "The libraries are hidden from agents, but their indexes could not be queued for deletion. Nothing else was deleted. Try again in a minute.",
    );
  }
  return libs.length;
}

export async function deleteOrganization(ctx: DashboardContext, confirmation: unknown) {
  await requireManage(ctx, "organization.delete");
  const orgId = ctx.actor.organizationId;
  const [org] = await ctx.db
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  if (!org) throw new ActionError("Organization not found.");
  if (String(confirmation ?? "").trim() !== org.name) {
    throw new ValidationError({ confirmation: "Type the organization name exactly." });
  }
  const libraries = await deleteOrganizationData(ctx, orgId);
  // audit_log cascades from organizations, so this row disappears with the organization.
  // Kept for symmetry; a durable record needs a table outside the cascade (reported).
  await audit(
    ctx.db,
    ctx.actor,
    "organization.delete",
    { type: "organization", id: orgId },
    {
      name: org.name,
      libraries,
    },
  );
  await ctx.db.delete(schema.organizations).where(eq(schema.organizations.id, orgId));
  await moveSessionsOff(ctx, orgId);
}

/** Point sessions that had `organizationId` active at the user's next organization. */
async function moveSessionsOff(ctx: DashboardContext, organizationId: string) {
  const sessions = await ctx.db
    .select({ id: schema.sessions.id, userId: schema.sessions.userId })
    .from(schema.sessions)
    .where(eq(schema.sessions.activeOrganizationId, organizationId));
  for (const s of sessions) {
    const [next] = await ctx.db
      .select({ organizationId: schema.members.organizationId })
      .from(schema.members)
      .where(eq(schema.members.userId, s.userId))
      .orderBy(schema.members.createdAt)
      .limit(1);
    await ctx.db
      .update(schema.sessions)
      .set({ activeOrganizationId: next?.organizationId ?? null })
      .where(eq(schema.sessions.id, s.id));
  }
}

/**
 * What deleting the account would do: organizations deleted with it (the user is their
 * only member) and organizations that block it (the user is the only owner but not alone).
 */
export async function accountDeletionPlan(db: DashboardContext["db"], userId: string) {
  const orgs = await listMyOrganizations(db, userId);
  const deletes: Array<{ id: string; name: string }> = [];
  const blocks: Array<{ id: string; name: string }> = [];
  const leaves: Array<{ id: string; name: string }> = [];
  for (const org of orgs) {
    const members = await db
      .select({ userId: schema.members.userId, role: schema.members.role })
      .from(schema.members)
      .where(eq(schema.members.organizationId, org.id));
    const others = members.filter((m) => m.userId !== userId);
    const otherOwners = others.filter((m) => parseRoles(m.role).includes("owner"));
    if (others.length === 0) deletes.push({ id: org.id, name: org.name });
    else if (org.roles.includes("owner") && otherOwners.length === 0)
      blocks.push({ id: org.id, name: org.name });
    else leaves.push({ id: org.id, name: org.name });
  }
  return { deletes, blocks, leaves };
}

/**
 * Delete the signed-in user. Better Auth's delete-user endpoint is not enabled in
 * @shoko/auth, so this removes the user row directly (sessions, accounts, memberships and
 * OAuth grants cascade) after deleting organizations they are the only member of.
 */
export async function deleteAccount(
  ctx: Omit<DashboardContext, "actor"> & { actor: Actor },
  confirmation: unknown,
) {
  const [user] = await ctx.db
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.actor.userId));
  if (!user) throw new ActionError("Account not found.");
  if (
    String(confirmation ?? "")
      .trim()
      .toLowerCase() !== user.email.toLowerCase()
  ) {
    throw new ValidationError({ confirmation: "Type your email address exactly." });
  }
  const plan = await accountDeletionPlan(ctx.db, ctx.actor.userId);
  if (plan.blocks.length > 0) {
    throw new ActionError(
      `You are the only owner of ${plan.blocks.map((o) => o.name).join(", ")}. Make someone else an owner, or delete it, first.`,
    );
  }
  for (const org of plan.deletes) {
    await deleteOrganizationData(
      { ...ctx, actor: { ...ctx.actor, organizationId: org.id } },
      org.id,
    );
    await ctx.db.delete(schema.organizations).where(eq(schema.organizations.id, org.id));
  }
  for (const org of plan.leaves) {
    await audit(
      ctx.db,
      { ...ctx.actor, organizationId: org.id },
      "member.leave",
      {
        type: "user",
        id: ctx.actor.userId,
      },
      { reason: "account_deleted" },
    );
    await ctx.db
      .delete(schema.groupMembers)
      .where(
        and(
          eq(schema.groupMembers.organizationId, org.id),
          eq(schema.groupMembers.principalType, "user"),
          eq(schema.groupMembers.principalId, ctx.actor.userId),
        ),
      );
  }
  await ctx.db.delete(schema.users).where(eq(schema.users.id, ctx.actor.userId));
}

/**
 * After accepting an invitation, add the new member to the organization's Everyone group.
 * Only for a membership created in the last ten minutes, so a person an admin later took
 * out of Everyone cannot put themselves back.
 */
export async function joinEveryoneAfterInvite(ctx: Pick<DashboardContext, "db" | "actor">) {
  const recent = new Date(Date.now() - 10 * 60_000);
  const [member] = await ctx.db
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(
      and(
        eq(schema.members.userId, ctx.actor.userId),
        eq(schema.members.organizationId, ctx.actor.organizationId),
        gt(schema.members.createdAt, recent),
      ),
    )
    .limit(1);
  if (!member) return false;
  const [group] = await ctx.db
    .select({ id: schema.groups.id })
    .from(schema.groups)
    .where(
      and(
        eq(schema.groups.organizationId, ctx.actor.organizationId),
        eq(schema.groups.name, EVERYONE),
      ),
    )
    .limit(1);
  if (!group) return false;
  const removedBefore = await ctx.db
    .select({ id: schema.auditLog.id })
    .from(schema.auditLog)
    .where(
      and(
        eq(schema.auditLog.organizationId, ctx.actor.organizationId),
        eq(schema.auditLog.action, "group_member.remove"),
        eq(schema.auditLog.targetId, group.id),
        sql`${schema.auditLog.metadata}->>'principalId' = ${ctx.actor.userId}`,
      ),
    )
    .limit(1);
  if (removedBefore.length > 0) return false;
  const inserted = await ctx.db
    .insert(schema.groupMembers)
    .values({
      organizationId: ctx.actor.organizationId,
      groupId: group.id,
      principalType: "user",
      principalId: ctx.actor.userId,
    })
    .onConflictDoNothing()
    .returning({ id: schema.groupMembers.id });
  return inserted.length > 0;
}

/** Libraries per organization that are not yet deleted, for consequences text. */
export async function organizationSummary(ctx: DashboardContext) {
  await requireMember(ctx);
  const [counts] = await ctx.db
    .select({
      libraries: sql<number>`(select count(*)::int from ${schema.libraries} l where l.organization_id = ${ctx.actor.organizationId} and l.status <> 'deleting')`,
      members: sql<number>`(select count(*)::int from ${schema.members} m where m.organization_id = ${ctx.actor.organizationId})`,
      agents: sql<number>`(select count(*)::int from ${schema.agentIdentities} a where a.organization_id = ${ctx.actor.organizationId})`,
    })
    .from(schema.organizations)
    .where(
      and(eq(schema.organizations.id, ctx.actor.organizationId), ne(schema.organizations.id, "")),
    );
  return counts ?? { libraries: 0, members: 0, agents: 0 };
}
