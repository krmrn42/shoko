import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  ForbiddenError,
  LibraryNotAccessibleError,
  assertCanManage,
  assertCanRead,
  ensureEveryoneGroup,
  joinEveryoneGroup,
  readableLibraries,
  readableLibraryIds,
  rolesCan,
  type Principal,
} from "../src/index";

const t = await setupTestDatabase();
const f = fixtures(t.db);

afterAll(() => t.close());

/**
 * World: org A with libraries a1, a2, a3 (a3 being deleted) and org B with b1.
 * Group "readers" in A is granted a1 only.
 */
async function world() {
  const orgA = await f.organization("A");
  const orgB = await f.organization("B");
  const [owner, admin, member, outsider, ungrouped] = await Promise.all([
    f.user("owner"),
    f.user("admin"),
    f.user("member"),
    f.user("outsider"),
    f.user("ungrouped"),
  ]);
  await f.member(orgA.id, owner.id, "owner");
  await f.member(orgA.id, admin.id, "admin");
  await f.member(orgA.id, member.id, "member");
  await f.member(orgA.id, ungrouped.id, "member");
  await f.member(orgB.id, outsider.id, "owner");

  const a1 = await f.library(orgA.id, "a1");
  const a2 = await f.library(orgA.id, "a2");
  const a3 = await f.library(orgA.id, "a3", "deleting");
  const b1 = await f.library(orgB.id, "b1");

  const agent = await f.agent(orgA.id, "ci-bot");
  const idleAgent = await f.agent(orgA.id, "idle-bot");
  const readers = await f.group(orgA.id, "readers");
  await f.addToGroup(orgA.id, readers.id, "user", member.id);
  await f.addToGroup(orgA.id, readers.id, "agent", agent.id);
  await f.grant(orgA.id, readers.id, a1.id);
  await f.grant(orgA.id, readers.id, a3.id);

  const p = {
    owner: { type: "user", id: owner.id, organizationId: orgA.id },
    admin: { type: "user", id: admin.id, organizationId: orgA.id },
    member: { type: "user", id: member.id, organizationId: orgA.id },
    ungrouped: { type: "user", id: ungrouped.id, organizationId: orgA.id },
    agent: { type: "agent", id: agent.id, organizationId: orgA.id },
    idleAgent: { type: "agent", id: idleAgent.id, organizationId: orgA.id },
    outsiderInB: { type: "user", id: outsider.id, organizationId: orgB.id },
    outsiderClaimingA: { type: "user", id: outsider.id, organizationId: orgA.id },
    agentClaimingB: { type: "agent", id: agent.id, organizationId: orgB.id },
  } satisfies Record<string, Principal>;

  return { orgA, orgB, a1, a2, a3, b1, agent, readers, member, p };
}

