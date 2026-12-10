/**
 * What Terraform gives each service at start-up (infra/services.tf), as Terraform itself
 * evaluates infra/ with every variable at its default (`terraform console` on a copy, with no
 * state and no credentials), and the production values tests start a service with.
 * Shared by service-env.test.ts and terraform-apply.test.ts.
 */
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SERVICES = ["web", "mcp", "worker"] as const;
export type TerraformService = (typeof SERVICES)[number];

const key = Buffer.alloc(32, 7).toString("base64");

/** Production values for every variable any service reads (service-env.test.ts). */
export const everything: Record<string, string> = {
  NODE_ENV: "production",
  LOG_LEVEL: "info",
  DATABASE_URL: "postgres://u:p@db.example/neondb",
  DATABASE_POOL_MAX: "5",
  WEB_PUBLIC_URL: "https://stillshoko.com",
  MCP_PUBLIC_URL: "https://mcp.stillshoko.com",
  MCP_ALLOWED_ORIGINS: "https://example.com",
  TRUSTED_PROXY_HOPS: "0",
  OAUTH_KNOWN_PUBLISHERS: "claude.ai,chatgpt.com,openai.com,vscode.dev,cursor.com",
  BETTER_AUTH_SECRET: "x".repeat(40),
  API_KEY_PEPPER: "p".repeat(40),
  TURBOPUFFER_API_KEY: "tpuf_test",
  TURBOPUFFER_REGION: "gcp-us-central1",
  TURBOPUFFER_NAMESPACE_PREFIX: "lib_",
  EMBEDDING_PROVIDER: "voyage",
  VOYAGE_API_KEY: "pa-test",
  VOYAGE_MODEL: "voyage-4-lite",
  VOYAGE_REQUESTS_PER_MINUTE: "3",
  VOYAGE_TOKENS_PER_MINUTE: "10000",
  VERTEX_LOCATION: "us-central1",
  VERTEX_MODEL: "gemini-embedding-001",
  TOKEN_ENCRYPTION_KEY: key,
  TOKEN_ENCRYPTION_KEY_ID: "k1",
  WORKER_URL: "https://worker.example",
  GCP_PROJECT_ID: "p",
  TASKS_LOCATION: "us-central1",
  TASKS_QUEUE: "sync-jobs",
  TASKS_QUEUE_FREE: "sync-jobs-free",
  TASKS_INVOKER_SA: "sa@p.iam.gserviceaccount.com",
  FREE_DAILY_EMBED_BYTES: "200000000",
  SYNC_SLICE_SECONDS: "900",
  GITHUB_APP_SLUG: "stillshoko",
  GITHUB_APP_ID: "5879629",
  GITHUB_APP_CLIENT_ID: "Iv23liTestClient",
  GITHUB_APP_CLIENT_SECRET: "client-secret-test",
  GITHUB_APP_WEBHOOK_SECRET: "w".repeat(32),
  GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----\n",
  GOOGLE_CLIENT_ID: "1234-abc.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "GOCSPX-test-secret",
  LINEAR_OAUTH_CLIENT_ID: "bb0b64f0bb1450c8ec193b7483a049e2",
  LINEAR_OAUTH_CLIENT_SECRET: "linear-client-secret-test",
  LINEAR_WEBHOOK_SIGNING_SECRET: "lin_wh_signing-secret-test",
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "Shoko <hello@stillshoko.com>",
  STRIPE_SECRET_KEY: "rk_live_test",
  STRIPE_WEBHOOK_SECRET: "whsec_test",
  STRIPE_PRICE_ID: "price_test",
  STRIPE_METER_EVENT_NAME: "shoko_gb_days",
  STRIPE_PORTAL_CONFIGURATION_ID: "bpc_test",
  STRIPE_AUTOMATIC_TAX: "false",
  EDGE_SECRET: "edge",
  POSTHOG_PROJECT_KEY: "phc_TestProjectKey0123456789",
};

export const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const infraDir = join(repoRoot, "infra");

/*
 * The only values the check does not take from Terraform, because Terraform cannot know them
 * without production. Both lists are closed: terraform-apply.test.ts checks each against
 * Terraform's own answer, so an entry Terraform can know, or a value it cannot know that is
 * not listed, fails the suite.
 */

