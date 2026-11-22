/**
 * Security review L4: a plain member must not learn names or statistics of libraries they
 * cannot read through group, member, agent, library or billing pages.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { createAgent } from "../lib/dashboard/agents";
import {
  addGroupMember,
  createGroup,
  getGroupDetail,
  grantLibrary,
  librariesReadableBy,
  listGroups,
} from "../lib/dashboard/groups";
import { createLibrary, libraryGroups, readersOf } from "../lib/dashboard/libraries";
import { billingSummary } from "../lib/dashboard/billing";
import { onboardingState } from "../lib/dashboard/overview";
import { setupDashboardTest } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
beforeAll(async () => {
  h = await setupDashboardTest();
});

describe("what a member without a grant sees (L4)", () => {
  it("only the libraries they can read, on every page", async () => {
    const owner = await h.signUp("Owner");
    const member = await h.signUp("Member");
    await h.join(member, owner.organizationId, "member");
    const asOwner = h.ctxFor(owner);
    const asMember = h.ctxFor(member, owner.organizationId);

    const secret = await createLibrary(asOwner, {
      sourceType: "github_public",
      values: { repo: "octo/board-minutes" },
      name: "Board minutes",
      everyone: false,
    });
    const open = await createLibrary(asOwner, {
      sourceType: "github_public",
      values: { repo: "octo/handbook" },
      name: "Handbook",
      everyone: true,
    });
    const execs = await createGroup(asOwner, { name: "Execs" });
    await addGroupMember(asOwner, execs.id, { type: "user", id: owner.userId });
    await grantLibrary(asOwner, execs.id, secret.id);
    await grantLibrary(asOwner, execs.id, open.id);
    const bot = await createAgent(asOwner, { name: "exec-bot", groupIds: [execs.id] });

    // The group page lists only the readable library; the count matches.
    const detail = await getGroupDetail(asMember, execs.id);
    expect(detail!.libraries.map((l) => l.name)).toEqual(["Handbook"]);
    const groups = await listGroups(asMember);
    expect(groups.find((g) => g.id === execs.id)!.libraries).toBe(1);

    // The owner's and the agent's pages.
    const ownerReads = await librariesReadableBy(asMember, { type: "user", id: owner.userId });
    expect(ownerReads.map((l) => l.name)).toEqual(["Handbook"]);
    const botReads = await librariesReadableBy(asMember, { type: "agent", id: bot.id });
    expect(botReads.map((l) => l.name)).toEqual(["Handbook"]);

    // The library page's readers and groups refuse an unreadable library outright.
    await expect(readersOf(asMember, secret.id)).rejects.toThrow(/not found/);
    await expect(libraryGroups(asMember, secret.id)).rejects.toThrow(/not found/);
    await expect(readersOf(asMember, open.id)).resolves.toBeDefined();

    // Billing and the home page.
    const usage = await billingSummary(asMember);
    expect(usage.libraries.map((l) => l.name)).toEqual(["Handbook"]);
    const home = await onboardingState(asMember);
    expect(home.firstLibrary).toBeNull(); // the oldest library is the secret one

    // Owners still see everything.
    expect((await getGroupDetail(asOwner, execs.id))!.libraries).toHaveLength(2);
    expect(await librariesReadableBy(asOwner, { type: "agent", id: bot.id })).toHaveLength(2);
    expect((await billingSummary(asOwner)).libraries).toHaveLength(2);
  });
});
