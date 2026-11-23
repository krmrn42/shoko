/**
 * What the Stripe test-mode tooling may touch (scripts/stack-stripe.ts and
 * scripts/stripe-e2e/harness.ts): it only reads the standing objects, and it deletes only
 * what carries the run's marks. Stripe is a hand-made stand-in here; the real thing is
 * exercised by scripts/e2e-stripe-test.sh, which needs a key and is not part of CI.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Stripe } from "@shoko/billing/stripe";
import { StripeStackError, findStandingObjects } from "../scripts/stack-stripe";
import { USAGE, cleanupAgeLimit, parseArguments } from "../scripts/stripe-e2e/arguments";
import {
  NAME_PREFIX,
  STALE_AFTER_SECONDS,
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

  it("--cleanup keeps the same limit, so it cannot end a run that is going on", async () => {
    const command = parseArguments(["--cleanup"]);
    expect(command).toEqual({ kind: "cleanup", all: false });
    const { stripe, account: after } = fakeStripe(account());
    const limit = cleanupAgeLimit(command as { all: boolean }, STALE_AFTER_SECONDS);
    expect(limit).toEqual({ olderThanSeconds: 2 * 60 * 60 });
    expect(await sweep(stripe, limit)).toEqual({ clocks: 1, customers: 2 });
    expect(after.clocks.map((c) => c.id)).toContain("clock_new");
    expect(after.customers.map((c) => c.id)).toEqual(
      expect.arrayContaining(["cus_tag_new", "cus_on_new", "cus_owner", "cus_on_owner"]),
    );
  });

  it("only --cleanup --all deletes every marked object, and still nothing else", async () => {
    const command = parseArguments(["--cleanup", "--all"]);
    expect(command).toEqual({ kind: "cleanup", all: true });
    const { stripe, account: after } = fakeStripe(account());
    expect(
      await sweep(stripe, cleanupAgeLimit(command as { all: boolean }, STALE_AFTER_SECONDS)),
    ).toEqual({ clocks: 2, customers: 3 });
    expect(after.clocks.map((c) => c.id)).toEqual(["clock_owner"]);
    expect(after.customers.map((c) => c.id)).toEqual(["cus_owner", "cus_on_owner"]);
    expect(after.prices).toHaveLength(2);
    expect(after.meters).toHaveLength(1);
    expect(after.portals).toHaveLength(2);
  });
});

describe("the command line", () => {
  it.each([
    [[], { kind: "run" }],
    [["--cleanup"], { kind: "cleanup", all: false }],
    [["--all", "--cleanup"], { kind: "cleanup", all: true }],
    [["--help"], { kind: "help" }],
    [["-h"], { kind: "help" }],
    [["--cleanup", "--help"], { kind: "help" }],
  ])("%j -> %j", (args, expected) => {
    expect(parseArguments(args)).toEqual(expected);
  });

  it.each([
    [["--clean-up"], /Unknown argument: --clean-up/],
    [["--cleanup", "--force"], /Unknown argument: --force/],
    [["cleanup"], /Unknown argument: cleanup/],
    [["--cleanup=all"], /Unknown argument/],
    [[""], /Unknown argument/],
    [["--all"], /--all only goes with --cleanup/],
    [["--cleanup", "--cleanup"], /given twice/],
  ])("%j is refused, never run", (args, message) => {
    const command = parseArguments(args);
    expect(command.kind).toBe("refused");
    expect((command as { message: string }).message).toMatch(message);
  });

  it("the usage names every argument and says what --all costs", () => {
    for (const word of ["--cleanup", "--all", "--help", "STRIPE_TEST_KEY_FILE"]) {
      expect(USAGE).toContain(word);
    }
    expect(USAGE).toMatch(/ends any run in progress/);
  });

  it.each([
    [["--help"], 0, /Usage:/, ""],
    [["--bogus"], 2, /^$/, "Unknown argument: --bogus"],
  ])("%j exits %i before a key is read or a stack is touched", (args, status, stdout, stderr) => {
    // No key is reachable: an empty home, and a named file that does not exist.
    const child = spawnSync(
      process.execPath,
      ["--import", "tsx", join(import.meta.dirname, "../scripts/stripe-e2e.ts"), ...args],
      {
        encoding: "utf8",
        cwd: join(import.meta.dirname, ".."),
        env: {
          PATH: process.env.PATH ?? "",
          HOME: "/nonexistent",
          STRIPE_TEST_KEY_FILE: "/nonexistent/key",
        },
      },
    );
    expect(child.status).toBe(status);
    expect(child.stdout).toMatch(stdout);
    expect(child.stderr).toContain(stderr);
    expect(child.stdout + child.stderr).not.toMatch(/Starting a stack|Stripe test mode, key from/);
  });
});

describe("the hint when a standing object is missing", () => {
  it("puts no key in a command and says who runs setup", async () => {
    const broken = standing();
    broken.meters = [];
    const error = (await findStandingObjects(fakeStripe(broken).stripe).catch(
      (e: unknown) => e,
    )) as Error;
    expect(error.message).not.toMatch(/STRIPE_SECRET_KEY=|STRIPE_SK=|--base-url/);
    expect(error.message).toMatch(/owner or the release agent/);
    expect(error.message).toMatch(/refuses a live key unless --live/);
  });
});
