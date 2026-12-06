/**
 * #375: web's one Better Auth instance (`lib/auth.ts`) enforces the plan's member limit
 * exactly as `FREE_MEMBER_LIMIT_ON` says, where paid plans can be bought (Stripe is
 * configured, as in production). It ships off, so today a free organization takes a third
 * member as before; the PR that turns it on (#379) sees this test follow it. Where no paid
 * plan can be bought there is no way out of the limit, so it is never enforced there.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { memberLimitMessage } from "@shoko/auth";
import { FREE_MEMBER_LIMIT, FREE_MEMBER_LIMIT_ON } from "@shoko/billing/units";
import type * as ConfigModule from "@shoko/config";
import { schema } from "@shoko/db";
import type * as DbModule from "@shoko/db";
import { listMembers } from "../lib/dashboard/members";
import { memberLimitOn } from "../lib/member-limit";
import { setupDashboardTest } from "./helpers";

type Harness = Awaited<ReturnType<typeof setupDashboardTest>>;
const current = vi.hoisted(() => ({ h: null as null | Harness }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));
vi.mock("@shoko/db", async (original) => ({
  ...(await original<typeof DbModule>()),
  getDb: () => current.h!.db,
}));
vi.mock("@shoko/config", async (original) => ({
  ...(await original<typeof ConfigModule>()),
  getConfig: () => current.h!.config,
}));

const { getAuth } = await import("../lib/auth");

let h: Harness;
beforeAll(async () => {
  // Paid plans can be bought here (billingAvailable): nothing in these tests calls Stripe.
  h = await setupDashboardTest({
    STRIPE_SECRET_KEY: "sk_test_fixture",
    STRIPE_PRICE_ID: "price_fixture",
    STRIPE_WEBHOOK_SECRET: "whsec_fixture",
  });
  current.h = h;
});

describe("memberLimitOn", () => {
  it.each([
    { on: true, stripe: true, enforced: true },
    { on: true, stripe: false, enforced: false },
    { on: false, stripe: true, enforced: false },
    { on: false, stripe: false, enforced: false },
  ])("switch $on, paid plans for sale $stripe: enforced $enforced", ({ on, stripe, enforced }) => {
    const config = stripe ? h.config : { stripe: null };
    expect(memberLimitOn(config, on)).toBe(enforced);
  });

  it("follows the switch by default", () => {
    expect(memberLimitOn(h.config)).toBe(FREE_MEMBER_LIMIT_ON);
  });
});

describe("web's Better Auth instance", () => {
  it(`${FREE_MEMBER_LIMIT_ON ? "refuses" : "takes"} a third member of a free organization`, async () => {
    const owner = await h.signUp("Owner");
    const orgId = owner.organizationId;
    const second = await h.signUp("Second");
    const third = await h.signUp("Third");
    const auth = getAuth();
    expect(getAuth()).toBe(auth);
    await auth.api.addMember({
      body: { userId: second.userId, organizationId: orgId, role: "member" },
    });
    const adding = auth.api.addMember({
      body: { userId: third.userId, organizationId: orgId, role: "member" },
    });
    if (FREE_MEMBER_LIMIT_ON) {
      await expect(adding).rejects.toThrow(memberLimitMessage(FREE_MEMBER_LIMIT, "other"));
    } else {
      await adding;
    }
    const members = await h.db
      .select()
      .from(schema.members)
      .where(eq(schema.members.organizationId, orgId));
    expect(members).toHaveLength(FREE_MEMBER_LIMIT_ON ? FREE_MEMBER_LIMIT : 3);
    expect((await listMembers({ ...h.ctxFor(owner), auth })).memberLimit).toEqual(
      FREE_MEMBER_LIMIT_ON
        ? { limit: FREE_MEMBER_LIMIT, reached: true }
        : { limit: null, reached: false },
    );
  });
});
