/**
 * Issue #375 (D33): a free organization has at most FREE_MEMBER_LIMIT members, the owner
 * included; a paid one has no limit. The rule, with enforcement on (it ships off, and is
 * switched on with the Team plan, #379):
 *
 * - someone joins only while the organization has fewer members than its limit, on every
 *   path that adds a member: an invitation (created or sent again, from Members and from
 *   Better Auth's endpoint), accepting one sent earlier (the page and the endpoint), and
 *   `addMember`;
 * - nobody already in is ever removed, even when the organization has more than the limit;
 * - concurrent joins never take it past the limit;
 * - the refusal names the limit and the way out, in the same words on every path: the
 *   upgrade for an owner, "an owner can upgrade" for anyone else.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { MEMBER_LIMIT_REACHED, memberLimitMessage } from "@shoko/auth";
import { FREE_MEMBER_LIMIT } from "@shoko/billing/units";
import { schema } from "@shoko/db";
import { fixtures } from "@shoko/db/testing";
import { reasonFor, type ClientError } from "@shoko/auth/client";
import { stillOpen } from "../app/(auth)/accept-invitation/[id]/invitation-actions";
import { invitationState } from "../lib/invitation-state";
import { inviteMember, listMembers, removeMember } from "../lib/dashboard/members";
import { setupDashboardTest, WEB } from "./helpers";

type Harness = Awaited<ReturnType<typeof setupDashboardTest>>;
type Person = Awaited<ReturnType<Harness["signUp"]>>;

let h: Harness;
beforeAll(async () => {
  h = await setupDashboardTest({}, { enforceMemberLimit: true });
});

const OWNER_WORDS = memberLimitMessage(FREE_MEMBER_LIMIT, "owner");
const OTHER_WORDS = memberLimitMessage(FREE_MEMBER_LIMIT, "other");

/** POST to Better Auth's endpoint as `person`'s browser; the answer and its JSON. */
async function post(person: Person, path: string, body: unknown) {
  const res = await h.auth.handler(
    new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB,
        cookie: person.headers.get("cookie")!,
      },
      body: JSON.stringify(body),
    }),
  );
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, ok: res.ok, json };
}

async function memberIds(organizationId: string) {
  const rows = await h.db
    .select({ userId: schema.members.userId })
    .from(schema.members)
    .where(eq(schema.members.organizationId, organizationId));
  return rows.map((r) => r.userId).sort();
}

async function invitationStatus(id: string) {
  const [row] = await h.db
    .select({ status: schema.invitations.status })
    .from(schema.invitations)
    .where(eq(schema.invitations.id, id));
  return row?.status;
}

async function activeOrganization(person: Person) {
  const session = await h.auth.api.getSession({ headers: person.headers });
  return session?.session.activeOrganizationId ?? null;
}

/** A free organization whose owner invited and admitted `others` (through Better Auth). */
async function organizationWith(others: Array<{ name: string; role: "admin" | "member" }>) {
  const owner = await h.signUp("Owner");
  const people: Person[] = [];
  for (const o of others) {
    const p = await h.signUp(o.name);
    await h.join(p, owner.organizationId, o.role);
    people.push(p);
  }
  return { owner, people, orgId: owner.organizationId };
}

/** The words the invitation page shows for a refused Accept that left it open. */
const pageWords = (json: Record<string, unknown> | null, status: number) =>
  stillOpen("accept", { ...(json as object), status } as ClientError);

describe("a free organization with fewer members than the limit", () => {
  it("takes one more: invited from Members, accepted at the endpoint", async () => {
    const { owner, orgId } = await organizationWith([]);
    const newcomer = await h.signUp("Newcomer");
    const invite = await inviteMember(h.ctxFor(owner), { email: newcomer.email, role: "member" });
    const accepted = await post(newcomer, "/organization/accept-invitation", {
      invitationId: invite.id,
    });
    expect(accepted.ok).toBe(true);
    expect(await memberIds(orgId)).toEqual([owner.userId, newcomer.userId].sort());
    expect((await listMembers(h.ctxFor(owner))).memberLimit).toEqual({
      limit: FREE_MEMBER_LIMIT,
      reached: true,
    });
  });

  it("invites at Better Auth's endpoint", async () => {
    const { owner } = await organizationWith([]);
    const res = await post(owner, "/organization/invite-member", {
      email: "someone@example.test",
      role: "member",
    });
    expect(res.ok).toBe(true);
    expect((await listMembers(h.ctxFor(owner))).memberLimit).toEqual({
      limit: FREE_MEMBER_LIMIT,
      reached: false,
    });
  });
});

