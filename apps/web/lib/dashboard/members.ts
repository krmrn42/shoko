import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { parseRoles, type OrgRole } from "@shoko/access";
import {
  atMemberLimit,
  currentRequestState,
  withEmailState,
  type InvitationEmailOutcome,
} from "@shoko/auth";
import { schema } from "@shoko/db";
import { audit } from "./audit";
import { ActionError, NotFoundError, ValidationError, type DashboardContext } from "./context";
import { requireManage, requireMember, requireVerifiedEmail } from "./roles";

/**
 * Members and invitations. Writes go through Better Auth's organization plugin (so its
 * hooks run, e.g. dropping a removed member's group rows), after our own role check via
 * @shoko/access and our own last-owner guard.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function invitationLink(ctx: Pick<DashboardContext, "config">, invitationId: string) {
  return `${ctx.config.web.publicUrl}/accept-invitation/${invitationId}`;
}

/** Turns a Better Auth APIError into a sentence a person can act on. */
export function authErrorMessage(error: unknown, fallback: string): string {
  const e = error as { body?: { message?: string; code?: string }; message?: string };
  const code = e?.body?.code ?? "";
  const known: Record<string, string> = {
    USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: "That person is already a member.",
    USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: "That person already has an invitation.",
    YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER:
      "The organization needs at least one owner.",
    YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER:
      "The organization needs at least one owner.",
    INVALID_PASSWORD: "The current password is wrong.",
    PASSWORD_TOO_SHORT: "Use at least 10 characters.",
    ORGANIZATION_ALREADY_EXISTS: "That organization already exists.",
  };
  return known[code] ?? e?.body?.message ?? fallback;
}

async function ownerCount(ctx: DashboardContext): Promise<number> {
  const rows = await ctx.db
    .select({ role: schema.members.role })
    .from(schema.members)
    .where(eq(schema.members.organizationId, ctx.actor.organizationId));
  return rows.filter((r) => parseRoles(r.role).includes("owner")).length;
}