/** A stand-in for the contents of each secret local.secret_env names, by secret id. */
export const SECRET_CONTENTS: Record<string, string> = {
  "database-url": "postgres://u:p@db.example/neondb",
  "better-auth-secret": "x".repeat(40),
  "api-key-pepper": "p".repeat(40),
  "token-encryption-key": key,
  "resend-api-key": "re_test",
  "stripe-secret-key": "rk_live_test",
  "stripe-webhook-secret": "whsec_test",
  "github-app-client-secret": "client-secret-test",
  "github-app-webhook-secret": "w".repeat(32),
  "github-app-private-key":
    "-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----\n",
  "google-client-id": "1234-abc.apps.googleusercontent.com",
  "google-client-secret": "GOCSPX-test-secret",
  "linear-oauth-client-secret": "linear-client-secret-test",
  "linear-webhook-signing-secret": "lin_wh_signing-secret-test",
  "turbopuffer-api-key": "tpuf_test",
  "voyage-api-key": "pa-test",
};

/**
 * Plain values Terraform knows only once a resource exists (an attribute of a resource, not a
 * variable or a literal), by variable name, with the value production has.
 */
export const AFTER_APPLY: Record<string, string> = {
  TASKS_QUEUE: "sync-jobs",
  TASKS_QUEUE_FREE: "sync-jobs-free",
  TASKS_INVOKER_SA: "tasks-invoker@stillshoko.iam.gserviceaccount.com",
};

/** What every image sets itself (ENV in apps/<service>/Dockerfile), not Terraform. */
const imageEnv = (service: TerraformService) => ({
  NODE_ENV: "production",
  SHOKO_SERVICE: service,
});

/** infra/ as Terraform evaluates it. */
export interface Infra {
  /** keys(local.services): the Cloud Run services it deploys. */
  services: string[];
  /** local.plain_env: name => value, or null when Terraform knows it only after apply. */
  plain: Record<TerraformService, Record<string, string | null>>;
  /** local.secret_env: every secret a service may mount, name => secret id. */
  secretEnv: Record<TerraformService, Record<string, string>>;
  /** local.mounted_secret_env: the secrets each service mounts, name => secret id. */
  mounted: Record<TerraformService, Record<string, string>>;
  optionalSecretIds: string[];
  /** var.worker_tick_path: the path the Scheduler job calls on the worker. */
  tickPath: string;
  /** `terraform console`'s answer to one more expression, on the same copy. */
  evaluate: (expression: string) => string;
  cleanup: () => void;
}

/** `terraform console`'s answer for a value it can know only after apply. */
export const UNKNOWN = "(known after apply)";

/**
 * Terraform's plugin cache: one folder in this checkout's node_modules, reused by every run, so
 * the Google provider (about 117 MB) is downloaded once per checkout. It was a new folder in the
 * system temp directory on every run, never removed, and 78 of them filled /tmp (PR #454).
 * Terraform's cache is not safe for concurrent `init`s: test files here run one at a time
 * (fileParallelism: false), and each checkout has its own node_modules.
 */
export function pluginCacheDir(): string {
  const dir = join(repoRoot, "node_modules", ".cache", "terraform-plugins");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Terraform's environment, without the caller's TF_* settings: only infra/'s defaults count. */
function terraformEnv(): NodeJS.ProcessEnv {
  const pluginCache = pluginCacheDir();
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("TF_"))),
    TF_IN_AUTOMATION: "1",
    CHECKPOINT_DISABLE: "1",
    TF_PLUGIN_CACHE_DIR: pluginCache,
  };
}

function terraform(dir: string, args: string[], input?: string): string {
  try {
    return execFileSync("terraform", [`-chdir=${dir}`, ...args], {
      env: terraformEnv(),
      input,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    }).trim();
  } catch (error) {
    const e = error as { code?: string; stderr?: string; stdout?: string };
    if (e.code === "ENOENT") {
      throw new Error(
        "terraform is not on PATH: this check reads infra/ through Terraform (the version deploy.yml uses).",
        { cause: error },
      );
    }
    throw new Error(`terraform ${args[0]} failed:\n${e.stderr ?? ""}${e.stdout ?? ""}`, {
      cause: error,
    });
  }
}

