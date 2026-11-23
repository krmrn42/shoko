/**
 * What the Stripe test-mode tooling may touch (scripts/stack-stripe.ts and
 * scripts/stripe-e2e/harness.ts): it only reads the standing objects, and it deletes only
 * what carries the run's marks. Stripe is a hand-made stand-in here; the real thing is
 * exercised by scripts/e2e-stripe-test.sh, which needs a key and is not part of CI.
 */
import { describe, expect, it } from "vitest";
import type { Stripe } from "@shoko/billing/stripe";
import { StripeStackError, findStandingObjects } from "../scripts/stack-stripe";
import {
  NAME_PREFIX,
  TAG,
  findLeftovers,
  standingInventory,
  sweep,
} from "../scripts/stripe-e2e/harness";

async function* each<T>(items: T[]) {
  for (const item of items) yield item;
}

const NOW = Math.floor(Date.now() / 1000);

interface Account {
  prices: Array<{ id: string; lookup_key: string; livemode?: boolean }>;
  meters: Array<{ id: string; event_name: string }>;
  portals: Array<{ id: string; metadata: Record<string, string> }>;
  clocks: Array<{ id: string; name: string | null; created: number; status?: string }>;
  customers: Array<{
    id: string;
    email?: string | null;
    metadata?: Record<string, string>;
    created: number;
    test_clock?: string | null;
  }>;
}

const standing = (): Account => ({
  prices: [
    { id: "price_min", lookup_key: "shoko_minimum_monthly_v1" },
    { id: "price_use", lookup_key: "shoko_weighted_gb_days_v2" },
  ],
  meters: [{ id: "mtr_1", event_name: "shoko_gb_days" }],
  portals: [
    { id: "bpc_other", metadata: {} },
    { id: "bpc_ours", metadata: { shoko: "portal" } },
  ],
  clocks: [],
  customers: [],
});

/** Only the calls the tooling makes; anything else would throw as undefined. */
function fakeStripe(account: Account) {
  const calls: string[] = [];
  const stripe = {
    prices: {
      list: (params?: { lookup_keys?: string[] }) => {
        calls.push("prices.list");
        const data = account.prices.filter(
          (p) => !params?.lookup_keys || params.lookup_keys.includes(p.lookup_key),
        );
        // Like the SDK's lists: awaitable for one page, iterable for all.
        return Object.assign(Promise.resolve({ data }), {
          [Symbol.asyncIterator]: () => each(data),
        });
      },
    },
    products: { list: () => each([{ id: "shoko_index" }, { id: "shoko_minimum" }]) },
    billing: { meters: { list: () => each(account.meters) } },
    billingPortal: { configurations: { list: () => each(account.portals) } },
    webhookEndpoints: { list: () => each([]) },
    accounts: { retrieveCurrent: async () => ({ id: "acct_test" }) },
    testHelpers: {
      testClocks: {
        list: () => each(account.clocks),
        retrieve: async (id: string) => {
          const clock = account.clocks.find((c) => c.id === id);
          if (!clock) throw Object.assign(new Error("gone"), { code: "resource_missing" });
          return { status: "ready", ...clock };
        },
        del: async (id: string) => {
          calls.push(`clock.del ${id}`);
          account.clocks = account.clocks.filter((c) => c.id !== id);
          account.customers = account.customers.filter((c) => c.test_clock !== id);
        },
      },
    },
    customers: {
      list: (params?: { test_clock?: string }) =>
        each(
          account.customers.filter((c) =>
            params?.test_clock ? c.test_clock === params.test_clock : !c.test_clock,
          ),
        ),
      del: async (id: string) => {
        calls.push(`customer.del ${id}`);
        account.customers = account.customers.filter((c) => c.id !== id);
      },
    },
  };
  return { stripe: stripe as unknown as Stripe, calls, account };
}