async function findMember(ctx: DashboardContext, memberId: string) {
  const rows = await ctx.db
    .select({
      id: schema.members.id,
      userId: schema.members.userId,
      role: schema.members.role,
      email: schema.users.email,
    })
    .from(schema.members)
    .innerJoin(schema.users, eq(schema.users.id, schema.members.userId))
    .where(
      and(
        eq(schema.members.id, memberId),
        eq(schema.members.organizationId, ctx.actor.organizationId),
      ),
    )
    .limit(1);
  const member = rows[0];
  if (!member) throw new NotFoundError("That member");
  return { ...member, roles: parseRoles(member.role) };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listMembers(ctx: DashboardContext) {
  const me = await requireMember(ctx);
  const members = await ctx.db
    .select({
      id: schema.members.id,
      userId: schema.users.id,
      name: schema.users.name,
      email: schema.users.email,
      role: schema.members.role,
      joinedAt: schema.members.createdAt,
    })
    .from(schema.members)
    .innerJoin(schema.users, eq(schema.users.id, schema.members.userId))
    .where(eq(schema.members.organizationId, ctx.actor.organizationId))
    .orderBy(asc(schema.members.createdAt));

  const invitations = me.can("member.manage")
    ? (
        await ctx.db
          .select({
            id: schema.invitations.id,
            email: schema.invitations.email,
            role: schema.invitations.role,
            expiresAt: schema.invitations.expiresAt,
            createdAt: schema.invitations.createdAt,
          })
          .from(schema.invitations)
          .where(
            and(
              eq(schema.invitations.organizationId, ctx.actor.organizationId),
              eq(schema.invitations.status, "pending"),
              gt(schema.invitations.expiresAt, new Date()),
            ),
          )
          .orderBy(asc(schema.invitations.createdAt))
      ).map((i) => ({ ...i, link: invitationLink(ctx, i.id) }))
    : [];

  // #375: the limit the server enforces, so the screen says it before anyone tries.
  const limit = await ctx.auth.memberLimit(ctx.actor.organizationId);

  return {
    members: members.map((m) => ({ ...m, roles: parseRoles(m.role) })),
    invitations,
    me,
    owners: members.filter((m) => parseRoles(m.role).includes("owner")).length,
    memberLimit: { limit, reached: atMemberLimit(members.length, limit) },
  };
}

export async function getMember(ctx: DashboardContext, memberId: string) {
  await requireMember(ctx);
  const rows = await ctx.db
    .select({
      id: schema.members.id,
      userId: schema.users.id,
      name: schema.users.name,
      email: schema.users.email,
      role: schema.members.role,
      joinedAt: schema.members.createdAt,
    })
    .from(schema.members)
    .innerJoin(schema.users, eq(schema.users.id, schema.members.userId))
    .where(
      and(
        eq(schema.members.id, memberId),
        eq(schema.members.organizationId, ctx.actor.organizationId),
      ),
    )
    .limit(1);
  const m = rows[0];
  return m ? { ...m, roles: parseRoles(m.role) } : null;
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

function parseRole(raw: unknown): OrgRole {
  const role = String(raw ?? "");
  if (role !== "member" && role !== "admin" && role !== "owner") {
    throw new ValidationError({ role: "Choose a role." });
  }
  return role;
}

export async function inviteMember(
  ctx: DashboardContext,
  input: { email?: unknown; role?: unknown },
) {
  const roles = await requireManage(ctx, "member.manage");
  await requireVerifiedEmail(ctx);
  const email = String(input.email ?? "")
    .trim()
    .toLowerCase();
  if (!EMAIL.test(email)) throw new ValidationError({ email: "Enter an email address." });
  const role = parseRole(input.role);
  if (role === "owner" && !roles.includes("owner")) {
    throw new ValidationError({ role: "Only an owner can invite another owner." });
  }
  const existing = await ctx.db
    .select({ id: schema.members.id })
    .from(schema.members)
    .innerJoin(schema.users, eq(schema.users.id, schema.members.userId))
    .where(
      and(
        eq(schema.members.organizationId, ctx.actor.organizationId),
        sql`lower(${schema.users.email}) = ${email}`,
      ),
    )
    .limit(1);
  if (existing.length > 0) throw new ValidationError({ email: "That person is already a member." });

  // N5: the email may be held back (limits) or fail; the invitation and its link stand.
  let invitation: { id: string } | null;
  let emailed: InvitationEmailOutcome | undefined;
  try {
    [invitation, emailed] = await withEmailState(async () => {
      const created = (await ctx.auth.api.createInvitation({
        headers: ctx.headers,
        body: { email, role, organizationId: ctx.actor.organizationId, resend: true },
      })) as { id: string } | null;
      return [created, currentRequestState()?.invitationEmail] as const;
    });
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not create the invitation."));
  }
  if (!invitation?.id) throw new ActionError("Could not create the invitation.");
  await audit(
    ctx.db,
    ctx.actor,
    "member.invite",
    { type: "invitation", id: invitation.id },
    {
      email,
      role,
      emailed: emailed ?? "sent",
    },
  );
  return {
    id: invitation.id,
    email,
    role,
    link: invitationLink(ctx, invitation.id),
    emailed: (emailed ?? "sent") === "sent",
  };
}

export async function cancelInvitation(ctx: DashboardContext, invitationId: string) {
  await requireManage(ctx, "member.manage");
  const rows = await ctx.db
    .select({ id: schema.invitations.id, email: schema.invitations.email })
    .from(schema.invitations)
    .where(
      and(
        eq(schema.invitations.id, invitationId),
        eq(schema.invitations.organizationId, ctx.actor.organizationId),
        eq(schema.invitations.status, "pending"),
      ),
    )
    .limit(1);
  if (!rows[0]) throw new NotFoundError("That invitation");
  try {
    await ctx.auth.api.cancelInvitation({ headers: ctx.headers, body: { invitationId } });
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not cancel the invitation."));
  }
  await audit(
    ctx.db,
    ctx.actor,
    "invitation.cancel",
    { type: "invitation", id: invitationId },
    {
      email: rows[0].email,
    },
  );
}

export async function changeRole(ctx: DashboardContext, memberId: string, rawRole: unknown) {
  const actorRoles = await requireManage(ctx, "member.manage");
  const role = parseRole(rawRole);
  const target = await findMember(ctx, memberId);
  const actorIsOwner = actorRoles.includes("owner");
  if ((role === "owner" || target.roles.includes("owner")) && !actorIsOwner) {
    throw new ActionError("Only an owner can change who is an owner.");
  }
  if (target.roles.includes("owner") && role !== "owner" && (await ownerCount(ctx)) <= 1) {
    throw new ActionError(
      "The organization needs at least one owner. Make someone else an owner first.",
    );
  }
  try {
    await ctx.auth.api.updateMemberRole({
      headers: ctx.headers,
      body: { memberId, role, organizationId: ctx.actor.organizationId },
    });
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not change the role."));
  }
  await audit(
    ctx.db,
    ctx.actor,
    "member.role_update",
    { type: "member", id: memberId },
    {
      userId: target.userId,
      from: target.role,
      to: role,
    },
  );
}

/**
 * Active (not revoked) API keys of this organization's agents that the member created
 * (security review F6). Agents and their keys belong to the organization, so removing a
 * member leaves them working unless the remover revokes them too.
 */
function activeKeysCreatedBy(ctx: DashboardContext, userId: string) {
  return and(
    eq(schema.agentApiKeys.organizationId, ctx.actor.organizationId),
    eq(schema.agentApiKeys.createdByUserId, userId),
    isNull(schema.agentApiKeys.revokedAt),
  );
}

/** How many active API keys in this organization the member created. Managers only. */
export async function activeKeyCountOf(ctx: DashboardContext, memberId: string) {
  await requireManage(ctx, "member.manage");
  const target = await findMember(ctx, memberId);
  const rows = await ctx.db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.agentApiKeys)
    .where(activeKeysCreatedBy(ctx, target.userId));
  return rows[0]?.n ?? 0;
}

/**
 * Removes a member through Better Auth. With `revokeKeys`, also revokes every active API key
 * of this organization that they created (F6), after the removal succeeded.
 */
export async function removeMember(
  ctx: DashboardContext,
  memberId: string,
  options: { revokeKeys?: boolean } = {},
) {
  const actorRoles = await requireManage(ctx, "member.manage");
  if (options.revokeKeys) await requireManage(ctx, "agent.manage");
  const target = await findMember(ctx, memberId);
  if (target.userId === ctx.actor.userId) throw new ActionError("Use Leave to remove yourself.");
  if (target.roles.includes("owner")) {
    if (!actorRoles.includes("owner")) throw new ActionError("Only an owner can remove an owner.");
    if ((await ownerCount(ctx)) <= 1)
      throw new ActionError("The organization needs at least one owner.");
  }
  try {
    await ctx.auth.api.removeMember({
      headers: ctx.headers,
      body: { memberIdOrEmail: memberId, organizationId: ctx.actor.organizationId },
    });
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not remove the member."));
  }
  await ctx.db.transaction(async (tx) => {
    const revoked = options.revokeKeys
      ? await tx
          .update(schema.agentApiKeys)
          .set({ revokedAt: new Date() })
          .where(activeKeysCreatedBy(ctx, target.userId))
          .returning({
            id: schema.agentApiKeys.id,
            agentId: schema.agentApiKeys.agentIdentityId,
            start: schema.agentApiKeys.start,
          })
      : [];
    for (const key of revoked) {
      await audit(
        tx,
        ctx.actor,
        "api_key.revoke",
        { type: "api_key", id: key.id },
        { agentId: key.agentId, start: key.start, reason: "member.remove" },
      );
    }
    await audit(
      tx,
      ctx.actor,
      "member.remove",
      { type: "member", id: memberId },
      {
        userId: target.userId,
        email: target.email,
        revokedApiKeys: revoked.length,
      },
    );
  });
}

/**
 * Leave the active organization. Any member may leave, except the last owner. API keys
 * they created stay: they belong to the organization's agents, and revoking them here could
 * break the team's integrations. Admins see who created each key on the agent's page.
 */
export async function leaveOrganization(ctx: DashboardContext) {
  const me = await requireMember(ctx);
  if (me.isOwner && (await ownerCount(ctx)) <= 1) {
    throw new ActionError(
      "You are the only owner. Make someone else an owner first, or delete the organization.",
    );
  }
  const orgId = ctx.actor.organizationId;
  try {
    await ctx.auth.api.leaveOrganization({ headers: ctx.headers, body: { organizationId: orgId } });
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not leave the organization."));
  }
  await audit(ctx.db, ctx.actor, "member.leave", { type: "user", id: ctx.actor.userId });
}