describe("a free organization at the limit refuses one more", () => {
  it("a new invitation from Members: the owner is offered the upgrade, an admin told an owner can", async () => {
    const { owner, people, orgId } = await organizationWith([{ name: "Admin", role: "admin" }]);
    const [admin] = people;
    await expect(
      inviteMember(h.ctxFor(owner), { email: "third@example.test", role: "member" }),
    ).rejects.toThrow(OWNER_WORDS);
    await expect(
      inviteMember(h.ctxFor(admin!, orgId), { email: "third@example.test", role: "member" }),
    ).rejects.toThrow(OTHER_WORDS);
    const pending = await h.db
      .select()
      .from(schema.invitations)
      .where(eq(schema.invitations.organizationId, orgId));
    expect(pending).toEqual([]);
  });

  it("a new invitation at the endpoint, in the same words", async () => {
    const { owner, people } = await organizationWith([{ name: "Admin", role: "admin" }]);
    const asOwner = await post(owner, "/organization/invite-member", {
      email: "third@example.test",
      role: "member",
    });
    expect(asOwner.status).toBe(403);
    expect(asOwner.json).toMatchObject({ code: MEMBER_LIMIT_REACHED, message: OWNER_WORDS });
    const asAdmin = await post(people[0]!, "/organization/invite-member", {
      email: "third@example.test",
      role: "member",
      organizationId: owner.organizationId,
    });
    expect(asAdmin.status).toBe(403);
    expect(asAdmin.json).toMatchObject({ code: MEMBER_LIMIT_REACHED, message: OTHER_WORDS });
  });

  it("sending an earlier invitation again, and leaves that invitation as it was", async () => {
    const { owner, orgId } = await organizationWith([]);
    const earlier = await inviteMember(h.ctxFor(owner), {
      email: "late@example.test",
      role: "member",
    });
    const second = await h.signUp("Second");
    await h.join(second, orgId, "member");
    const [before] = await h.db
      .select()
      .from(schema.invitations)
      .where(eq(schema.invitations.id, earlier.id));
    await expect(
      inviteMember(h.ctxFor(owner), { email: "late@example.test", role: "member" }),
    ).rejects.toThrow(OWNER_WORDS);
    const again = await post(owner, "/organization/invite-member", {
      email: "late@example.test",
      role: "member",
      resend: true,
    });
    expect(again.json).toMatchObject({ code: MEMBER_LIMIT_REACHED });
    const [after] = await h.db
      .select()
      .from(schema.invitations)
      .where(eq(schema.invitations.id, earlier.id));
    expect(after).toEqual(before);
  });

  it("accepting an invitation sent earlier, at the endpoint and on the invitation page", async () => {
    const { owner, orgId } = await organizationWith([]);
    const late = await h.signUp("Late");
    const invite = await inviteMember(h.ctxFor(owner), { email: late.email, role: "member" });
    const second = await h.signUp("Second");
    await h.join(second, orgId, "member");

    const res = await post(late, "/organization/accept-invitation", { invitationId: invite.id });
    expect(res.status).toBe(403);
    expect(res.json).toMatchObject({ code: MEMBER_LIMIT_REACHED, message: OTHER_WORDS });
    // What the page says: the reason, and that the invitation still waits.
    expect(reasonFor({ ...(res.json as object), status: res.status } as ClientError)).toBe(
      OTHER_WORDS,
    );
    expect(pageWords(res.json, res.status)).toBe(
      `Could not accept the invitation. ${OTHER_WORDS} It is still open.`,
    );
    expect(await invitationStatus(invite.id)).toBe("pending");
    expect(
      await invitationState(
        h.db,
        { id: late.userId, email: late.email, emailVerified: true },
        invite.id,
      ),
    ).toBe("pending");
    await expect(h.acceptInvitation(late, invite.id)).rejects.toThrow(OTHER_WORDS);
    expect(await memberIds(orgId)).toEqual([owner.userId, second.userId].sort());
    expect(await activeOrganization(late)).toBe(late.organizationId);
  });

  it("addMember", async () => {
    const { orgId } = await organizationWith([{ name: "Second", role: "member" }]);
    const third = await h.signUp("Third");
    await expect(h.join(third, orgId, "member")).rejects.toThrow(OTHER_WORDS);
    expect(await memberIds(orgId)).not.toContain(third.userId);
  });

  it("someone who may not invite is refused as before, learning nothing of the limit", async () => {
    const { owner, people } = await organizationWith([{ name: "Plain", role: "member" }]);
    const outsider = await h.signUp("Outsider");
    for (const caller of [people[0]!, outsider]) {
      const res = await post(caller, "/organization/invite-member", {
        email: "x@example.test",
        role: "member",
        organizationId: owner.organizationId,
      });
      expect(res.ok).toBe(false);
      expect(res.json?.code).not.toBe(MEMBER_LIMIT_REACHED);
    }
  });

  it("the Members screen says so before anyone tries", async () => {
    const { owner } = await organizationWith([{ name: "Second", role: "member" }]);
    expect((await listMembers(h.ctxFor(owner))).memberLimit).toEqual({
      limit: FREE_MEMBER_LIMIT,
      reached: true,
    });
  });
});

