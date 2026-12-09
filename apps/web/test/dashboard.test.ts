/**
 * Authorization of every dashboard operation, against a real Postgres and a real Better
 * Auth instance. The jobs API is mocked; everything else is the production code path the
 * server actions call.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { ForbiddenError, readableLibraryIds } from "@shoko/access";
import { decryptCredential } from "@shoko/connectors";
import { schema } from "@shoko/db";
import { ActionError, NotFoundError, ValidationError } from "../lib/dashboard/context";
import {
  createLibrary,
  deleteLibrary,
  getLibrary,
  libraryGroups,
  listLibraries,
  readersOf,
  replaceCredential,
  syncNow,
  updateLibrary,
  QUEUE_ERROR,
} from "../lib/dashboard/libraries";
import {
  addGroupMember,
  createGroup,
  deleteGroup,
  EVERYONE,
  getGroupDetail,
  grantLibrary,
  listGroups,
  removeGroupMember,
  renameGroup,
  revokeLibrary,
} from "../lib/dashboard/groups";
import {
  createAgent,
  createApiKey,
  deleteAgent,
  getAgent,
  listAgents,
  revokeApiKey,
  setAgentStatus,
} from "../lib/dashboard/agents";
import {
  cancelInvitation,
  changeRole,
  inviteMember,
  leaveOrganization,
  listMembers,
  removeMember,
} from "../lib/dashboard/members";
import {
  deleteAccount,
  deleteOrganization,
  renameOrganization,
  switchOrganization,
} from "../lib/dashboard/organization";
import { listConnections, revokeConnection } from "../lib/dashboard/connections";
import { billingSummary } from "../lib/dashboard/billing";
import { onboardingState } from "../lib/dashboard/overview";
import { setupDashboardTest } from "./helpers";

const h = await setupDashboardTest();
const { db, jobs, signUp, join, acceptInvitation, ctxFor } = h;

afterAll(() => h.t.close());
beforeEach(() => {
  jobs.enqueueSync.mockReset().mockResolvedValue(undefined);
  jobs.enqueueLibraryDeletion.mockReset().mockResolvedValue(undefined);
});

/** An organization with an owner, an admin and a member, plus an outsider in another org. */
async function team() {
  const owner = await signUp("Owner");
  const admin = await signUp("Admin");
  const member = await signUp("Member");
  const outsider = await signUp("Outsider");
  const orgId = owner.organizationId;
  await join(admin, orgId, "admin");
  await join(member, orgId, "member");
  return {
    orgId,
    owner,
    admin,
    member,
    outsider,
    asOwner: ctxFor(owner),
    asAdmin: ctxFor(admin, orgId),
    asMember: ctxFor(member, orgId),
    asOutsider: ctxFor(outsider),
  };
}

/**
 * A library the plain form can add (Notion by pasted secret; GitHub needs the app, D25),
 * named like the repository in `repo` unless a name is given.
 */
const publicRepo = (repo = "octo/hello", name?: string) => ({
  sourceType: "notion",
  values: {},
  credential: "ntn_test_secret",
  name: name ?? repo.split("/")[1],
});

async function auditActions(orgId: string) {
  const rows = await db
    .select({ action: schema.auditLog.action })
    .from(schema.auditLog)
    .where(eq(schema.auditLog.organizationId, orgId));
  return rows.map((r) => r.action);
}

