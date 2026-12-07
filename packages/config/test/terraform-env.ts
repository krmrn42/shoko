/**
 * What Terraform gives each service at start-up (infra/services.tf), read from the HCL with
 * the defaults of its variables, and the production values tests start a service with.
 * Shared by service-env.test.ts and terraform-apply.test.ts.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SERVICES = ["web", "mcp", "worker"] as const;
export type TerraformService = (typeof SERVICES)[number];

const key = Buffer.alloc(32, 7).toString("base64");

/** Production values for every variable any service reads. */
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

/** Every .tf file of infra/, joined: the configuration as Terraform reads it. */
export function readInfra(dir = join(repoRoot, "infra")): string {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".tf"))
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8"))
    .join("\n");
}

/** The text of the `{ ... }` block that opens at or after `from` (balanced braces). */
function block(tf: string, from: number): string {
  const start = tf.indexOf("{", from);
  let depth = 0;
  for (let i = start; i < tf.length; i++) {
    if (tf[i] === "{") depth++;
    if (tf[i] === "}" && --depth === 0) return tf.slice(start + 1, i);
  }
  throw new Error("unbalanced braces in infra/");
}

/** `KEY = expression` lines of a map. */
const entries = (text: string) =>
  [...text.matchAll(/^\s*([A-Z][A-Z0-9_]+)\s*=\s*(.+?)\s*$/gm)].map((m) => [m[1]!, m[2]!] as const);

/** A variable's default as written: `""`, `null`, `true`, a quoted string, a list... */
function variableDefault(tf: string, name: string): string {
  const at = tf.indexOf(`variable "${name}" {`);
  if (at < 0) throw new Error(`infra/ has no variable ${name}`);
  const body = block(tf, at);
  const m = /^\s*default\s*=\s*([\s\S]*?)\s*$/m.exec(body);
  if (!m) throw new Error(`variable ${name} has no default`);
  if (m[1]!.startsWith("["))
    return body.slice(body.indexOf("[", m.index), body.indexOf("]", m.index) + 1);
  return m[1]!;
}

/** Whether a value of a map filtered with `if v != ""` or `if v != null` stays in it. */
function kept(tf: string, expression: string): boolean {
  const ternary = /^var\.([a-z0-9_]+) \? "[^"]+" : ""$/.exec(expression);
  if (ternary) return variableDefault(tf, ternary[1]!) === "true";
  const variable = /^(?:tostring\()?var\.([a-z0-9_]+)\)?$/.exec(expression);
  if (variable) return !['""', "null"].includes(variableDefault(tf, variable[1]!));
  return true;
}

/** The keys of a `local` that is a map, after a `for k, v in {...} : k => v if v ...` filter. */
function localKeys(tf: string, name: string): string[] {
  const at = tf.search(new RegExp(`\\n  ${name} = \\{`));
  if (at < 0) throw new Error(`infra/ has no local ${name}`);
  const body = block(tf, at);
  if (!/^\s*for k, v in \{/.test(body)) return entries(body).map(([k]) => k);
  const map = block(body, body.indexOf("{"));
  if (!/\} : k => (v|tostring\(v\)) if v != (""|null)\s*$/.test(body)) {
    throw new Error(`local ${name}: a filter terraform-env.ts does not read`);
  }
  return entries(map)
    .filter(([, expression]) => kept(tf, expression))
    .map(([k]) => k);
}

const list = (text: string) => [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);

/**
 * The variables Terraform gives each service at start-up with every variable at its default:
 * plain_env, and the secrets of secret_env that mounted_secret_env keeps.
 */
export function mountedEnv(tf: string): Record<TerraformService, string[]> {
  const plainBody = block(tf, tf.indexOf("\n  plain_env = {"));
  const secretBody = block(tf, tf.indexOf("\n  secret_env = {"));
  const filter = block(tf, tf.indexOf("\n  mounted_secret_env = {"));
  // The two rules below are the filter's; a new rule must be read here too.
  const rules = filter.slice(filter.indexOf("if(")).replace(/\s+/g, " ").trim();
  if (
    rules !==
    'if( (!contains(local.optional_secret_ids, secret) || contains(var.optional_secrets_ready, secret)) && !(svc == "worker" && name == "RESEND_API_KEY" && !var.worker_budget_email) ) }'
  ) {
    throw new Error("mounted_secret_env has a rule terraform-env.ts does not read");
  }
  const optionalAt = tf.indexOf("optional_secret_ids = [");
  const optional = list(tf.slice(optionalAt, tf.indexOf("]", optionalAt)));
  const ready = list(variableDefault(tf, "optional_secrets_ready"));
  const budgetEmail = variableDefault(tf, "worker_budget_email") === "true";

  const result = {} as Record<TerraformService, string[]>;
  for (const service of SERVICES) {
    const line = plainBody.slice(plainBody.indexOf(`${service} = merge(`));
    const call = line.slice(0, line.indexOf("})") + 2);
    const locals = [...call.slice(0, call.indexOf("{")).matchAll(/local\.([a-z_]+)/g)].map(
      (m) => m[1]!,
    );
    const plain = [
      ...locals.flatMap((l) => localKeys(tf, l)),
      ...entries(call.slice(call.indexOf("{") + 1)).map(([k]) => k),
    ];
    const secrets = entries(block(secretBody, secretBody.indexOf(`${service} = {`)))
      .filter(([, id]) => {
        const secret = id.replace(/"/g, "");
        return !optional.includes(secret) || ready.includes(secret);
      })
      .filter(([name]) => !(service === "worker" && name === "RESEND_API_KEY" && !budgetEmail))
      .map(([name]) => name);
    result[service] = [...new Set([...plain, ...secrets])].sort();
  }
  return result;
}

/** The path the Scheduler job calls on the worker (infra/services.tf, var.worker_tick_path). */
export function tickPath(tf: string): string {
  if (!tf.includes('uri         = "${local.run_url["worker"]}${var.worker_tick_path}"')) {
    throw new Error("the Scheduler job's target is not read by terraform-env.ts");
  }
  return JSON.parse(variableDefault(tf, "worker_tick_path")) as string;
}

type ParseConfig = (
  source: Record<string, string | undefined>,
  options?: { service?: TerraformService },
) => unknown;

/**
 * Starts each service's configuration with exactly what Terraform mounts: null when it
 * accepts it, else the error it gives.
 */
export function startErrors(
  parseConfig: ParseConfig,
  mounted: Record<TerraformService, string[]>,
): Record<TerraformService, string | null> {
  const result = {} as Record<TerraformService, string | null>;
  for (const service of SERVICES) {
    const env: Record<string, string> = { NODE_ENV: "production", SHOKO_SERVICE: service };
    for (const name of mounted[service]) env[name] = everything[name] ?? "x";
    try {
      parseConfig(env);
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
