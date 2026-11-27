import { isAcceptableName } from "@shoko/auth/text";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { finishOrganizationDeletion, parseRoles } from "@shoko/access";
import { isPaidRow, recordStorageSnapshot, reportFinalUsage } from "@shoko/billing";
import { billingAvailable } from "@shoko/config";
import { schema } from "@shoko/db";
import { audit } from "./audit";
import { ActionError, ValidationError, type Actor, type DashboardContext } from "./context";
import { authErrorMessage } from "./members";
import { requireManage, requireMember } from "./roles";

function validateOrgName(raw: unknown): string {
  const name = String(raw ?? "").trim();
  if (!name) throw new ValidationError({ name: "Enter a name." });
  if (name.length > 60) throw new ValidationError({ name: "Use 60 characters or fewer." });
  // The rule for every name a person sets (@shoko/auth, text.ts): no control characters,
  // nothing that would not be stored as typed.
  if (!isAcceptableName(name))
    throw new ValidationError({ name: "Use letters, digits and spaces." });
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
 * Request an organization's deletion (security review H1). In one transaction the
 * organization disappears for everyone: its libraries become `deleting` (invisible to
 * agents; `deletion_requested_at` is set, which no sync can undo), its members, invitations, OAuth connections and tokens go, and its agents are
 * disabled with their keys revoked, and its source connections (D25) are removed. The
 * organization row stays until the worker has deleted every library's search namespace and
 * revoked and deleted every connection's tokens; then the worker (or the tick, which
 * retries) removes it with `finishOrganizationDeletion`. An organization without
 * libraries and connections goes at once.
 *
 * A deletion job that cannot be queued is not an error here: the tick re-sends deletions
 * that have not finished.
 */
async function requestOrganizationDeletion(ctx: DashboardContext, organizationId: string) {
  const now = new Date();
  const { marked: libs, removed: connections } = await ctx.db.transaction(async (tx) => {
    await tx
      .insert(schema.organizationStates)
      .values({
        organizationId,
        deletionRequestedAt: now,
        deletionRequestedByUserId: ctx.actor.userId,
      })
      .onConflictDoUpdate({
        target: schema.organizationStates.organizationId,
        set: {
          deletionRequestedAt: sql`coalesce(${schema.organizationStates.deletionRequestedAt}, excluded.deletion_requested_at)`,
          deletionRequestedByUserId: ctx.actor.userId,
        },
      });
    const marked = await tx
      .update(schema.libraries)
      .set({
        status: "deleting",
        deletionRequestedAt: sql`coalesce(${schema.libraries.deletionRequestedAt}, ${now.toISOString()}::timestamptz)`,
      })
      .where(eq(schema.libraries.organizationId, organizationId))
      .returning({ id: schema.libraries.id });
    await tx
      .delete(schema.invitations)
      .where(eq(schema.invitations.organizationId, organizationId));
    await tx
      .update(schema.agentApiKeys)
      .set({ revokedAt: now })
      .where(
        and(
          eq(schema.agentApiKeys.organizationId, organizationId),
          isNull(schema.agentApiKeys.revokedAt),
        ),
      );
    await tx
      .update(schema.agentIdentities)
      .set({ status: "disabled" })
      .where(eq(schema.agentIdentities.organizationId, organizationId));
    // OAuth connections are bound to the organization through Better Auth's referenceId.
    await tx
      .delete(schema.oauthAccessTokens)
      .where(eq(schema.oauthAccessTokens.referenceId, organizationId));
    await tx
      .delete(schema.oauthRefreshTokens)
      .where(eq(schema.oauthRefreshTokens.referenceId, organizationId));
    await tx
      .delete(schema.oauthConsents)
      .where(eq(schema.oauthConsents.referenceId, organizationId));
    // D25: source connections are removed with the organization. Nothing reads through
    // them from here on; the worker revokes their tokens at the provider and deletes them,
    // and only then does the organization row go (`finishOrganizationDeletion`).
    const removed = await tx
      .update(schema.connections)
      .set({ status: "removed", removedAt: now, revokeAttempts: 0 })
      .where(
        and(
          eq(schema.connections.organizationId, organizationId),
          ne(schema.connections.status, "removed"),
        ),
      )
      .returning({ id: schema.connections.id });
    await tx
      .delete(schema.connectionFlows)
      .where(eq(schema.connectionFlows.organizationId, organizationId));
    await tx.delete(schema.members).where(eq(schema.members.organizationId, organizationId));
    return { marked, removed };
  });
  await moveSessionsOff(ctx, organizationId);
  for (const connection of connections) {
    try {
      await ctx.jobs.enqueueConnectionRevocation({ organizationId, connectionId: connection.id });
    } catch {
      // The tick re-sends revocations of removed connections that still hold tokens.
    }
  }
  if (libs.length === 0) {
    await finishOrganizationDeletion(ctx.db, organizationId);
    return 0;
  }
  for (const lib of libs) {
    try {
      await ctx.jobs.enqueueLibraryDeletion({ organizationId, libraryId: lib.id });
    } catch {
      // The tick re-sends deletions that did not finish (apps/worker/src/tick.ts).
    }
  }
  return libs.length;
}