describe("the standing test-mode objects", () => {
  it("are found by lookup key, event name and the setup script's mark", async () => {
    const { stripe } = fakeStripe(standing());
    expect(await findStandingObjects(stripe)).toEqual({
      account: "acct_test",
      usagePriceId: "price_use",
      minimumPriceId: "price_min",
      meterId: "mtr_1",
      portalConfigurationId: "bpc_ours",
    });
  });

  it.each([
    ["the minimum price", (a: Account) => a.prices.shift(), /shoko_minimum_monthly_v1/],
    ["the usage price", (a: Account) => a.prices.pop(), /shoko_weighted_gb_days_v2/],
    ["the meter", (a: Account) => a.meters.pop(), /no active meter for shoko_gb_days/],
    ["the portal configuration", (a: Account) => a.portals.pop(), /no customer portal/],
  ])("without %s it stops and points at pnpm stripe:setup", async (_what, remove, message) => {
    const account = standing();
    remove(account);
    const { stripe } = fakeStripe(account);
    const error = await findStandingObjects(stripe).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StripeStackError);
    expect((error as Error).message).toMatch(message);
    expect((error as Error).message).toContain("pnpm stripe:setup");
  });

  it("refuses an account that answers with live-mode objects", async () => {
    const account = standing();
    account.prices[0]!.livemode = true;
    await expect(findStandingObjects(fakeStripe(account).stripe)).rejects.toThrow(/live-mode/);
  });

  it("are counted, so a run can show it changed none", async () => {
    expect(await standingInventory(fakeStripe(standing()).stripe)).toEqual({
      products: 2,
      prices: 2,
      meters: 1,
      portalConfigurations: 2,
      webhookEndpoints: 0,
    });
  });
});

describe("what a run may delete", () => {
  const old = NOW - 3 * 60 * 60;
  const account = (): Account => ({
    ...standing(),
    clocks: [
      { id: "clock_old", name: `${NAME_PREFIX} run1`, created: old },
      { id: "clock_new", name: `${NAME_PREFIX} run2`, created: NOW - 60 },
      { id: "clock_owner", name: "Annual renewal", created: old },
    ],
    customers: [
      {
        id: "cus_owner",
        email: "owner@example.com",
        metadata: { organization_id: "o1" },
        created: old,
      },
      { id: "cus_tag_old", email: "a@example.test", metadata: { [TAG]: "run1" }, created: old },
      {
        id: "cus_tag_new",
        email: "b@example.test",
        metadata: { [TAG]: "run2" },
        created: NOW - 60,
      },
      {
        id: "cus_mail_old",
        email: `${NAME_PREFIX}.run1.x@example.test`,
        metadata: {},
        created: old,
      },
      {
        id: "cus_on_old",
        metadata: { [TAG]: "run1" },
        created: NOW + 999,
        test_clock: "clock_old",
      },
      { id: "cus_on_new", metadata: { [TAG]: "run2" }, created: NOW, test_clock: "clock_new" },
      { id: "cus_on_owner", metadata: {}, created: old, test_clock: "clock_owner" },
    ],
  });

  it("finds only clocks named by a run and customers tagged or addressed by one", async () => {
    const left = await findLeftovers(fakeStripe(account()).stripe);
    expect(left.clocks.map((c) => c.id)).toEqual(["clock_old", "clock_new"]);
    expect(left.customers.map((c) => c.id).sort()).toEqual(
      ["cus_mail_old", "cus_on_new", "cus_on_old", "cus_tag_new", "cus_tag_old"].sort(),
    );
  });

  it("before a run, deletes what is older than two hours and leaves a run going on alone", async () => {
    const { stripe, calls, account: after } = fakeStripe(account());
    expect(await sweep(stripe, { olderThanSeconds: 2 * 60 * 60 })).toEqual({
      clocks: 1,
      customers: 2,
    });
    expect(calls.filter((c) => c.includes(".del")).sort()).toEqual([
      "clock.del clock_old",
      "customer.del cus_mail_old",
      "customer.del cus_tag_old",
    ]);
    expect(after.clocks.map((c) => c.id)).toEqual(["clock_new", "clock_owner"]);
    expect(after.customers.map((c) => c.id)).toEqual([
      "cus_owner",
      "cus_tag_new",
      "cus_on_new",
      "cus_on_owner",
    ]);
  });

  it("with --cleanup, deletes every marked object and nothing else", async () => {
    const { stripe, account: after } = fakeStripe(account());
    expect(await sweep(stripe)).toEqual({ clocks: 2, customers: 3 });
    expect(after.clocks.map((c) => c.id)).toEqual(["clock_owner"]);
    expect(after.customers.map((c) => c.id)).toEqual(["cus_owner", "cus_on_owner"]);
    expect(after.prices).toHaveLength(2);
    expect(after.meters).toHaveLength(1);
    expect(after.portals).toHaveLength(2);
  });
});
