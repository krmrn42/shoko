/**
 * Second security review: the 3-organization limit was checked before the organization
 * existed (Better Auth's organizationLimit), so concurrent creations could all pass it.
 * The creation now claims its slot after the fact, under a per-person lock.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { MAX_ORGANIZATIONS_PER_USER } from "@shoko/auth/limits";
import { schema } from "@shoko/db";
import { createOrganization } from "../lib/dashboard/organization";
import { setupDashboardTest, WEB } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
beforeAll(async () => {
  h = await setupDashboardTest();
});

describe("organization limit under concurrency", () => {
  it("ten concurrent creations leave the person with exactly the limit", async () => {
    const person = await h.signUp("Racer");
    const viaEndpoint = (i: number) =>
      h.auth.handler(
        new Request(`${WEB}/api/auth/organization/create`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: WEB,
            cookie: person.headers.get("cookie")!,
          },
          body: JSON.stringify({ name: `Race ${i}`, slug: `race-${i}-${person.userId}` }),
        }),
      );
    const results = await Promise.allSettled([
      ...Array.from({ length: 5 }, (_, i) => createOrganization(h.ctxFor(person), `Dash ${i}`)),
      ...Array.from({ length: 5 }, (_, i) => viaEndpoint(i)),
    ]);
    expect(results.length).toBe(10);
    const owned = await h.db
      .select({ id: schema.members.organizationId })
      .from(schema.members)
      .where(eq(schema.members.userId, person.userId));
    expect(owned).toHaveLength(MAX_ORGANIZATIONS_PER_USER);
    const states = await h.db
      .select()
      .from(schema.organizationStates)
      .where(
        and(
          eq(schema.organizationStates.createdByUserId, person.userId),
          isNull(schema.organizationStates.deletionRequestedAt),
        ),
      );
    expect(states).toHaveLength(MAX_ORGANIZATIONS_PER_USER);
    // No organization row was left behind by a refused creation.
    const all = await h.db.select({ id: schema.organizations.id }).from(schema.organizations);
    const withState = new Set(
      (await h.db.select().from(schema.organizationStates)).map((s) => s.organizationId),
    );
    expect(all.filter((o) => !withState.has(o.id))).toEqual([]);
  });
});