describe("readableLibraryIds", () => {
  beforeEach(() => t.truncateAll());

  it("owner and admin read every library in their organization, but not ones being deleted", async () => {
    const w = await world();
    const expected = [w.a1.id, w.a2.id].sort();
    expect(await readableLibraryIds(t.db, w.p.owner)).toEqual(expected);
    expect(await readableLibraryIds(t.db, w.p.admin)).toEqual(expected);
  });

  it("member reads only libraries granted to their groups", async () => {
    const w = await world();
    expect(await readableLibraryIds(t.db, w.p.member)).toEqual([w.a1.id]);
  });

  it("member in no group reads nothing", async () => {
    const w = await world();
    expect(await readableLibraryIds(t.db, w.p.ungrouped)).toEqual([]);
  });

  it("agent identity reads only libraries granted to its groups", async () => {
    const w = await world();
    expect(await readableLibraryIds(t.db, w.p.agent)).toEqual([w.a1.id]);
    expect(await readableLibraryIds(t.db, w.p.idleAgent)).toEqual([]);
  });

  it("a principal from another organization sees nothing", async () => {
    const w = await world();
    expect(await readableLibraryIds(t.db, w.p.outsiderClaimingA)).toEqual([]);
    expect(await readableLibraryIds(t.db, w.p.agentClaimingB)).toEqual([]);
    expect(await readableLibraryIds(t.db, w.p.outsiderInB)).toEqual([w.b1.id]);
  });

  it("nobody reads a library withheld for non-payment (N7) until it is released", async () => {
    const w = await world();
    const withhold = (at: Date | null) =>
      t.db
        .update(schema.libraries)
        .set({ withheldForNonpaymentAt: at })
        .where(eq(schema.libraries.id, w.a1.id));
    await withhold(new Date());
    expect(await readableLibraryIds(t.db, w.p.owner)).toEqual([w.a2.id]);
    expect(await readableLibraryIds(t.db, w.p.member)).toEqual([]);
    expect(await readableLibraryIds(t.db, w.p.agent)).toEqual([]);
    await expect(assertCanRead(t.db, w.p.agent, w.a1.id)).rejects.toBeInstanceOf(
      LibraryNotAccessibleError,
    );
    expect((await readableLibraries(t.db, w.p.owner)).map((l) => l.id)).toEqual([w.a2.id]);
    await withhold(null);
    expect(await readableLibraryIds(t.db, w.p.agent)).toEqual([w.a1.id]);
  });

  it("deleting a grant removes access immediately", async () => {
    const w = await world();
    await t.db
      .delete(schema.libraryGrants)
      .where(
        and(
          eq(schema.libraryGrants.groupId, w.readers.id),
          eq(schema.libraryGrants.libraryId, w.a1.id),
        ),
      );
    expect(await readableLibraryIds(t.db, w.p.member)).toEqual([]);
    expect(await readableLibraryIds(t.db, w.p.agent)).toEqual([]);
  });

  it("disabling an agent removes its access", async () => {
    const w = await world();
    await t.db
      .update(schema.agentIdentities)
      .set({ status: "disabled" })
      .where(eq(schema.agentIdentities.id, w.agent.id));
    expect(await readableLibraryIds(t.db, w.p.agent)).toEqual([]);
  });

  it("deleting an agent cascades its group membership", async () => {
    const w = await world();
    await t.db.delete(schema.agentIdentities).where(eq(schema.agentIdentities.id, w.agent.id));
    const rows = await t.db
      .select()
      .from(schema.groupMembers)
      .where(eq(schema.groupMembers.principalId, w.agent.id));
    expect(rows).toEqual([]);
  });

  it("removing the membership row removes a member's access even if group rows remain", async () => {
    const w = await world();
    await t.db.delete(schema.members).where(eq(schema.members.userId, w.member.id));
    expect(await readableLibraryIds(t.db, w.p.member)).toEqual([]);
  });

  it("the database refuses a grant that crosses organizations", async () => {
    const w = await world();
    await expect(f.grant(w.orgA.id, w.readers.id, w.b1.id)).rejects.toThrow();
    await expect(f.grant(w.orgB.id, w.readers.id, w.b1.id)).rejects.toThrow();
  });
});

describe("assertCanRead", () => {
  beforeEach(() => t.truncateAll());

  it("passes for a readable library and throws the same error for forbidden and missing ones", async () => {
    const w = await world();
    await expect(assertCanRead(t.db, w.p.member, w.a1.id)).resolves.toBeUndefined();
    await expect(assertCanRead(t.db, w.p.member, w.a2.id)).rejects.toBeInstanceOf(
      LibraryNotAccessibleError,
    );
    await expect(assertCanRead(t.db, w.p.member, w.b1.id)).rejects.toBeInstanceOf(
      LibraryNotAccessibleError,
    );
    await expect(assertCanRead(t.db, w.p.member, crypto.randomUUID())).rejects.toThrow(
      "Library not found or not accessible",
    );
  });
});

