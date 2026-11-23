/**
 * Where local tooling gets a Stripe **test-mode** secret key (`pnpm stack up --stripe`,
 * scripts/e2e-stripe-test.sh), and the one place that decides a key may be used.
 *
 * The key is named, never passed: by a file (`STRIPE_TEST_KEY_FILE`, a dotenv file or a
 * file holding only the key) or by the name of an environment variable that holds it
 * (`STRIPE_TEST_KEY_ENV`). Without either, the repository's `.env` is read (the worktree's,
 * else the main checkout's), where the owner keeps the test key as `STRIPE_SK`. Only the
 * named variable is read from a file; nothing here prints a value.
 *
 * Anything that is not `sk_test_…` or `rk_test_…` is refused, and so is a variable whose
 * name says live or production, whatever it holds.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseEnv } from "node:util";

/** Variable names looked for in a dotenv file, in order (`STRIPE_TEST_KEY_VAR` overrides). */
export const DEFAULT_KEY_VARIABLES = ["STRIPE_SECRET_KEY", "STRIPE_SK"] as const;

export class StripeTestKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StripeTestKeyError";
  }
}

export function isStripeTestKey(value: string | undefined): value is string {
  return typeof value === "string" && /^(sk|rk)_test_[A-Za-z0-9]+$/.test(value);
}

/** A variable this tooling never reads: its name says it is for live mode or production. */
export function namesLiveKey(variable: string): boolean {
  return /live|prod/i.test(variable);
}

/** Throws unless `value` is a test-mode secret key. `source` says where it came from. */
export function assertStripeTestKey(value: string | undefined, source: string): string {
  const key = value?.trim().replace(/^["']|["']$/g, "");
  if (!key) throw new StripeTestKeyError(`${source} is empty.`);
  if (/^(sk|rk)_live_/.test(key)) {
    throw new StripeTestKeyError(
      `${source} holds a live Stripe key. This only ever runs in test mode: refused.`,
    );
  }
  if (!isStripeTestKey(key)) {
    throw new StripeTestKeyError(
      `${source} does not hold a Stripe test-mode secret key (sk_test_… or rk_test_…): refused.`,
    );
  }
  return key;
}

export interface KeySource {
  key: string;
  /** Where it was read, for messages: never the value. */
  source: string;
}

function refuseLiveName(variable: string) {
  if (namesLiveKey(variable)) {
    throw new StripeTestKeyError(
      `${variable} is named as a live or production key; it is never read here.`,
    );
  }
}

/** The key in `file`: the named variable of a dotenv file, or the file's only content. */
export function keyFromFile(file: string, variable?: string): KeySource {
  if (!existsSync(file)) throw new StripeTestKeyError(`${file} does not exist.`);
  const text = readFileSync(file, "utf8");
  const whole = text.trim();
  if (!variable && !/[\s=]/.test(whole)) {
    return { key: assertStripeTestKey(whole, file), source: file };
  }
  const variables = variable ? [variable] : [...DEFAULT_KEY_VARIABLES];
  variables.forEach(refuseLiveName);
  const parsed = parseEnv(text);
  const found = variables.find((name) => parsed[name]?.trim());
  if (!found) {
    throw new StripeTestKeyError(`${file} has no ${variables.join(" or ")}.`);
  }
  const source = `${found} in ${file}`;
  return { key: assertStripeTestKey(parsed[found], source), source };
}

/** `.env` of this worktree, else of the main checkout (worktrees do not carry one). */
export function defaultKeyFile(root: string): string | null {
  const own = join(root, ".env");
  if (existsSync(own)) return own;
  try {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const main = join(dirname(resolve(root, common)), ".env");
    return existsSync(main) ? main : null;
  } catch {
    return null;
  }
}

/**
 * The test key this run may use. `env` is the process environment; `root` the repository
 * root, for the default file.
 */
export function readStripeTestKey(
  env: Record<string, string | undefined>,
  root: string,
): KeySource {
  const byName = env.STRIPE_TEST_KEY_ENV?.trim();
  if (byName) {
    refuseLiveName(byName);
    const source = `the environment variable ${byName}`;
    return { key: assertStripeTestKey(env[byName], source), source };
  }
  const variable = env.STRIPE_TEST_KEY_VAR?.trim() || undefined;
  const named = env.STRIPE_TEST_KEY_FILE?.trim();
  if (named) return keyFromFile(resolve(named), variable);
  const file = defaultKeyFile(root);
  if (!file) {
    throw new StripeTestKeyError(
      "No Stripe test key: set STRIPE_TEST_KEY_FILE to a file holding it (a dotenv file with STRIPE_SECRET_KEY or STRIPE_SK, or the key alone), or STRIPE_TEST_KEY_ENV to the name of an environment variable holding it.",
    );
  }
  return keyFromFile(file, variable);
}
