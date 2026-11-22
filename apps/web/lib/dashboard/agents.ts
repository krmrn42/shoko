import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { createAgentApiKey } from "@shoko/auth/api-keys";
import { schema } from "@shoko/db";
import { audit } from "./audit";
import { ActionError, NotFoundError, ValidationError, type DashboardContext } from "./context";
import { assertGroupsInOrg, ensureEveryoneGroup } from "./groups";
import { requireManage, requireMember, requireVerifiedEmail } from "./roles";

/**
 * Agent identities (D17): a named principal for headless agents, holding `shk_` API keys.
 * Key hashes are never selected for the browser; the plaintext key leaves the server once,
 * in the return value of `createApiKey`.
 */

const A = schema.agentIdentities;
const K = schema.agentApiKeys;

function inOrg(ctx: DashboardContext, agentId: string) {
  return and(eq(A.id, agentId), eq(A.organizationId, ctx.actor.organizationId));
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

export const keyColumns = {
  id: K.id,
  name: K.name,
  start: K.start,
  last4: K.last4,
  createdAt: K.createdAt,
  expiresAt: K.expiresAt,
  revokedAt: K.revokedAt,
  lastUsedAt: K.lastUsedAt,
};

export async function listAgents(ctx: DashboardContext) {
  await requireMember(ctx);
  return ctx.db
    .select({
      id: A.id,
      name: A.name,
      description: A.description,
      status: A.status,
      lastUsedAt: A.lastUsedAt,
      createdAt: A.createdAt,
      activeKeys: sql<number>`(select count(*)::int from ${K} k where k.agent_identity_id = "agent_identities"."id" and k.revoked_at is null)`,
    })
    .from(A)
    .where(eq(A.organizationId, ctx.actor.organizationId))
    .orderBy(sql`lower(${A.name})`);
}

export async function getAgent(ctx: DashboardContext, agentId: string) {
  await requireMember(ctx);
  const rows = await ctx.db
    .select({
      id: A.id,
      name: A.name,
      description: A.description,
      status: A.status,
      lastUsedAt: A.lastUsedAt,
      createdAt: A.createdAt,
    })
    .from(A)
    .where(inOrg(ctx, agentId))
    .limit(1);
  const agent = rows[0];
  if (!agent) return null;
  // Who created each key, and whether they are still a member, so an admin can find and
  // revoke keys of someone who left (security review F6).
  const keyRows = await ctx.db
    .select({
      ...keyColumns,
      createdByName: schema.users.name,
      creatorIsMember: sql<boolean>`exists (select 1 from ${schema.members} m where m.user_id = ${K.createdByUserId} and m.organization_id = ${K.organizationId})`,
    })
    .from(K)
    .leftJoin(schema.users, eq(schema.users.id, K.createdByUserId))
    .where(and(eq(K.agentIdentityId, agentId), eq(K.organizationId, ctx.actor.organizationId)))
    .orderBy(sql`${K.revokedAt} is not null`, desc(K.createdAt));
  const keys = keyRows.map(({ createdByName, creatorIsMember, ...key }) => ({
    ...key,
    createdBy: createdByName === null ? null : { name: createdByName, isMember: creatorIsMember },
  }));
  return { agent, keys };
}

function validateAgentInput(input: { name?: unknown; description?: unknown }) {
  const name = String(input.name ?? "").trim();
  if (!name) throw new ValidationError({ name: "Enter a name." });
  if (name.length > 60) throw new ValidationError({ name: "Use 60 characters or fewer." });
  const description = String(input.description ?? "").trim();
  if (description.length > 200)
    throw new ValidationError({ description: "Use 200 characters or fewer." });
  return { name, description: description || null };
}

export async function createAgent(
  ctx: DashboardContext,
  input: { name?: unknown; description?: unknown; groupIds?: string[]; everyone?: boolean },
) {
  await requireManage(ctx, "agent.manage");
  await requireVerifiedEmail(ctx);
  const { name, description } = validateAgentInput(input);
  const groupIds = await assertGroupsInOrg(ctx, input.groupIds ?? []);
  try {
    return await ctx.db.transaction(async (tx) => {
      const [agent] = await tx
        .insert(A)
        .values({
          organizationId: ctx.actor.organizationId,
          name,
          description,
          createdByUserId: ctx.actor.userId,
        })
        .returning({ id: A.id });
      const groups = [...groupIds];
      if (input.everyone) {
        groups.push(await ensureEveryoneGroup(tx, ctx.actor.organizationId, ctx.actor.userId));
      }
      const unique = [...new Set(groups)];
      if (unique.length > 0) {
        await tx.insert(schema.groupMembers).values(
          unique.map((groupId) => ({
            organizationId: ctx.actor.organizationId,
            groupId,
            principalType: "agent" as const,
            principalId: agent!.id,
            addedByUserId: ctx.actor.userId,
          })),
        );
      }
      await audit(
        tx,
        ctx.actor,
        "agent.create",
        { type: "agent", id: agent!.id },
        {
          name,
          groupIds: unique,
        },
      );
      return { id: agent!.id };
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ValidationError({ name: "An agent with that name exists." });
    throw error;
  }
}

export async function updateAgent(
  ctx: DashboardContext,
  agentId: string,
  input: { name?: unknown; description?: unknown },
) {
  await requireManage(ctx, "agent.manage");
  const { name, description } = validateAgentInput(input);
  try {
    await ctx.db.transaction(async (tx) => {
      const updated = await tx
        .update(A)
        .set({ name, description })
        .where(inOrg(ctx, agentId))
        .returning({ id: A.id });
      if (updated.length === 0) throw new NotFoundError("That agent");
      await audit(tx, ctx.actor, "agent.update", { type: "agent", id: agentId }, { name });
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ValidationError({ name: "An agent with that name exists." });
    throw error;
  }
}

/** Disabling an agent stops every one of its keys at once (the verifier checks status). */
export async function setAgentStatus(
  ctx: DashboardContext,
  agentId: string,
  status: "active" | "disabled",
) {
  await requireManage(ctx, "agent.manage");
  if (status !== "active" && status !== "disabled") throw new ActionError("Unknown status.");
  await ctx.db.transaction(async (tx) => {
    const updated = await tx
      .update(A)
      .set({ status })
      .where(inOrg(ctx, agentId))
      .returning({ id: A.id });
    if (updated.length === 0) throw new NotFoundError("That agent");
    await audit(tx, ctx.actor, status === "active" ? "agent.enable" : "agent.disable", {
      type: "agent",
      id: agentId,
    });
  });
}

export async function deleteAgent(ctx: DashboardContext, agentId: string) {
  await requireManage(ctx, "agent.manage");
  await ctx.db.transaction(async (tx) => {
    const deleted = await tx.delete(A).where(inOrg(ctx, agentId)).returning({ name: A.name });
    if (deleted.length === 0) throw new NotFoundError("That agent");
    await audit(
      tx,
      ctx.actor,
      "agent.delete",
      { type: "agent", id: agentId },
      {
        name: deleted[0]!.name,
      },
    );
  });
}

/** Creates a key and returns the plaintext once. Only its hash is stored. */
export async function createApiKey(ctx: DashboardContext, agentId: string, rawName?: unknown) {
  await requireManage(ctx, "agent.manage");
  await requireVerifiedEmail(ctx);
  const rows = await ctx.db
    .select({ id: A.id, status: A.status })
    .from(A)
    .where(inOrg(ctx, agentId))
    .limit(1);
  if (!rows[0]) throw new NotFoundError("That agent");
  const name =
    String(rawName ?? "")
      .trim()
      .slice(0, 60) || null;
  const { key, record } = await createAgentApiKey(ctx.db, ctx.config.auth.apiKeyPepper, {
    organizationId: ctx.actor.organizationId,
    agentIdentityId: agentId,
    name: name ?? undefined,
    createdByUserId: ctx.actor.userId,
  });
  await audit(
    ctx.db,
    ctx.actor,
    "api_key.create",
    { type: "api_key", id: record.id },
    {
      agentId,
      start: record.start,
    },
  );
  return { key, id: record.id, start: record.start, last4: record.last4 };
}

export async function revokeApiKey(ctx: DashboardContext, keyId: string) {
  await requireManage(ctx, "agent.manage");
  await ctx.db.transaction(async (tx) => {
    const updated = await tx
      .update(K)
      .set({ revokedAt: new Date() })
      .where(
        and(eq(K.id, keyId), eq(K.organizationId, ctx.actor.organizationId), isNull(K.revokedAt)),
      )
      .returning({ agentId: K.agentIdentityId, start: K.start });
    if (updated.length === 0) throw new NotFoundError("That key");
    await audit(
      tx,
      ctx.actor,
      "api_key.revoke",
      { type: "api_key", id: keyId },
      {
        agentId: updated[0]!.agentId,
        start: updated[0]!.start,
      },
    );
  });
}