describe("readableLibraries", () => {
  beforeEach(() => t.truncateAll());

  it("returns rows for readable libraries only", async () => {
    const w = await world();
    const rows = await readableLibraries(t.db, w.p.agent);
    expect(rows.map((r) => r.name)).toEqual(["a1"]);
  });
});

describe("management roles", () => {
  beforeEach(() => t.truncateAll());

  it("rolesCan: owner everything, admin all but billing and deletion, member nothing", () => {
    expect(rolesCan(["owner"], "billing.manage")).toBe(true);
    expect(rolesCan(["admin"], "library.manage")).toBe(true);
    expect(rolesCan(["admin"], "billing.manage")).toBe(false);
    expect(rolesCan(["admin"], "organization.delete")).toBe(false);
    expect(rolesCan(["member"], "library.manage")).toBe(false);
    expect(rolesCan([], "group.manage")).toBe(false);
  });

  it("assertCanManage checks membership in that organization", async () => {
    const w = await world();
    await expect(assertCanManage(t.db, w.p.admin.id, w.orgA.id, "group.manage")).resolves.toEqual([
      "admin",
    ]);
    await expect(
      assertCanManage(t.db, w.p.member.id, w.orgA.id, "group.manage"),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assertCanManage(t.db, w.p.outsiderInB.id, w.orgA.id, "group.manage"),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("Everyone group", () => {
  beforeEach(() => t.truncateAll());

  it("is created once with every member, and joins only members of the organization", async () => {
    const org = await f.organization("E");
    const [a, b, c, outsider] = await Promise.all([
      f.user("a"),
      f.user("b"),
      f.user("c"),
      f.user("outsider"),
    ]);
    await f.member(org.id, a.id, "owner");
    await f.member(org.id, b.id, "member");
    await f.member(org.id, c.id, "member");
    const person = (u: { id: string }) => ({ organizationId: org.id, userId: u.id });

    // No group yet (an owner deleted it): joining is a no-op rather than creating one.
    expect(await joinEveryoneGroup(t.db, person(c))).toBe(false);

    const id = await ensureEveryoneGroup(t.db, org.id, a.id);
    expect(await ensureEveryoneGroup(t.db, org.id, a.id)).toBe(id);
    const members = async () =>
      (
        await t.db
          .select({ id: schema.groupMembers.principalId })
          .from(schema.groupMembers)
          .where(eq(schema.groupMembers.groupId, id))
      )
        .map((r) => r.id)
        .sort();
    expect(await members()).toEqual([a.id, b.id, c.id].sort());
    expect(await joinEveryoneGroup(t.db, person(c))).toBe(false); // already in
    expect(await joinEveryoneGroup(t.db, person(outsider))).toBe(false);
    expect(await members()).not.toContain(outsider.id);
  });

  it("does not re-add a person whose latest Everyone change by an admin was a removal", async () => {
    const org = await f.organization("E");
    const [admin, x] = await Promise.all([f.user("admin"), f.user("x")]);
    await f.member(org.id, admin.id, "owner");
    await f.member(org.id, x.id, "member");
    const id = await ensureEveryoneGroup(t.db, org.id, admin.id);
    const log = (action: string) =>
      t.db.insert(schema.auditLog).values({
        organizationId: org.id,
        actorType: "user",
        actorId: admin.id,
        action,
        targetType: "group",
        targetId: id,
        metadata: { principalType: "user", principalId: x.id },
      });
    const drop = () =>
      t.db.delete(schema.groupMembers).where(eq(schema.groupMembers.principalId, x.id));
    const join = () => joinEveryoneGroup(t.db, { organizationId: org.id, userId: x.id });

    await drop();
    await log("group_member.remove");
    expect(await join()).toBe(false);

    // Added back by hand, then gone again (left the organization): rejoining works.
    await new Promise((r) => setTimeout(r, 5));
    await log("group_member.add");
    await drop();
    expect(await join()).toBe(true);
  });
});
