/**
 * Where local tooling may take a Stripe key from (scripts/stripe-test-key.ts): only a
 * test-mode secret key, only by name, and never a variable that is named as live.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  StripeTestKeyError,
  assertStripeTestKey,
  defaultKeyFile,
  isStripeTestKey,
  keyFromFile,
  namesLiveKey,
  readStripeTestKey,
} from "../scripts/stripe-test-key";

// Shaped like keys, made up here.
const TEST = "sk_test_51Abc0123456789";
const RESTRICTED_TEST = "rk_test_51Abc0123456789";
const LIVE = "sk_live_51Abc0123456789";
const RESTRICTED_LIVE = "rk_live_51Abc0123456789";

const dir = mkdtempSync(join(tmpdir(), "shoko-key-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = (name: string, content: string) => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};

describe("which keys may be used", () => {
  it.each([
    [TEST, true],
    [RESTRICTED_TEST, true],
    [LIVE, false],
    [RESTRICTED_LIVE, false],
    ["pk_test_51Abc0123456789", false],
    ["sk_test_", false],
    ["sk_test_abc def", false],
    ["whsec_abc", false],
    ["", false],
    [undefined, false],
  ])("%s -> %s", (value, allowed) => {
    expect(isStripeTestKey(value)).toBe(allowed);
  });

  it("accepts a test key, trimmed and unquoted", () => {
    expect(assertStripeTestKey(`  "${TEST}"\n`, "x")).toBe(TEST);
  });

  it.each([
    [LIVE, /live Stripe key/],
    [RESTRICTED_LIVE, /live Stripe key/],
    ["pk_test_51Abc0123456789", /does not hold a Stripe test-mode secret key/],
    ["", /is empty/],
    [undefined, /is empty/],
  ])("refuses %s, naming the source and never the value", (value, message) => {
    let thrown: unknown;
    try {
      assertStripeTestKey(value, "THE_SOURCE");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(StripeTestKeyError);
    const text = (thrown as Error).message;
    expect(text).toMatch(message);
    expect(text).toContain("THE_SOURCE");
    if (value) expect(text).not.toContain(value);
  });

  it.each([
    ["STRIPE_SK_LIVE", true],
    ["STRIPE_PROD_RK", true],
    ["stripe_live_key", true],
    ["STRIPE_SK", false],
    ["STRIPE_SECRET_KEY", false],
  ])("a variable named %s is for live mode: %s", (name, live) => {
    expect(namesLiveKey(name)).toBe(live);
  });
});

describe("a key in a file", () => {
  it("reads STRIPE_SK from a dotenv file and leaves the live variables alone", () => {
    const path = file(
      "owner.env",
      `OTHER=1\nSTRIPE_SK=${TEST}\nSTRIPE_SK_LIVE=${LIVE}\nSTRIPE_PROD_RK=${RESTRICTED_LIVE}\n`,
    );
    expect(keyFromFile(path)).toEqual({ key: TEST, source: `STRIPE_SK in ${path}` });
  });

  it("prefers STRIPE_SECRET_KEY, and skips it when blank", () => {
    const both = file("both.env", `STRIPE_SK=${TEST}\nSTRIPE_SECRET_KEY=${RESTRICTED_TEST}\n`);
    expect(keyFromFile(both).key).toBe(RESTRICTED_TEST);
    const blank = file("blank.env", `STRIPE_SECRET_KEY=\nSTRIPE_SK=${TEST}\n`);
    expect(keyFromFile(blank).key).toBe(TEST);
  });

  it("reads a file that holds only the key", () => {
    const path = file("only", `${RESTRICTED_TEST}\n`);
    expect(keyFromFile(path)).toEqual({ key: RESTRICTED_TEST, source: path });
  });

  it("reads the variable it is told to", () => {
    const path = file("named.env", `STRIPE_SK=${LIVE}\nMY_TEST_KEY=${TEST}\n`);
    expect(keyFromFile(path, "MY_TEST_KEY").key).toBe(TEST);
  });

  it("refuses a live key in the file", () => {
    expect(() => keyFromFile(file("live.env", `STRIPE_SK=${LIVE}\n`))).toThrow(/live Stripe key/);
    expect(() => keyFromFile(file("live-only", LIVE))).toThrow(/live Stripe key/);
  });

  it("refuses a variable named as live, even holding a test key", () => {
    const path = file("mislabelled.env", `STRIPE_SK_LIVE=${TEST}\n`);
    expect(() => keyFromFile(path, "STRIPE_SK_LIVE")).toThrow(/never read here/);
  });

  it("says what is missing", () => {
    expect(() => keyFromFile(join(dir, "nowhere"))).toThrow(/does not exist/);
    expect(() => keyFromFile(file("none.env", "A=1\nB=2\n"))).toThrow(
      /has no STRIPE_SECRET_KEY or STRIPE_SK/,
    );
  });
});

describe("where the key comes from", () => {
  /** A home without the default file, so nothing of this machine takes part. */
  const HOME = mkdtempSync(join(dir, "home-"));

  it("an environment variable named by STRIPE_TEST_KEY_ENV comes first", () => {
    const env = { STRIPE_TEST_KEY_ENV: "CI_KEY", CI_KEY: TEST, STRIPE_TEST_KEY_FILE: "/nowhere" };
    expect(readStripeTestKey(env)).toEqual({
      key: TEST,
      source: "the environment variable CI_KEY",
    });
  });

  it("refuses a named variable that holds a live key, is empty, or is named as live", () => {
    expect(() => readStripeTestKey({ STRIPE_TEST_KEY_ENV: "K", K: LIVE })).toThrow(
      /live Stripe key/,
    );
    expect(() => readStripeTestKey({ STRIPE_TEST_KEY_ENV: "K" })).toThrow(/is empty/);
    expect(() =>
      readStripeTestKey({ STRIPE_TEST_KEY_ENV: "STRIPE_SK_LIVE", STRIPE_SK_LIVE: TEST }),
    ).toThrow(/never read here/);
  });

  it("then the file named by STRIPE_TEST_KEY_FILE, with STRIPE_TEST_KEY_VAR", () => {
    const path = file("chosen.env", `STRIPE_SK=${TEST}\nSTAGING=${RESTRICTED_TEST}\n`);
    expect(readStripeTestKey({ HOME, STRIPE_TEST_KEY_FILE: path }).key).toBe(TEST);
    expect(
      readStripeTestKey({ HOME, STRIPE_TEST_KEY_FILE: path, STRIPE_TEST_KEY_VAR: "STAGING" }).key,
    ).toBe(RESTRICTED_TEST);
  });

  it("then the user's own file that holds only the test key", () => {
    const home = mkdtempSync(join(dir, "home-"));
    mkdirSync(join(home, ".config", "shoko"), { recursive: true });
    const path = join(home, ".config", "shoko", "stripe-test-key");
    writeFileSync(path, `${TEST}\n`);
    expect(defaultKeyFile({ HOME: home })).toBe(path);
    expect(readStripeTestKey({ HOME: home })).toEqual({ key: TEST, source: path });
    const xdg = mkdtempSync(join(dir, "xdg-"));
    expect(defaultKeyFile({ HOME: home, XDG_CONFIG_HOME: xdg })).toBe(
      join(xdg, "shoko", "stripe-test-key"),
    );
  });

  it("never opens a .env unless it is named: one next to the default file is not read", () => {
    const home = mkdtempSync(join(dir, "home-"));
    writeFileSync(join(home, ".env"), `STRIPE_SK=${TEST}\nSTRIPE_SK_LIVE=${LIVE}\n`);
    expect(() => readStripeTestKey({ HOME: home })).toThrow(/No Stripe test key/);
    expect(readStripeTestKey({ HOME: home, STRIPE_TEST_KEY_FILE: join(home, ".env") }).key).toBe(
      TEST,
    );
  });

  it("and without any of them says the one-time step, with no key in a command", () => {
    let message = "";
    try {
      readStripeTestKey({ HOME });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(join(HOME, ".config", "shoko", "stripe-test-key"));
    expect(message).toContain("STRIPE_TEST_KEY_FILE");
    expect(message).toContain("STRIPE_TEST_KEY_ENV");
    expect(message).not.toMatch(/=\s*(sk|rk)_/);
  });
});