/** Stripe statuses of a subscription that is over: nothing left to cancel. */
const ENDED_STRIPE_STATUSES = new Set(["canceled", "incomplete_expired"]);

/**
 * Security review N8: cancel the organization's Stripe subscription before anything is
 * marked deleted, or the $5 minimum would keep being invoiced. Usage not yet reported, the
 * final partial day included, is reported first (I-7), then the subscription is cancelled
 * now with `invoice_now` (a final invoice for that usage) and no proration credit (the
 * minimum is per period started and was paid in advance). If any of it fails, the
 * deletion is refused with a clear message and nothing changes.
 */
async function cancelPaidPlanForDeletion(
  ctx: DashboardContext,
  org: { id: string; name: string },
  now: Date,
) {
  const [row] = await ctx.db
    .select()
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.organizationId, org.id));
  if (!row?.stripeSubscriptionId) return;
  if (row.stripeStatus && ENDED_STRIPE_STATUSES.has(row.stripeStatus)) return;
  const failed = `Stripe could not cancel the paid plan of ${org.name}, so nothing was deleted. Try again in a few minutes.`;
  if (!billingAvailable(ctx.config) || !ctx.billing) throw new ActionError(failed);
  try {
    if (isPaidRow(row)) {
      await recordStorageSnapshot(ctx.db, org.id, { at: now });
      await reportFinalUsage(ctx.db, ctx.billing.meterSink(), {
        organizationId: org.id,
        endsAt: now,
      });
    }
    await ctx.billing.cancelSubscriptionNow(row.stripeSubscriptionId);
  } catch {
    throw new ActionError(failed);
  }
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
  await cancelPaidPlanForDeletion(ctx, { id: orgId, name: org.name }, new Date());
  const [{ libraries } = { libraries: 0 }] = await ctx.db
    .select({ libraries: sql<number>`count(*)::int` })
    .from(schema.libraries)
    .where(eq(schema.libraries.organizationId, orgId));
  // audit_log cascades from organizations, so this row disappears with the organization.
  // Kept for symmetry; a durable record needs a table outside the cascade (reported).
  await audit(
    ctx.db,
    ctx.actor,
    "organization.delete",
    { type: "organization", id: orgId },
    { name: org.name, libraries },
  );
  await requestOrganizationDeletion(ctx, orgId);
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
  // N8: every paid plan is cancelled before anything is deleted; one failure stops it all.
  const now = new Date();
  for (const org of plan.deletes) {
    await cancelPaidPlanForDeletion(
      { ...ctx, actor: { ...ctx.actor, organizationId: org.id } },
      org,
      now,
    );
  }
  for (const org of plan.deletes) {
    await requestOrganizationDeletion(
      { ...ctx, actor: { ...ctx.actor, organizationId: org.id } },
      org.id,
    );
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

/** Libraries per organization that are not yet deleted, for consequences text. */
export async function organizationSummary(ctx: DashboardContext) {
  await requireMember(ctx);
  const [counts] = await ctx.db
    .select({
      libraries: sql<number>`(select count(*)::int from ${schema.libraries} l where l.organization_id = ${ctx.actor.organizationId} and l.deletion_requested_at is null)`,
      members: sql<number>`(select count(*)::int from ${schema.members} m where m.organization_id = ${ctx.actor.organizationId})`,
      agents: sql<number>`(select count(*)::int from ${schema.agentIdentities} a where a.organization_id = ${ctx.actor.organizationId})`,
    })
    .from(schema.organizations)
    .where(
      and(eq(schema.organizations.id, ctx.actor.organizationId), ne(schema.organizations.id, "")),
    );
  return counts ?? { libraries: 0, members: 0, agents: 0 };
}
