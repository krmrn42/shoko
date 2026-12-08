/**
 * #375: web's one Better Auth instance (`lib/auth.ts`) enforces the plan's member limit
 * exactly as `FREE_MEMBER_LIMIT_ON` says, where a paid plan can be bought (`checkoutOpen`:
 * Stripe is configured and `PAID_PLANS_ON_SALE`, #350). It ships off, so today a free
 * organization takes a third member as before; the PR that turns it on (#379) sees this test
 * follow it. Where no paid plan can be bought (no Stripe, or Checkout closed, as in
 * production today) the refusal's Upgrade leads nowhere, so the limit is never enforced.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { memberLimitMessage } from "@shoko/auth";
import { FREE_MEMBER_LIMIT, FREE_MEMBER_LIMIT_ON } from "@shoko/billing/units";
import { PAID_PLANS_ON_SALE, type Config } from "@shoko/config";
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

/** The harness's configuration with paid plans on sale or not (`PAID_PLANS_ON_SALE`). */
function withSale(config: Config, onSale: boolean): Config {
  return { ...config, stripe: { ...config.stripe!, onSale } };
}

let h: Harness;
beforeAll(async () => {
  // Stripe is configured (billingAvailable); nothing in these tests calls Stripe. Being on
  // sale is the `PAID_PLANS_ON_SALE` constant, false since #350, so the instance below runs
  // with Checkout opened by hand: there a paid plan can be bought and the switch decides.
  const configured = await setupDashboardTest({
    STRIPE_SECRET_KEY: "sk_test_fixture",
    STRIPE_PRICE_ID: "price_fixture",
    STRIPE_WEBHOOK_SECRET: "whsec_fixture",
  });
  h = { ...configured, config: withSale(configured.config, true) };
  current.h = h;
});

describe("memberLimitOn", () => {
  it.each([
    { on: true, checkout: "open", enforced: true },
    { on: true, checkout: "closed", enforced: false },
    { on: true, checkout: "unconfigured", enforced: false },
    { on: false, checkout: "open", enforced: false },
    { on: false, checkout: "closed", enforced: false },
    { on: false, checkout: "unconfigured", enforced: false },
  ] as const)(
    "switch $on, Checkout $checkout: enforced $enforced",
    ({ on, checkout, enforced }) => {
      const config =
        checkout === "unconfigured" ? { stripe: null } : withSale(h.config, checkout === "open");
      expect(memberLimitOn(config, on)).toBe(enforced);
    },
  );

  it("follows both switches by default", () => {
    expect(memberLimitOn(h.config)).toBe(FREE_MEMBER_LIMIT_ON);
    // As configured in production: Stripe set, on sale as `PAID_PLANS_ON_SALE` says.
    expect(memberLimitOn(withSale(h.config, PAID_PLANS_ON_SALE))).toBe(
      FREE_MEMBER_LIMIT_ON && PAID_PLANS_ON_SALE,
    );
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