describe("libraries", () => {
  it("creates a library, grants Everyone, enqueues the first sync and audits it", async () => {
    const t = await team();
    const { id, queued } = await createLibrary(t.asOwner, {
      ...publicRepo(),
      everyone: true,
    });
    expect(queued).toBe(true);
    expect(jobs.enqueueSync).toHaveBeenCalledWith({
      organizationId: t.orgId,
      libraryId: id,
      trigger: "initial",
      plan: "free",
    });
    const [row] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, id));
    expect(row).toMatchObject({
      name: "hello",
      status: "pending",
      sourceType: "notion",
      sourceConfig: {},
    });
    // The pasted secret is stored encrypted (D15), never as given.
    expect(row!.credentialCiphertext).toBeTruthy();
    expect(Buffer.from(row!.credentialCiphertext!).toString()).not.toContain("ntn_test_secret");
    // Everyone holds every member, so the plain member can now read it.
    expect(
      await readableLibraryIds(db, { type: "user", id: t.member.userId, organizationId: t.orgId }),
    ).toEqual([id]);
    expect(await auditActions(t.orgId)).toContain("library.create");
  });

  it("refuses management by a member and anything by another organization", async () => {
    const t = await team();
    const { id } = await createLibrary(t.asAdmin, publicRepo());
    await expect(createLibrary(t.asMember, publicRepo("octo/other"))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(syncNow(t.asMember, id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateLibrary(t.asMember, id, { name: "x" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(deleteLibrary(t.asMember, id, "hello")).rejects.toBeInstanceOf(ForbiddenError);

    // The outsider owns their own org, so the role check passes; the row is not theirs.
    expect(await getLibrary(t.asOutsider, id)).toBeNull();
    expect(await listLibraries(t.asOutsider)).toEqual([]);
    await expect(syncNow(t.asOutsider, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(updateLibrary(t.asOutsider, id, { name: "x" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(deleteLibrary(t.asOutsider, id, "hello")).rejects.toBeInstanceOf(NotFoundError);
    await expect(replaceCredential(t.asOutsider, id, "tok_123456")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    // A session pointing at an org the user is not a member of sees nothing.
    await expect(listLibraries(ctxFor(t.outsider, t.orgId))).rejects.toBeInstanceOf(ActionError);
    expect(jobs.enqueueSync).toHaveBeenCalledTimes(1);
  });

  it("shows a member only the libraries their groups can read", async () => {
    const t = await team();
    const a = await createLibrary(t.asOwner, publicRepo("octo/a"));
    await createLibrary(t.asOwner, publicRepo("octo/b"));
    expect(await listLibraries(t.asMember)).toEqual([]);
    expect(await getLibrary(t.asMember, a.id)).toBeNull();
    const group = await createGroup(t.asOwner, { name: "Docs" });
    await addGroupMember(t.asOwner, group.id, { type: "user", id: t.member.userId });
    await grantLibrary(t.asOwner, group.id, a.id);
    expect((await listLibraries(t.asMember)).map((l) => l.name)).toEqual(["a"]);
    expect(await listLibraries(t.asAdmin)).toHaveLength(2);
  });

  it("enforces the free tier: three libraries, 100 MB, every 5 minutes with no choice (#377)", async () => {
    const t = await team();
    const frequency = async (id: string) =>
      (await db.select().from(schema.libraries).where(eq(schema.libraries.id, id)))[0]!
        .syncFrequency;
    // The free plan has no frequency to choose: whatever a form posts, it syncs every 5 minutes.
    const ids = [];
    for (const [r, posted] of [
      ["octo/one", undefined],
      ["octo/two", "daily"],
      ["octo/three", "hourly"],
    ] as const) {
      const { id } = await createLibrary(t.asOwner, { ...publicRepo(r), syncFrequency: posted });
      expect(await frequency(id)).toBe("live");
      ids.push(id);
    }
    await expect(createLibrary(t.asOwner, publicRepo("octo/four"))).rejects.toThrow(
      /holds 3 libraries/,
    );
    for (const other of ["daily", "hourly"]) {
      await expect(
        updateLibrary(t.asOwner, ids[0]!, { syncFrequency: other }),
      ).rejects.toMatchObject({
        fieldErrors: { syncFrequency: "The free plan syncs every 5 minutes." },
      });
    }
    expect(await frequency(ids[0]!)).toBe("live");

    // A deleting library frees its slot; a full 100 MB blocks new libraries.
    await deleteLibrary(t.asOwner, ids[2]!, "three");
    await db
      .update(schema.libraries)
      .set({ storedBytes: 100_000_000 })
      .where(eq(schema.libraries.id, ids[0]!));
    await expect(createLibrary(t.asOwner, publicRepo("octo/four"))).rejects.toThrow(/100 MB/);

    // A paid plan lifts all three limits.
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: t.orgId, plan: "paid", state: "active" });
    await createLibrary(t.asOwner, { ...publicRepo("octo/four"), syncFrequency: "hourly" });
    await updateLibrary(t.asOwner, ids[0]!, { syncFrequency: "live" });
  });

  it("adds at most 10 libraries a day per person on the free plan; deleting gives none back (N3)", async () => {
    const t = await team();
    for (let i = 0; i < 10; i++) {
      const { id } = await createLibrary(t.asOwner, publicRepo(`octo/r${i}`, `r${i}`));
      await deleteLibrary(t.asOwner, id, `r${i}`);
    }
    await expect(createLibrary(t.asOwner, publicRepo("octo/r10", "r10"))).rejects.toThrow(
      /up to 10 libraries a day/,
    );
    // A create that is refused for another reason does not use one up.
    const other = await team();
    await createLibrary(other.asOwner, publicRepo("octo/a", "same"));
    await expect(createLibrary(other.asOwner, publicRepo("octo/b", "same"))).rejects.toBeInstanceOf(
      ValidationError,
    );
    const [row] = await db
      .execute<{ count: string }>(
        sql`select count from counters where key like ${`library-creates:%`} order by count asc limit 1`,
      )
      .then((r) => r.rows);
    expect(Number(row!.count)).toBe(1);
    // Paid organizations are not limited.
    await db
      .insert(schema.subscriptions)
      .values({ organizationId: t.orgId, plan: "paid", state: "active" });
    await createLibrary(t.asOwner, publicRepo("octo/r10", "r10"));
  });

  it("plus-addresses, Gmail dots and a re-created account share one person's daily count (F4)", async () => {
    const tag = Math.random().toString(36).slice(2, 8);
    const as = async (email: string) => {
      await h.signUpUnverified("Plus", undefined, email);
      const cookie = await h.verifyEmail(email);
      const headers = new Headers({ cookie, origin: "http://web.test" });
      const session = (await h.auth.api.getSession({ headers }))!;
      return h.ctxFor({
        userId: session.user.id,
        email,
        organizationId: session.session.activeOrganizationId as string,
        headers,
      });
    };
    const first = await as(`f4.${tag}+one@gmail.com`);
    for (let i = 0; i < 6; i++) {
      const { id } = await createLibrary(first, publicRepo(`octo/p${i}`, `p${i}`));
      await deleteLibrary(first, id, `p${i}`);
    }
    // Another account of the same inbox: 4 left for the day, not 10.
    const second = await as(`f4${tag}+two@googlemail.com`);
    for (let i = 0; i < 4; i++) {
      const { id } = await createLibrary(second, publicRepo(`octo/q${i}`, `q${i}`));
      await deleteLibrary(second, id, `q${i}`);
    }
    await expect(createLibrary(second, publicRepo("octo/q4", "q4"))).rejects.toThrow(
      /up to 10 libraries a day/,
    );
    // No counter row holds the address.
    const { rows } = await db.execute<{ key: string }>(
      sql`select key from counters where key like ${"library-creates:%"}`,
    );
    expect(rows.some((r) => r.key.includes("gmail") || r.key.includes(tag))).toBe(false);
    // A different address is a different person.
    const other = await as(`f4-other-${tag}@example.test`);
    await createLibrary(other, publicRepo("octo/o", "o"));
  });

  it("encrypts the source token and never returns it", async () => {
    const t = await team();
    const token = "lin_api_SECRET1234567890";
    const created = await createLibrary(t.asOwner, {
      sourceType: "linear",
      values: {},
      credential: token,
    });
    expect(JSON.stringify(created)).not.toContain(token);
    const [row] = await db
      .select()
      .from(schema.libraries)
      .where(eq(schema.libraries.id, created.id));
    expect(row!.credentialCiphertext).toBeInstanceOf(Buffer);
    expect(row!.credentialCiphertext!.toString("utf8")).not.toContain(token);
    expect(
      decryptCredential(row!.credentialCiphertext!, created.id, row!.credentialKeyId!, [
        h.config.tokenEncryption!,
      ]),
    ).toBe(token);

    const views = JSON.stringify([
      await listLibraries(t.asOwner),
      await getLibrary(t.asOwner, created.id),
    ]);
    expect(views).not.toContain(token);
    expect(views).not.toMatch(/ciphertext|credentialKeyId/i);
    expect(views).toContain('"hasCredential":true');

    await replaceCredential(t.asOwner, created.id, "lin_api_NEW0987654321");
    const [after] = await db
      .select()
      .from(schema.libraries)
      .where(eq(schema.libraries.id, created.id));
    expect(
      decryptCredential(after!.credentialCiphertext!, created.id, after!.credentialKeyId!, [
        h.config.tokenEncryption!,
      ]),
    ).toBe("lin_api_NEW0987654321");
    expect(await auditActions(t.orgId)).toContain("library.credential_replace");
    const audits = JSON.stringify(
      await db.select().from(schema.auditLog).where(eq(schema.auditLog.organizationId, t.orgId)),
    );
    expect(audits).not.toContain("lin_api_");
  });

  it("requires a token for private sources and validates fields from SOURCES", async () => {
    const t = await team();
    await expect(
      createLibrary(t.asOwner, { sourceType: "linear", values: {} }),
    ).rejects.toMatchObject({ fieldErrors: { credential: expect.any(String) } });
    // D24: GitHub other than public repositories only through the app's flow; a pasted
    // token is refused and nothing is stored.
    await expect(
      createLibrary(t.asOwner, {
        sourceType: "github",
        values: { repo: "octo/x" },
        credential: "github_pat_x",
      }),
    ).rejects.toMatchObject({ fieldErrors: { sourceType: expect.stringMatching(/GitHub App/) } });
    await expect(
      createLibrary(t.asOwner, {
        sourceType: "jira",
        values: { siteUrl: "http://insecure.example", email: "nope" },
        credential: "abc12345",
      }),
    ).rejects.toMatchObject({
      fieldErrors: { siteUrl: expect.any(String), email: expect.any(String) },
    });
    await expect(
      createLibrary(t.asOwner, { sourceType: "dropbox", values: {} }),
    ).rejects.toBeInstanceOf(ValidationError);
    const jira = await createLibrary(t.asOwner, {
      sourceType: "jira",
      values: {
        siteUrl: "https://team.atlassian.net/jira/",
        email: "a@b.co",
        projectKeys: "ENG, OPS",
      },
      credential: "atlassian-token",
    });
    const [row] = await db
      .select({ c: schema.libraries.sourceConfig })
      .from(schema.libraries)
      .where(eq(schema.libraries.id, jira.id));
    expect(row!.c).toEqual({
      siteUrl: "https://team.atlassian.net",
      email: "a@b.co",
      projectKeys: ["ENG", "OPS"],
    });
  });

  it("records a failed enqueue on the library and clears it on the next sync", async () => {
    const t = await team();
    jobs.enqueueSync.mockRejectedValueOnce(new Error("worker down"));
    const { id, queued } = await createLibrary(t.asOwner, publicRepo());
    expect(queued).toBe(false);
    expect((await getLibrary(t.asOwner, id))!.library.lastError).toBe(QUEUE_ERROR);
    await syncNow(t.asOwner, id);
    expect((await getLibrary(t.asOwner, id))!.library.lastError).toBeNull();
    expect(jobs.enqueueSync).toHaveBeenLastCalledWith({
      organizationId: t.orgId,
      libraryId: id,
      trigger: "manual",
      plan: "free",
    });
  });

  it("refuses Sync now while a run is active", async () => {
    const t = await team();
    const { id } = await createLibrary(t.asOwner, publicRepo());
    await db
      .insert(schema.syncRuns)
      .values({ organizationId: t.orgId, libraryId: id, trigger: "initial", status: "running" });
    await expect(syncNow(t.asOwner, id)).rejects.toThrow(/already/);
    expect((await getLibrary(t.asOwner, id))!.library.activeRun).toBe("running");
  });

  it("deletes only with the typed name, hides the library, and enqueues index deletion", async () => {
    const t = await team();
    const { id } = await createLibrary(t.asOwner, { ...publicRepo(), everyone: true });
    await expect(deleteLibrary(t.asOwner, id, "Hello")).rejects.toBeInstanceOf(ValidationError);
    expect(jobs.enqueueLibraryDeletion).not.toHaveBeenCalled();
    await deleteLibrary(t.asOwner, id, "hello");
    expect(jobs.enqueueLibraryDeletion).toHaveBeenCalledWith({
      organizationId: t.orgId,
      libraryId: id,
    });
    expect(
      await readableLibraryIds(db, { type: "user", id: t.member.userId, organizationId: t.orgId }),
    ).toEqual([]);
    expect(await auditActions(t.orgId)).toContain("library.delete");
    // Second security review N2: the marker is what everything reads, and a status written
    // later (a sync that was running) does not bring the library back.
    await db.update(schema.libraries).set({ status: "ready" }).where(eq(schema.libraries.id, id));
    const [row] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, id));
    expect(row!.deletionRequestedAt).not.toBeNull();
    expect((await getLibrary(t.asOwner, id))!.library.status).toBe("deleting");
    expect((await listLibraries(t.asOwner)).find((l) => l.id === id)!.status).toBe("deleting");
    expect(
      await readableLibraryIds(db, { type: "user", id: t.member.userId, organizationId: t.orgId }),
    ).toEqual([]);
    await expect(syncNow(t.asOwner, id)).rejects.toThrow(/being deleted/);
  });

  it("lists who can read a library, resolved through @shoko/access", async () => {
    const t = await team();
    const { id } = await createLibrary(t.asOwner, publicRepo());
    const agent = await createAgent(t.asOwner, { name: "ci-bot" });
    let readers = await readersOf(t.asOwner, id);
    expect(readers.people.map((p) => p.userId).sort()).toEqual(
      [t.owner.userId, t.admin.userId].sort(),
    );
    expect(readers.agents).toEqual([]);
    const group = await createGroup(t.asOwner, { name: "Bots" });
    await addGroupMember(t.asOwner, group.id, { type: "agent", id: agent.id });
    await addGroupMember(t.asOwner, group.id, { type: "user", id: t.member.userId });
    await grantLibrary(t.asOwner, group.id, id);
    readers = await readersOf(t.asOwner, id);
    expect(readers.agents).toMatchObject([{ id: agent.id, through: ["Bots"] }]);
    expect(readers.people.find((p) => p.userId === t.member.userId)).toMatchObject({
      through: ["Bots"],
      byRole: false,
    });
  });
});

describe("groups", () => {
  it("lets owners and admins manage groups, members and grants, with audit rows", async () => {
    const t = await team();
    const lib = await createLibrary(t.asOwner, publicRepo());
    const group = await createGroup(t.asAdmin, { name: "Support" });
    await expect(createGroup(t.asAdmin, { name: "Support" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await renameGroup(t.asAdmin, group.id, "Support team");
    await addGroupMember(t.asAdmin, group.id, { type: "user", id: t.member.userId });
    await grantLibrary(t.asAdmin, group.id, lib.id);
    const agent = await createAgent(t.asAdmin, { name: "helper" });
    await createApiKey(t.asAdmin, agent.id);
    await addGroupMember(t.asAdmin, group.id, { type: "agent", id: agent.id });
    // Everyone exists from the start (organization hooks) and is listed first.
    expect(await listGroups(t.asMember)).toMatchObject([
      { name: EVERYONE, people: 3, agents: 0, libraries: 0 },
      { name: "Support team", people: 1, agents: 1, libraries: 1 },
    ]);
    expect(await listAgents(t.asMember)).toMatchObject([{ name: "helper", activeKeys: 1 }]);
    expect(await libraryGroups(t.asAdmin, lib.id)).toMatchObject({
      granted: [{ id: group.id }],
      available: [{ name: EVERYONE }],
    });
    let detail = await getGroupDetail(t.asAdmin, group.id);
    expect(detail!.group.name).toBe("Support team");
    expect(detail!.people.map((p) => p.userId)).toEqual([t.member.userId]);
    expect(detail!.libraries.map((l) => l.id)).toEqual([lib.id]);
    await revokeLibrary(t.asAdmin, group.id, lib.id);
    await removeGroupMember(t.asAdmin, group.id, { type: "user", id: t.member.userId });
    detail = await getGroupDetail(t.asAdmin, group.id);
    expect(detail!.people).toEqual([]);
    expect(detail!.libraries).toEqual([]);
    await deleteGroup(t.asAdmin, group.id);
    expect(await getGroupDetail(t.asAdmin, group.id)).toBeNull();
    expect(await auditActions(t.orgId)).toEqual(
      expect.arrayContaining([
        "group.create",
        "group.update",
        "group_member.add",
        "grant.create",
        "grant.delete",
        "group_member.remove",
        "group.delete",
      ]),
    );
  });

  it("refuses members, and refuses principals, groups and libraries from other organizations", async () => {
    const t = await team();
    const group = await createGroup(t.asOwner, { name: "Eng" });
    const lib = await createLibrary(t.asOwner, publicRepo());
    await expect(createGroup(t.asMember, { name: "x" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      addGroupMember(t.asMember, group.id, { type: "user", id: t.member.userId }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(grantLibrary(t.asMember, group.id, lib.id)).rejects.toBeInstanceOf(ForbiddenError);

    const otherLib = await createLibrary(t.asOutsider, publicRepo("octo/theirs"));
    const otherGroup = await createGroup(t.asOutsider, { name: "Theirs" });
    const otherAgent = await createAgent(t.asOutsider, { name: "their-bot" });
    await expect(
      addGroupMember(t.asOwner, group.id, { type: "user", id: t.outsider.userId }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      addGroupMember(t.asOwner, group.id, { type: "agent", id: otherAgent.id }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(grantLibrary(t.asOwner, group.id, otherLib.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(grantLibrary(t.asOwner, otherGroup.id, lib.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(renameGroup(t.asOwner, otherGroup.id, "mine")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(deleteGroup(t.asOwner, otherGroup.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await getGroupDetail(t.asOwner, otherGroup.id)).toBeNull();
    await expect(
      createLibrary(t.asOwner, { ...publicRepo("octo/z"), groupIds: [otherGroup.id] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("creates Everyone with the organization and adds members who accept an invitation", async () => {
    const owner = await signUp("Founder");
    const orgId = owner.organizationId;
    const asOwner = ctxFor(owner);
    const everyone = await db
      .select()
      .from(schema.groups)
      .where(and(eq(schema.groups.organizationId, orgId), eq(schema.groups.name, EVERYONE)));
    expect(everyone).toHaveLength(1);
    const everyoneId = everyone[0]!.id;
    const people = async () =>
      (await getGroupDetail(asOwner, everyoneId))!.people.map((p) => p.userId).sort();
    // The sign-up hook's personal organization goes through createOrganization.
    expect(await people()).toEqual([owner.userId]);
    await expect(renameGroup(asOwner, everyoneId, "All")).rejects.toBeInstanceOf(ActionError);

    // Accepting through Better Auth's endpoint is enough: no page or server action.
    const newcomer = await signUp("Newcomer");
    const invite = await inviteMember(asOwner, { email: newcomer.email, role: "member" });
    await acceptInvitation(newcomer, invite.id);
    expect(await people()).toEqual([owner.userId, newcomer.userId].sort());
    const lib = await createLibrary(asOwner, { ...publicRepo(), everyone: true });
    expect(
      await readableLibraryIds(db, { type: "user", id: newcomer.userId, organizationId: orgId }),
    ).toEqual([lib.id]);
    // The grant reused the existing group rather than creating another.
    expect((await listGroups(asOwner)).filter((g) => g.name === EVERYONE)).toHaveLength(1);
  });

  it("keeps a person an admin took out of Everyone out, even after leaving and rejoining", async () => {
    const owner = await signUp("Founder");
    const orgId = owner.organizationId;
    const asOwner = ctxFor(owner);
    const [everyone] = await db
      .select()
      .from(schema.groups)
      .where(and(eq(schema.groups.organizationId, orgId), eq(schema.groups.name, EVERYONE)));
    const inEveryone = async (userId: string) =>
      (await getGroupDetail(asOwner, everyone!.id))!.people.some((p) => p.userId === userId);
    const rejoin = async (person: Awaited<ReturnType<typeof signUp>>) => {
      await leaveOrganization(ctxFor(person, orgId));
      const again = await inviteMember(asOwner, { email: person.email, role: "member" });
      await acceptInvitation(person, again.id);
    };

    const person = await signUp("Person");
    await acceptInvitation(
      person,
      (await inviteMember(asOwner, { email: person.email, role: "member" })).id,
    );
    expect(await inEveryone(person.userId)).toBe(true);
    await removeGroupMember(asOwner, everyone!.id, { type: "user", id: person.userId });

    // What a member can do does not put them back: they cannot be invited while a
    // member, cannot manage groups, and leaving then accepting a new invitation keeps
    // the admin's decision (the latest audit entry for them on Everyone is a removal).
    await expect(
      inviteMember(asOwner, { email: person.email, role: "member" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      addGroupMember(ctxFor(person, orgId), everyone!.id, { type: "user", id: person.userId }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await rejoin(person);
    expect(await inEveryone(person.userId)).toBe(false);

    // An admin adding them back by hand lifts the rule for later rejoins. Leaving drops
    // every group row (Better Auth's leave endpoint fires no organization hook).
    const team = await createGroup(asOwner, { name: "Team" });
    await addGroupMember(asOwner, everyone!.id, { type: "user", id: person.userId });
    await addGroupMember(asOwner, team.id, { type: "user", id: person.userId });
    await leaveOrganization(ctxFor(person, orgId));
    const rows = await db
      .select()
      .from(schema.groupMembers)
      .where(
        and(
          eq(schema.groupMembers.organizationId, orgId),
          eq(schema.groupMembers.principalId, person.userId),
        ),
      );
    expect(rows).toEqual([]);
    const again = await inviteMember(asOwner, { email: person.email, role: "member" });
    await acceptInvitation(person, again.id);
    expect(await inEveryone(person.userId)).toBe(true);
    expect((await getGroupDetail(asOwner, team.id))!.people).toEqual([]);
  });
});

describe("agents and API keys", () => {
  it("creates an agent and a key shown once; lists keys without hashes; revokes", async () => {
    const t = await team();
    const lib = await createLibrary(t.asOwner, { ...publicRepo(), everyone: true });
    const agent = await createAgent(t.asAdmin, {
      name: "deploy-bot",
      description: "CI",
      everyone: true,
    });
    const created = await createApiKey(t.asAdmin, agent.id, "ci");
    expect(created.key).toMatch(/^shk_[0-9A-Za-z]{32}$/);
    const detail = await getAgent(t.asAdmin, agent.id);
    const serialized = JSON.stringify(detail);
    expect(serialized).not.toContain(created.key);
    expect(serialized).not.toMatch(/keyHash|key_hash/);
    expect(detail!.keys).toMatchObject([{ id: created.id, start: created.start, revokedAt: null }]);
    expect(
      await readableLibraryIds(db, { type: "agent", id: agent.id, organizationId: t.orgId }),
    ).toEqual([lib.id]);

    await setAgentStatus(t.asAdmin, agent.id, "disabled");
    expect(
      await readableLibraryIds(db, { type: "agent", id: agent.id, organizationId: t.orgId }),
    ).toEqual([]);
    await setAgentStatus(t.asAdmin, agent.id, "active");

    await revokeApiKey(t.asAdmin, created.id);
    await expect(revokeApiKey(t.asAdmin, created.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await getAgent(t.asAdmin, agent.id))!.keys[0]!.revokedAt).not.toBeNull();
    expect(await auditActions(t.orgId)).toEqual(
      expect.arrayContaining([
        "agent.create",
        "api_key.create",
        "agent.disable",
        "agent.enable",
        "api_key.revoke",
      ]),
    );
    await deleteAgent(t.asAdmin, agent.id);
    expect(await getAgent(t.asAdmin, agent.id)).toBeNull();
  });

  it("refuses members and other organizations", async () => {
    const t = await team();
    const agent = await createAgent(t.asOwner, { name: "bot" });
    const key = await createApiKey(t.asOwner, agent.id);
    await expect(createAgent(t.asMember, { name: "x" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createApiKey(t.asMember, agent.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(revokeApiKey(t.asMember, key.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setAgentStatus(t.asMember, agent.id, "disabled")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(deleteAgent(t.asMember, agent.id)).rejects.toBeInstanceOf(ForbiddenError);

    expect(await getAgent(t.asOutsider, agent.id)).toBeNull();
    await expect(createApiKey(t.asOutsider, agent.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(revokeApiKey(t.asOutsider, key.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(setAgentStatus(t.asOutsider, agent.id, "disabled")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(deleteAgent(t.asOutsider, agent.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("members", () => {
  it("invites with a copyable link, cancels, and refuses members", async () => {
    const t = await team();
    await expect(
      inviteMember(t.asMember, { email: "new@example.test", role: "member" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      inviteMember(t.asAdmin, { email: "boss@example.test", role: "owner" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      inviteMember(t.asOwner, { email: t.member.email, role: "member" }),
    ).rejects.toBeInstanceOf(ValidationError);

    const invite = await inviteMember(t.asAdmin, { email: "New@Example.test", role: "admin" });
    expect(invite.link).toBe(`http://web.test/accept-invitation/${invite.id}`);
    const listed = await listMembers(t.asAdmin);
    expect(listed.invitations).toMatchObject([
      { id: invite.id, email: "new@example.test", link: invite.link },
    ]);
    expect((await listMembers(t.asMember)).invitations).toEqual([]);
    expect((await listMembers(t.asOutsider)).members.map((m) => m.userId)).toEqual([
      t.outsider.userId,
    ]);
    await expect(cancelInvitation(t.asOutsider, invite.id)).rejects.toBeInstanceOf(NotFoundError);
    await cancelInvitation(t.asAdmin, invite.id);
    expect((await listMembers(t.asAdmin)).invitations).toEqual([]);
    expect(await auditActions(t.orgId)).toEqual(
      expect.arrayContaining(["member.invite", "invitation.cancel"]),
    );
  });

  it("guards the last owner and owner-only changes", async () => {
    const t = await team();
    const { members } = await listMembers(t.asOwner);
    const id = (userId: string) => members.find((m) => m.userId === userId)!.id;

    await expect(changeRole(t.asOwner, id(t.owner.userId), "admin")).rejects.toThrow(
      /at least one owner/,
    );
    await expect(leaveOrganization(t.asOwner)).rejects.toThrow(/only owner/);
    await expect(removeMember(t.asAdmin, id(t.owner.userId))).rejects.toThrow(/Only an owner/);
    await expect(changeRole(t.asAdmin, id(t.member.userId), "owner")).rejects.toThrow(
      /Only an owner/,
    );
    await expect(changeRole(t.asMember, id(t.admin.userId), "member")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(removeMember(t.asMember, id(t.admin.userId))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(removeMember(t.asOutsider, id(t.member.userId))).rejects.toBeInstanceOf(
      NotFoundError,
    );

    // With a second owner, the first may step down.
    await changeRole(t.asOwner, id(t.admin.userId), "owner");
    await changeRole(t.asOwner, id(t.owner.userId), "admin");
    const after = await listMembers(t.asAdmin);
    expect(after.owners).toBe(1);
    expect(await auditActions(t.orgId)).toContain("member.role_update");
  });

  it("removes a member (and their group rows) and lets a member leave", async () => {
    const t = await team();
    const group = await createGroup(t.asOwner, { name: "Team" });
    await addGroupMember(t.asOwner, group.id, { type: "user", id: t.member.userId });
    const { members } = await listMembers(t.asOwner);
    await removeMember(t.asAdmin, members.find((m) => m.userId === t.member.userId)!.id);
    expect((await getGroupDetail(t.asOwner, group.id))!.people).toEqual([]);
    await expect(listLibraries(t.asMember)).rejects.toBeInstanceOf(ActionError);

    await leaveOrganization(t.asAdmin);
    expect((await listMembers(t.asOwner)).members.map((m) => m.userId)).toEqual([t.owner.userId]);
    expect(await auditActions(t.orgId)).toEqual(
      expect.arrayContaining(["member.remove", "member.leave"]),
    );
  });
});

describe("organization and account", () => {
  it("renames by owners and admins only; switches only into the user's organizations", async () => {
    const t = await team();
    await expect(renameOrganization(t.asMember, "x")).rejects.toBeInstanceOf(ForbiddenError);
    await renameOrganization(t.asAdmin, "Acme");
    await expect(switchOrganization(t.asOwner, t.outsider.organizationId)).rejects.toBeInstanceOf(
      ActionError,
    );
  });

  it("deletes an organization (owner only): hidden at once, removed after its indexes", async () => {
    const t = await team();
    const a = await createLibrary(t.asOwner, publicRepo("octo/a"));
    const b = await createLibrary(t.asOwner, publicRepo("octo/b"));
    await expect(deleteOrganization(t.asAdmin, "x")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(deleteOrganization(t.asOwner, "wrong")).rejects.toBeInstanceOf(ValidationError);

    // A queue failure no longer blocks the deletion: the tick re-sends it.
    jobs.enqueueLibraryDeletion.mockRejectedValueOnce(new Error("down"));
    await deleteOrganization(t.asOwner, "Owner");
    const calls = jobs.enqueueLibraryDeletion.mock.calls.map(
      (c) => (c as unknown as [{ libraryId: string }])[0].libraryId,
    );
    expect(calls).toEqual(expect.arrayContaining([a.id, b.id]));
    // The row stays until the worker has deleted both namespaces (organization-deletion.test).
    expect(
      await db.select().from(schema.organizations).where(eq(schema.organizations.id, t.orgId)),
    ).toHaveLength(1);
    expect(
      await db.select().from(schema.members).where(eq(schema.members.organizationId, t.orgId)),
    ).toHaveLength(0);
    const libs = await db
      .select({ status: schema.libraries.status })
      .from(schema.libraries)
      .where(eq(schema.libraries.organizationId, t.orgId));
    expect(libs.map((l) => l.status)).toEqual(["deleting", "deleting"]);
  });

  it("refuses to delete the account of a sole owner with teammates; deletes otherwise", async () => {
    const t = await team();
    await expect(deleteAccount(t.asOwner, t.owner.email)).rejects.toThrow(/only owner/);
    const solo = await signUp("Solo");
    const lib = await createLibrary(ctxFor(solo), publicRepo());
    await expect(deleteAccount(ctxFor(solo), "nope@example.test")).rejects.toBeInstanceOf(
      ValidationError,
    );
    await deleteAccount(ctxFor(solo), solo.email);
    expect(jobs.enqueueLibraryDeletion).toHaveBeenCalledWith({
      organizationId: solo.organizationId,
      libraryId: lib.id,
    });
    expect(await db.select().from(schema.users).where(eq(schema.users.id, solo.userId))).toEqual(
      [],
    );
  });

  // Production, 2026-11-22: after deleting their only organization, a person was sent to
  // "Create an organization" and could not reach Settings to delete the account. The page
  // now offers it, with a context that has no active organization (getAccountContext).
  it("deletes the account of someone who has no organization left", async () => {
    const solo = await signUp("Leaver");
    const [org] = await db
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, solo.organizationId));
    await deleteOrganization(ctxFor(solo), org!.name);
    const noOrganization = { ...ctxFor(solo), actor: { userId: solo.userId, organizationId: "" } };
    await expect(deleteAccount(noOrganization, "nope@example.test")).rejects.toBeInstanceOf(
      ValidationError,
    );
    await deleteAccount(noOrganization, solo.email);
    expect(await db.select().from(schema.users).where(eq(schema.users.id, solo.userId))).toEqual(
      [],
    );
  });
});

describe("connections and summaries", () => {
  it("lists and revokes only the signed-in user's own connections in this organization", async () => {
    const t = await team();
    const clientId = `client-${crypto.randomUUID()}`;
    await db.insert(schema.oauthClients).values({
      id: crypto.randomUUID(),
      clientId,
      name: "Claude",
      redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
    });
    const [consent] = await db
      .insert(schema.oauthConsents)
      .values({
        id: crypto.randomUUID(),
        clientId,
        userId: t.member.userId,
        referenceId: t.orgId,
        scopes: ["libraries:read"],
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    expect(await listConnections(t.asOwner)).toEqual([]);
    await expect(revokeConnection(t.asOwner, consent!.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await listConnections(t.asMember)).toMatchObject([
      { id: consent!.id, clientName: "Claude" },
    ]);
    expect((await onboardingState(t.asOwner)).connected).toBe(true);
    await revokeConnection(t.asMember, consent!.id);
    expect(await listConnections(t.asMember)).toEqual([]);
  });

  it("summarises usage against the free plan and tracks onboarding", async () => {
    const t = await team();
    let state = await onboardingState(t.asOwner);
    expect(state).toMatchObject({ added: false, synced: false, connected: false, done: false });
    const { id } = await createLibrary(t.asOwner, publicRepo());
    await db
      .update(schema.libraries)
      .set({ storedBytes: 5_000_000, lastSyncedAt: new Date(), status: "ready" })
      .where(eq(schema.libraries.id, id));
    state = await onboardingState(t.asOwner);
    expect(state).toMatchObject({ added: true, synced: true, connected: false });
    const usage = await billingSummary(t.asMember);
    expect(usage.plan).toBe("free");
    expect(usage.usage).toEqual({ libraries: 1, storedBytes: 5_000_000 });
    expect(usage.freeAllowance).toMatchObject({ libraries: 1, storedBytes: 5_000_000 });
  });
});