describe("a free organization over the limit (it was paid, or the limit came later)", () => {
  it("keeps everyone, and takes nobody until it has fewer than the limit", async () => {
    const { owner, people, orgId } = await organizationWith([{ name: "Second", role: "admin" }]);
    // A third member from before the limit: written as the paid plan would have allowed.
    const before = await h.signUp("Before");
    await fixtures(h.db).member(orgId, before.userId, "member");
    const late = await h.signUp("Late");
    const invite = await h.db
      .insert(schema.invitations)
      .values({
        id: crypto.randomUUID(),
        organizationId: orgId,
        email: late.email,
        role: "member",
        status: "pending",
        inviterId: owner.userId,
        expiresAt: new Date(Date.now() + 86_400_000),
        createdAt: new Date(),
      })
      .returning();
    const invitationId = invite[0]!.id;

    expect(await memberIds(orgId)).toHaveLength(FREE_MEMBER_LIMIT + 1);
    await expect(
      inviteMember(h.ctxFor(owner), { email: "x@example.test", role: "member" }),
    ).rejects.toThrow(OWNER_WORDS);
    expect((await post(late, "/organization/accept-invitation", { invitationId })).status).toBe(
      403,
    );

    // Down to exactly the limit: still full.
    const [beforeRow] = await h.db
      .select({ id: schema.members.id })
      .from(schema.members)
      .where(
        and(eq(schema.members.organizationId, orgId), eq(schema.members.userId, before.userId)),
      );
    await removeMember(h.ctxFor(owner), beforeRow!.id);
    expect((await post(late, "/organization/accept-invitation", { invitationId })).status).toBe(
      403,
    );

    // Below it: the invitation sent earlier now works.
    const [secondRow] = await h.db
      .select({ id: schema.members.id })
      .from(schema.members)
      .where(
        and(eq(schema.members.organizationId, orgId), eq(schema.members.userId, people[0]!.userId)),
      );
    await removeMember(h.ctxFor(owner), secondRow!.id);
    expect((await post(late, "/organization/accept-invitation", { invitationId })).ok).toBe(true);
    expect(await memberIds(orgId)).toEqual([owner.userId, late.userId].sort());
  });
});