/** A `jsonencode(...)` as `terraform console` prints it, decoded; refuses anything else. */
function decode<T>(expression: string, printed: string): T {
  if (printed === UNKNOWN) throw new Error(`${expression} is known only after apply`);
  // The console prints a string as an HCL literal: JSON's escapes, plus $${ and %%{.
  if (!/^"[^\n]*"$/.test(printed) || /\$\$\{|%%\{/.test(printed)) {
    throw new Error(`terraform console printed what terraform-env.ts does not read: ${printed}`);
  }
  return JSON.parse(JSON.parse(printed) as string) as T;
}

/**
 * infra/ as Terraform would load it, into `to`: every file but Terraform's working directory
 * (.terraform/), state and saved plans. Not only *.tf: Terraform also loads *.tf.json,
 * terraform.tfvars, *.auto.tfvars and *.auto.tfvars.json (PR #433, reviewer L1).
 */
export function copyInfra(to: string, from = infraDir) {
  cpSync(from, to, {
    recursive: true,
    filter: (source) => {
      const name = basename(source);
      return !(
        name === ".terraform" ||
        /\.tfstate(\..*)?$/.test(name) ||
        name === ".terraform.tfstate.lock.info" ||
        /(^|\.)tfplan$/.test(name)
      );
    },
  });
}

/**
 * Evaluates infra/ (or `dir`) with `terraform console`: a copy of it (copyInfra) with `edits`
 * applied (file name => edit) and `vars` as -var (by default every variable at its default),
 * a local backend on an empty state, the providers of its lock file, no credentials. Throws
 * when an edit changes nothing, when the Cloud Run service or the Scheduler job take their
 * env or path from anything but what is read here, and when a value Terraform cannot know is
 * not in AFTER_APPLY.
 */
export function evaluateInfra(
  options: {
    edits?: Record<string, (text: string) => string>;
    vars?: Record<string, string>;
    dir?: string;
  } = {},
): Infra {
  const { edits = {}, vars = {}, dir = infraDir } = options;
  const copy = mkdtempSync(join(tmpdir(), "infra-"));
  const cleanup = () => rmSync(copy, { recursive: true, force: true });
  try {
    copyInfra(copy, dir);
    for (const [name, edit] of Object.entries(edits)) {
      const text = readFileSync(join(copy, name), "utf8");
      const edited = edit(text);
      if (edited === text) throw new Error(`the edit of ${name} changed nothing`);
      writeFileSync(join(copy, name), edited);
    }
    // Terraform merges an override file into the resources, past what checkBindings reads
    // (PR #433, reviewer L2). The local backend override below is written after this check.
    const overrides = readdirSync(copy).filter((name) =>
      /^(.+_)?override\.tf(\.json)?$/.test(name),
    );
    if (overrides.length > 0) {
      throw new Error(`terraform-env.ts does not read override files: ${overrides.join(", ")}`);
    }
    checkBindings(readFileSync(join(copy, "services.tf"), "utf8"));
    writeFileSync(
      join(copy, "local_backend_override.tf"),
      'terraform {\n  backend "local" {}\n}\n',
    );
    terraform(copy, ["init", "-input=false", "-lockfile=readonly", "-no-color"]);
    const flags = Object.entries(vars).flatMap(([name, value]) => ["-var", `${name}=${value}`]);
    const evaluate = (expression: string) =>
      terraform(copy, ["console", "-no-color", ...flags], expression);
    const json = <T>(expression: string) =>
      decode<T>(expression, evaluate(`jsonencode(${expression})`));

    const shape = json<{
      services: string[];
      keys: Record<TerraformService, string[]>;
      secretEnv: Infra["secretEnv"];
      mounted: Infra["mounted"];
      optionalSecretIds: string[];
      tickPath: string;
    }>(
      [
        "{ services = keys(local.services)",
        "keys = { for s, e in local.plain_env : s => keys(e) }",
        "secretEnv = local.secret_env",
        "mounted = local.mounted_secret_env",
        "optionalSecretIds = local.optional_secret_ids",
        "tickPath = var.worker_tick_path }",
      ].join(", "),
    );
    const afterApply = JSON.stringify(Object.keys(AFTER_APPLY));
    let values: Record<string, Record<string, string>>;
    try {
      values = json(
        `{ for s, e in local.plain_env : s => { for k, v in e : k => v if !contains(${afterApply}, k) } }`,
      );
    } catch (error) {
      // Name each value Terraform cannot know that AFTER_APPLY does not list.
      const unknown = SERVICES.flatMap((s) =>
        (shape.keys[s] ?? [])
          .filter((k) => !(k in AFTER_APPLY))
          .filter(
            (k) =>
              evaluate(`local.plain_env[${JSON.stringify(s)}][${JSON.stringify(k)}]`) === UNKNOWN,
          )
          .map((k) => `${s}.${k}`),
      );
      throw new Error(`Known only after apply, and not in AFTER_APPLY: ${unknown.join(", ")}`, {
        cause: error,
      });
    }
    const plain = {} as Infra["plain"];
    for (const s of SERVICES) {
      const names = shape.keys[s];
      if (!names) throw new Error(`local.plain_env has no ${s}`);
      plain[s] = Object.fromEntries(names.map((k) => [k, values[s]?.[k] ?? null]));
    }
    return { ...shape, plain, evaluate, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/**
 * Where the HCL code that starts at `i` ends: at the `}` that closes a block opened before `i`
 * (returns the index after it) or at the end of the text. Braces inside comments (`#`, `//`,
 * block comments) and strings do not count; an interpolation (`${...}`, `%{...}`) inside a string is
 * code again. Refuses a heredoc (`<<`) and an unterminated string or comment.
 */
function skipCode(tf: string, i: number): number {
  let depth = 0;
  while (i < tf.length) {
    const c = tf[i]!;
    const next = tf[i + 1];
    if (c === "#" || (c === "/" && next === "/")) {
      const end = tf.indexOf("\n", i);
      i = end < 0 ? tf.length : end;
    } else if (c === "/" && next === "*") {
      const end = tf.indexOf("*/", i + 2);
      if (end < 0) throw new Error("an unterminated comment in infra/services.tf");
      i = end + 2;
    } else if (c === "<" && next === "<") {
      throw new Error("a heredoc in infra/services.tf, which terraform-env.ts does not read");
    } else if (c === '"') {
      i = skipString(tf, i + 1);
    } else {
      if (c === "{") depth++;
      if (c === "}" && depth-- === 0) return i + 1;
      i++;
    }
  }
  return i;
}

/** The index after the `"` that closes the string whose text starts at `i`. */
function skipString(tf: string, i: number): number {
  while (i < tf.length) {
    const c = tf[i]!;
    if (c === "\\") i += 2;
    else if (c === '"') return i + 1;
    else if (c === "\n") break;
    else if ((c === "$" || c === "%") && tf[i + 1] === c && tf[i + 2] === "{") i += 3;
    else if ((c === "$" || c === "%") && tf[i + 1] === "{") i = skipCode(tf, i + 2);
    else i++;
  }
  throw new Error("an unterminated string in infra/services.tf");
}

/** The text inside the `{ ... }` block whose opening line starts at `from`. */
function block(tf: string, from: number): string {
  const start = tf.indexOf("{", from);
  if (start < 0 || tf.slice(from, start).includes("\n")) {
    throw new Error("a block terraform-env.ts does not read in infra/services.tf");
  }
  const end = skipCode(tf, start + 1);
  if (tf[end - 1] !== "}") throw new Error("unbalanced braces in infra/services.tf");
  return tf.slice(start + 1, end - 1);
}

/**
 * The one link Terraform cannot evaluate without state: that the Cloud Run service takes its
 * env, and the Scheduler job its path, from what evaluateInfra reads. Every line of the two
 * resources that holds `env` or `uri`, in a comment too, must be one of these, in order.
 */
function checkBindings(services: string) {
  const exactly = (resource: string, pattern: RegExp, lines: string[]) => {
    const at = services.indexOf(resource);
    if (at < 0 || services.includes(resource, at + 1) || (at > 0 && services[at - 1] !== "\n")) {
      throw new Error(`infra/services.tf must have ${resource} once`);
    }
    const region = block(services, at);
    // An escaped block label ("\u0065nv" is "env") or an iterator would give a block whose
    // lines never say env or uri (PR #433, reviewer L2).
    const unread = region.split("\n").find((line) => /\\|\biterator\b/.test(line));
    if (unread !== undefined) {
      throw new Error(
        `${resource} in infra/services.tf: terraform-env.ts does not read ${unread.trim()}`,
      );
    }
    const found = region
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => pattern.test(line));
    if (JSON.stringify(found) !== JSON.stringify(lines)) {
      throw new Error(
        `${resource} in infra/services.tf: terraform-env.ts reads only\n${lines.join("\n")}\nnot\n${found.join("\n")}`,
      );
    }
  };
  exactly('resource "google_cloud_run_v2_service" "svc" {', /env/, [
    'dynamic "env" {',
    "for_each = local.plain_env[each.key]",
    "name  = env.key",
    "value = env.value",
    'dynamic "env" {',
    "for_each = local.mounted_secret_env[each.key]",
    "name = env.key",
    "secret  = google_secret_manager_secret.s[env.value].secret_id",
  ]);
  exactly('resource "google_cloud_scheduler_job" "tick" {', /uri/, [
    'uri         = "${local.run_url["worker"]}${var.worker_tick_path}"',
  ]);
}

/** The names each service starts with from Terraform: plain variables and mounted secrets. */
export function mountedEnv(infra: Infra): Record<TerraformService, string[]> {
  const result = {} as Record<TerraformService, string[]>;
  for (const s of SERVICES) {
    result[s] = [...Object.keys(infra.plain[s]), ...Object.keys(infra.mounted[s])].sort();
  }
  return result;
}

/**
 * One service's environment at start-up in production: Terraform's values, AFTER_APPLY for
 * those it knows only after apply, SECRET_CONTENTS for each mounted secret, and the image's own.
 */
export function serviceEnv(infra: Infra, service: TerraformService): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(infra.plain[service])) {
    const v = value ?? AFTER_APPLY[name];
    if (v === undefined) throw new Error(`${service}.${name}: no value`);
    env[name] = v;
  }
  for (const [name, secret] of Object.entries(infra.mounted[service])) {
    const v = SECRET_CONTENTS[secret];
    if (v === undefined) throw new Error(`${service}.${name}: no stand-in for secret ${secret}`);
    env[name] = v;
  }
  return { ...env, ...imageEnv(service) };
}

type ParseConfig = (
  source: Record<string, string | undefined>,
  options?: { service?: TerraformService },
) => unknown;

/**
 * Starts each service's configuration code with exactly what it gets in production
 * (serviceEnv): null when it accepts it, else the error it gives.
 */
export function startErrors(
  parseConfig: ParseConfig,
  infra: Infra,
): Record<TerraformService, string | null> {
  const result = {} as Record<TerraformService, string | null>;
  for (const service of SERVICES) {
    try {
      parseConfig(serviceEnv(infra, service));
      result[service] = null;
    } catch (error) {
      result[service] = error instanceof Error ? error.message : String(error);
    }
  }
  return result;
}

/**
 * `packages/config/src` as a git ref has it, loaded as a module: the configuration code the
 * services ran at that commit. It resolves its packages (zod) from this checkout.
 */
export async function configAt(ref: string): Promise<{
  parseConfig: ParseConfig;
  cleanup: () => void;
}> {
  const dir = mkdtempSync(join(tmpdir(), "config-at-"));
  const archive = execFileSync("git", ["archive", "--format=tar", ref, "packages/config/src"], {
    cwd: repoRoot,
    maxBuffer: 64 * 1024 * 1024,
  });
  execFileSync("tar", ["-x", "-C", dir], { input: archive });
  symlinkSync(
    join(repoRoot, "packages/config/node_modules"),
    join(dir, "packages/config/node_modules"),
  );
  const mod = (await import(
    /* @vite-ignore */ pathToFileURL(join(dir, "packages/config/src/index.ts")).href
  )) as { parseConfig: ParseConfig };
  return {
    parseConfig: mod.parseConfig,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** A file of the repository as a git ref has it. */
export const fileAt = (ref: string, path: string) =>
  execFileSync("git", ["show", `${ref}:${path}`], { cwd: repoRoot, encoding: "utf8" });

/** The commit whose code production runs while a pull request's Deploy run applies step 1. */
export function deployedRef(): string {
  const ref = process.env.DEPLOYED_REF ?? "origin/main";
  return execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
}
