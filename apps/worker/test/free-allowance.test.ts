/**
 * Security review H2: one person cannot multiply the free tier by creating organizations.
 * Before the fix a user could create unlimited organizations, each with its own 100 MB and
 * 3 libraries.
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { schema } from "@shoko/db";
import { billingSummary } from "../../web/lib/dashboard/billing";
import { createLibrary } from "../../web/lib/dashboard/libraries";
import { createOrganization, deleteOrganization } from "../../web/lib/dashboard/organization";
import { loadLimits } from "../src/sync/limits";
import { setupDashboardTest, WEB } from "../../web/test/helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
beforeAll(async () => {
  h = await setupDashboardTest();
});

const MB = 1_000_000;
/** A library the plain form can add (GitHub needs the app, D25), named after `r`. */
const repo = (r: string) => ({
  sourceType: "notion",
  values: {},
  credential: "ntn_test",
  name: r.split("/")[1],
});

describe("organizations per person (H2)", () => {
  it("allows three, through the dashboard and Better Auth's endpoint alike", async () => {
    const u = await h.signUp("Many"); // the personal organization is the first
    await createOrganization(h.ctxFor(u), "Second");
    const third = await h.auth.handler(
      new Request(`${WEB}/api/auth/organization/create`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: WEB,
          cookie: u.headers.get("cookie")!,
        },
        body: JSON.stringify({ name: "Third", slug: `third-${Date.now()}` }),
      }),
    );
    expect(third.status).toBe(200);
    const fourth = await h.auth.handler(
      new Request(`${WEB}/api/auth/organization/create`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: WEB,
          cookie: u.headers.get("cookie")!,
        },
        body: JSON.stringify({ name: "Fourth", slug: `fourth-${Date.now()}` }),
      }),
    );
    expect(fourth.status).toBe(403);
    await expect(createOrganization(h.ctxFor(u), "Fifth")).rejects.toThrow(/maximum/i);

    // Deleting one gives the slot back.
    const { id: thirdId } = (await third.json()) as { id: string };
    await deleteOrganization(h.ctxFor(u, thirdId), "Third");
    await expect(createOrganization(h.ctxFor(u), "Again")).resolves.toBeTypeOf("string");
  });
});

describe("the free allowance is per person (H2)", () => {
  it("three libraries across all the free organizations one person created", async () => {
    const u = await h.signUp("Pool");
    const a = h.ctxFor(u);
    const otherOrg = await createOrganization(a, "Side project");
    const b = h.ctxFor(u, otherOrg);
    await createLibrary(a, repo("o/1"));
    await createLibrary(a, repo("o/2"));
    const third = await createLibrary(b, repo("o/3"));
    await expect(createLibrary(b, repo("o/4"))).rejects.toThrow(
      /3 libraries across the free organizations created by the same person/,
    );
    // The worker agrees: the third library is the pool's third, so it may sync.
    const limits = await loadLimits(h.db, otherOrg, third.id);
    expect(limits.blocked).toBeNull();
  });

  it("100 MB across them, enforced by the worker too", async () => {
    const u = await h.signUp("Bytes");
    const big = await createLibrary(h.ctxFor(u), repo("o/big"));
    await h.db
      .update(schema.libraries)
      .set({ storedBytes: 90 * MB })
      .where(eq(schema.libraries.id, big.id));
    const side = await createOrganization(h.ctxFor(u), "Side");
    const small = await createLibrary(h.ctxFor(u, side), repo("o/small"));
    const limits = await loadLimits(h.db, side, small.id);
    expect(limits).toMatchObject({
      plan: "free",
      maxOrgBytes: 100 * MB,
      otherLibrariesBytes: 90 * MB,
    });
    expect(limits.capMessage(1)).toMatch(/created by the same person/);

    // The Billing page shows the same pool, not this organization alone.
    const bill = await billingSummary(h.ctxFor(u, side));
    expect(bill.usage).toEqual({ libraries: 1, storedBytes: 0 });
    expect(bill.freeAllowance).toEqual({ libraries: 2, storedBytes: 90 * MB, organizations: 2 });

    // A fourth library slipped in some other way is blocked by the worker.
    const rows = await h.db
      .insert(schema.libraries)
      .values(
        [1, 2].map((i) => ({
          organizationId: side,
          name: `extra-${i}`,
          sourceType: "github" as const,
          embeddingProvider: "fake" as const,
          embeddingModel: "fake",
        })),
      )
      .returning({ id: schema.libraries.id });
    const blocked = (
      await Promise.all(rows.map(async (r) => (await loadLimits(h.db, side, r.id)).blocked))
    ).filter(Boolean);
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatch(/library number 4/);
  });

  it("a paid organization is outside the pool", async () => {
    const u = await h.signUp("Paid");
    const paidOrg = await createOrganization(h.ctxFor(u), "Company");
    await h.db
      .insert(schema.subscriptions)
      .values({ organizationId: paidOrg, plan: "paid", state: "active" });
    await createLibrary(h.ctxFor(u, paidOrg), repo("o/p1"));
    await createLibrary(h.ctxFor(u, paidOrg), repo("o/p2"));
    await createLibrary(h.ctxFor(u, paidOrg), repo("o/p3"));
    // The personal (free) organization still has its three.
    await createLibrary(h.ctxFor(u), repo("o/f1"));
    await createLibrary(h.ctxFor(u), repo("o/f2"));
    await expect(createLibrary(h.ctxFor(u), repo("o/f3"))).resolves.toBeDefined();
  });
});