describe("a paid organization", () => {
  it("has no member limit: a 101st and a 102nd member join", async () => {
    const owner = await h.signUp("Paid");
    const orgId = owner.organizationId;
    await h.db
      .insert(schema.subscriptions)
      .values({ organizationId: orgId, plan: "paid", state: "active" });
    const f = fixtures(h.db);
    for (let i = 0; i < 99; i++) await f.member(orgId, (await f.user(`P${i}`)).id, "member");
    expect(await memberIds(orgId)).toHaveLength(100);
    expect((await listMembers(h.ctxFor(owner))).memberLimit).toEqual({
      limit: null,
      reached: false,
    });

    const hundredFirst = await h.signUp("Hundredfirst");
    const invite = await inviteMember(h.ctxFor(owner), {
      email: hundredFirst.email,
      role: "member",
    });
    const accepted = await post(hundredFirst, "/organization/accept-invitation", {
      invitationId: invite.id,
    });
    expect(accepted.ok).toBe(true);
    const hundredSecond = await h.signUp("Hundredsecond");
    await h.join(hundredSecond, orgId, "member");
    expect(await memberIds(orgId)).toHaveLength(102);
  });

  it("a past-due one is still paid", async () => {
    const { owner, orgId } = await organizationWith([{ name: "Second", role: "member" }]);
    await h.db.insert(schema.subscriptions).values({
      organizationId: orgId,
      plan: "paid",
      state: "past_due",
      pastDueSince: new Date(),
    });
    const third = await h.signUp("Third");
    await inviteMember(h.ctxFor(owner), { email: third.email, role: "member" });
    await h.join(third, orgId, "member");
    expect(await memberIds(orgId)).toHaveLength(3);
  });
});

describe("joins at the same moment", () => {
  it("two acceptances into a free organization with one member: exactly one succeeds", async () => {
    for (let round = 0; round < 5; round++) {
      const owner = await h.signUp("Racer");
      const orgId = owner.organizationId;
      const a = await h.signUp("A");
      const b = await h.signUp("B");
      const ia = await inviteMember(h.ctxFor(owner), { email: a.email, role: "member" });
      const ib = await inviteMember(h.ctxFor(owner), { email: b.email, role: "member" });

      const results = await Promise.all([
        post(a, "/organization/accept-invitation", { invitationId: ia.id }),
        post(b, "/organization/accept-invitation", { invitationId: ib.id }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      const refused = results.find((r) => !r.ok)!;
      expect(refused.json).toMatchObject({ code: MEMBER_LIMIT_REACHED, message: OTHER_WORDS });
      const members = await memberIds(orgId);
      expect(members).toHaveLength(FREE_MEMBER_LIMIT);

      // The one refused is as before: invitation open, no member row, no group rows, and
      // the dashboard still opens their own organization.
      const loser = results[0]!.ok ? { p: b, inv: ib } : { p: a, inv: ia };
      expect(members).not.toContain(loser.p.userId);
      expect(await invitationStatus(loser.inv.id)).toBe("pending");
      expect(await activeOrganization(loser.p)).toBe(loser.p.organizationId);
      const groupRows = await h.db
        .select()
        .from(schema.groupMembers)
        .where(
          and(
            eq(schema.groupMembers.organizationId, orgId),
            eq(schema.groupMembers.principalId, loser.p.userId),
          ),
        );
      expect(groupRows).toEqual([]);
    }
  });

  it("two addMember calls at the same moment: exactly one joins, the other is refused", async () => {
    for (let round = 0; round < 5; round++) {
      const owner = await h.signUp("Racer");
      const orgId = owner.organizationId;
      const a = await h.signUp("A");
      const b = await h.signUp("B");
      const results = await Promise.allSettled([
        h.join(a, orgId, "member"),
        h.join(b, orgId, "member"),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(String(refused.reason)).toContain(OTHER_WORDS);
      expect(await memberIds(orgId)).toHaveLength(FREE_MEMBER_LIMIT);
    }
  });

  it("an acceptance and an addMember at the same moment: exactly one joins", async () => {
    for (let round = 0; round < 5; round++) {
      const owner = await h.signUp("Racer");
      const orgId = owner.organizationId;
      const a = await h.signUp("A");
      const b = await h.signUp("B");
      const ia = await inviteMember(h.ctxFor(owner), { email: a.email, role: "member" });
      const results = await Promise.allSettled([
        post(a, "/organization/accept-invitation", { invitationId: ia.id }).then((r) => {
          if (!r.ok) throw new Error(String(r.json?.code));
        }),
        h.join(b, orgId, "member"),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await memberIds(orgId)).toHaveLength(FREE_MEMBER_LIMIT);
    }
  });
});
