/**
 * Security review F6: removing a member can revoke the API keys they created for this
 * organization's agents. Only their active keys in this organization, only when asked,
 * only by someone who may manage members.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { ForbiddenError } from "@shoko/access";
import { schema } from "@shoko/db";
import { NotFoundError } from "../lib/dashboard/context";
import { createAgent, createApiKey, getAgent, revokeApiKey } from "../lib/dashboard/agents";
import {
  activeKeyCountOf,
  leaveOrganization,
  listMembers,
  removeMember,
} from "../lib/dashboard/members";
import { setupDashboardTest } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
beforeAll(async () => {
  h = await setupDashboardTest();
});
afterAll(() => h.t.close());

/** An owner, an admin who creates keys, a plain member; the admin also owns another org. */
async function team() {
  const owner = await h.signUp("Owner");
  const admin = await h.signUp("Admin");
  const member = await h.signUp("Member");
  const orgId = owner.organizationId;
  await h.join(admin, orgId, "admin");
  await h.join(member, orgId, "member");
  const asOwner = h.ctxFor(owner);
  const asAdmin = h.ctxFor(admin, orgId);
  const asMember = h.ctxFor(member, orgId);
  const { members } = await listMembers(asOwner);
  const memberId = (userId: string) => members.find((m) => m.userId === userId)!.id;
  return { owner, admin, member, orgId, asOwner, asAdmin, asMember, memberId };
}

async function revokedAt(keyId: string) {
  const rows = await h.db
    .select({ revokedAt: schema.agentApiKeys.revokedAt })
    .from(schema.agentApiKeys)
    .where(eq(schema.agentApiKeys.id, keyId));
  return rows[0]!.revokedAt;
}

async function auditRows(orgId: string, action: string) {
  return h.db
    .select({ targetId: schema.auditLog.targetId, metadata: schema.auditLog.metadata })
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.organizationId, orgId), eq(schema.auditLog.action, action)));
}

describe("removing a member and the API keys they created (F6)", () => {
  it("counts and revokes exactly their active keys in this organization", async () => {
    const t = await team();
    const agent = await createAgent(t.asOwner, { name: "deploy-bot" });
    const other = await createAgent(t.asOwner, { name: "support-bot" });
    const mine1 = await createApiKey(t.asAdmin, agent.id, "ci");
    const mine2 = await createApiKey(t.asAdmin, other.id);
    const alreadyRevoked = await createApiKey(t.asAdmin, agent.id);
    await revokeApiKey(t.asOwner, alreadyRevoked.id);
    const ownersKey = await createApiKey(t.asOwner, agent.id);
    // The same person's key in their own organization.
    const elsewhereAgent = await createAgent(h.ctxFor(t.admin), { name: "home-bot" });
    const elsewhere = await createApiKey(h.ctxFor(t.admin), elsewhereAgent.id);
    const revokedBefore = await revokedAt(alreadyRevoked.id);

    const adminMemberId = t.memberId(t.admin.userId);
    expect(await activeKeyCountOf(t.asOwner, adminMemberId)).toBe(2);
    expect(await activeKeyCountOf(t.asOwner, t.memberId(t.owner.userId))).toBe(1);
    expect(await activeKeyCountOf(t.asOwner, t.memberId(t.member.userId))).toBe(0);

    await removeMember(t.asOwner, adminMemberId, { revokeKeys: true });

    expect(await revokedAt(mine1.id)).not.toBeNull();
    expect(await revokedAt(mine2.id)).not.toBeNull();
    expect(await revokedAt(alreadyRevoked.id)).toEqual(revokedBefore);
    expect(await revokedAt(ownersKey.id)).toBeNull();
    expect(await revokedAt(elsewhere.id)).toBeNull();
    expect((await listMembers(t.asOwner)).members.map((m) => m.userId)).not.toContain(
      t.admin.userId,
    );

    const [removal] = await auditRows(t.orgId, "member.remove");
    expect(removal).toMatchObject({
      targetId: adminMemberId,
      metadata: { userId: t.admin.userId, revokedApiKeys: 2 },
    });
    const revocations = await auditRows(t.orgId, "api_key.revoke");
    expect(
      revocations
        .filter((r) => (r.metadata as { reason?: string }).reason === "member.remove")
        .map((r) => r.targetId)
        .sort(),
    ).toEqual([mine1.id, mine2.id].sort());
  });

  it("leaves the keys alone without the option, and shows who created them", async () => {
    const t = await team();
    const agent = await createAgent(t.asOwner, { name: "deploy-bot" });
    const key = await createApiKey(t.asAdmin, agent.id);
    const adminMemberId = t.memberId(t.admin.userId);
    expect(await activeKeyCountOf(t.asAdmin, adminMemberId)).toBe(1);

    await removeMember(t.asOwner, adminMemberId);

    expect(await revokedAt(key.id)).toBeNull();
    const [removal] = await auditRows(t.orgId, "member.remove");
    expect(removal!.metadata).toMatchObject({ revokedApiKeys: 0 });
    const detail = await getAgent(t.asOwner, agent.id);
    expect(detail!.keys).toMatchObject([
      { id: key.id, createdBy: { name: "Admin", isMember: false } },
    ]);
  });

  it("keeps the keys of someone who leaves on their own", async () => {
    const t = await team();
    const agent = await createAgent(t.asOwner, { name: "deploy-bot" });
    const key = await createApiKey(t.asAdmin, agent.id);
    expect((await getAgent(t.asOwner, agent.id))!.keys).toMatchObject([
      { createdBy: { name: "Admin", isMember: true } },
    ]);
    await leaveOrganization(t.asAdmin);
    expect(await revokedAt(key.id)).toBeNull();
  });

  it("refuses a member, and an outsider cannot reach the count or the keys", async () => {
    const t = await team();
    const agent = await createAgent(t.asOwner, { name: "deploy-bot" });
    const key = await createApiKey(t.asAdmin, agent.id);
    const adminMemberId = t.memberId(t.admin.userId);

    await expect(activeKeyCountOf(t.asMember, adminMemberId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      removeMember(t.asMember, adminMemberId, { revokeKeys: true }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const outsider = await h.signUp("Outsider");
    await expect(activeKeyCountOf(h.ctxFor(outsider), adminMemberId)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      removeMember(h.ctxFor(outsider), adminMemberId, { revokeKeys: true }),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(await revokedAt(key.id)).toBeNull();
    expect((await listMembers(t.asOwner)).members.map((m) => m.userId)).toContain(t.admin.userId);
  });
});
