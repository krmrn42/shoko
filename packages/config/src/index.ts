import { hkdfSync } from "node:crypto";
import { z } from "zod";
import { loadLocalEnvFiles } from "./env-files";

export { loadLocalEnvFiles, ENV_FILES } from "./env-files";

/**
 * Typed environment configuration shared by web, mcp and worker.
 *
 * Rules:
 * - Required values fail fast with a readable error.
 * - Optional integrations (Resend, Stripe, Cloud Tasks, turbopuffer) resolve to `null`
 *   when unset, so callers branch on presence instead of on empty strings.
 * - Public URLs come from configuration, never from request headers, so the same build
 *   runs on localhost, on *.run.app and on stillshoko.com.
 */

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());
const url = z.preprocess(
  emptyToUndefined,
  z.url({ protocol: /^https?$/ }).transform((u) => u.replace(/\/+$/, "")),
);
const optionalUrl = z.preprocess(emptyToUndefined, url.optional());

const base64Key32 = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, {
      message: "must be 32 bytes, base64-encoded (openssl rand -base64 32)",
    })
    .optional(),
);

export const embeddingProviders = ["voyage", "vertex", "fake"] as const;
export type EmbeddingProvider = (typeof embeddingProviders)[number];

/** D13: every library is embedded at this many dimensions, whichever provider. */
export const EMBEDDING_DIMENSIONS = 512;

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

    DATABASE_URL: z.preprocess(emptyToUndefined, z.string().startsWith("postgres")),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(5),

    WEB_PUBLIC_URL: url.default("http://localhost:3100"),
    MCP_PUBLIC_URL: url.default("http://localhost:3101"),

    BETTER_AUTH_SECRET: z.preprocess(
      emptyToUndefined,
      z.string().min(32, "must be at least 32 characters (openssl rand -base64 32)"),
    ),
    /**
     * Pepper for HMAC-hashing `shk_` API keys. Optional: when unset it is derived from
     * BETTER_AUTH_SECRET (HKDF), so rotating that secret then invalidates every key.
     */
    API_KEY_PEPPER: z.preprocess(emptyToUndefined, z.string().min(32).optional()),
    /** Extra origins allowed to call POST /mcp from a browser (comma-separated). */
    MCP_ALLOWED_ORIGINS: optionalString,

    TURBOPUFFER_API_KEY: optionalString,
    TURBOPUFFER_REGION: z.preprocess(emptyToUndefined, z.string().default("gcp-us-central1")),

    EMBEDDING_PROVIDER: z.preprocess(emptyToUndefined, z.enum(embeddingProviders).default("fake")),
    VOYAGE_API_KEY: optionalString,
    VOYAGE_MODEL: z.preprocess(emptyToUndefined, z.string().default("voyage-4-lite")),
    /**
     * The Voyage account's rate limit, enforced client-side by the worker when set (an
     * account without a payment method gets 3 requests and 10,000 tokens per minute).
     * Unset: no client-side limit; 429s are still retried.
     */
    VOYAGE_REQUESTS_PER_MINUTE: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().positive().optional(),
    ),
    VOYAGE_TOKENS_PER_MINUTE: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1000).optional(),
    ),
    VERTEX_PROJECT: optionalString,
    VERTEX_LOCATION: z.preprocess(emptyToUndefined, z.string().default("us-central1")),
    VERTEX_MODEL: z.preprocess(emptyToUndefined, z.string().default("gemini-embedding-001")),

    /** D15: AES-256-GCM key for customer source tokens. */
    TOKEN_ENCRYPTION_KEY: base64Key32,
    TOKEN_ENCRYPTION_KEY_ID: z.preprocess(emptyToUndefined, z.string().default("k1")),

    WORKER_URL: url.default("http://localhost:3102"),
    /** Local dev and CI: web calls the worker with this bearer secret instead of Cloud Tasks. */
    WORKER_SHARED_SECRET: z.preprocess(emptyToUndefined, z.string().min(16).optional()),

    /** The GCP project (Cloud Tasks; Vertex embeddings when VERTEX_PROJECT is unset). */
    GCP_PROJECT_ID: optionalString,
    TASKS_LOCATION: z.preprocess(emptyToUndefined, z.string().default("us-central1")),
    TASKS_QUEUE: optionalString,
    /** Service account whose OIDC token Cloud Tasks attaches when calling the worker. */
    TASKS_INVOKER_SA: optionalString,
    /** Expected OIDC audience on worker requests (defaults to WORKER_URL). */
    WORKER_OIDC_AUDIENCE: optionalUrl,
    /** Soft time budget of one sync slice (D14). Keep it well under the worker timeout. */
    SYNC_SLICE_SECONDS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(10).max(3000).default(900),
    ),

    /**
     * Shoko-owned read-only GitHub token for public repositories (research 1.6). Optional:
     * without it, public repositories are read unauthenticated (60 requests/hour per IP).
     */
    GITHUB_TOKEN: optionalString,

    RESEND_API_KEY: optionalString,
    EMAIL_FROM: z.preprocess(emptyToUndefined, z.string().default("Shoko <hello@stillshoko.com>")),

    /**
     * D18. Billing is on only when the secret key, the price and the webhook secret are all
     * set (scripts in packages/billing create the price and endpoint). A restricted key
     * (`rk_`) works; see docs. Live keys are refused outside production.
     */
    STRIPE_SECRET_KEY: optionalString,
    STRIPE_PUBLISHABLE_KEY: optionalString,
    STRIPE_WEBHOOK_SECRET: optionalString,
    STRIPE_PRICE_ID: optionalString,
    STRIPE_METER_EVENT_NAME: z.preprocess(emptyToUndefined, z.string().default("shoko_gb_days")),
    /** Customer portal configuration made by the setup script; Stripe's default when unset. */
    STRIPE_PORTAL_CONFIGURATION_ID: optionalString,
    /**
     * Stripe Tax in Checkout. Off until the owner has decided where to register (tax
     * registrations and the head-office address must exist in Stripe first).
     */
    STRIPE_AUTOMATIC_TAX: z.preprocess(
      emptyToUndefined,
      z.enum(["true", "false"]).default("false"),
    ),

    /** Cloudflare origin lock (hosting doc 4.4). When set, requests without it are rejected. */
    EDGE_SECRET: optionalString,
  })
  .superRefine((env, ctx) => {
    if (env.EMBEDDING_PROVIDER === "voyage" && !env.VOYAGE_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["VOYAGE_API_KEY"],
        message: "required when EMBEDDING_PROVIDER=voyage",
      });
    }
    if (env.EMBEDDING_PROVIDER === "vertex" && !env.VERTEX_PROJECT) {
      ctx.addIssue({
        code: "custom",
        path: ["VERTEX_PROJECT"],
        message: "required when EMBEDDING_PROVIDER=vertex",
      });
    }
    if (env.NODE_ENV === "production") {
      if (env.EMBEDDING_PROVIDER === "fake") {
        ctx.addIssue({
          code: "custom",
          path: ["EMBEDDING_PROVIDER"],
          message: "fake is not allowed in production",
        });
      }
      if (!env.TOKEN_ENCRYPTION_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["TOKEN_ENCRYPTION_KEY"],
          message: "required in production",
        });
      }
    }
    if (env.NODE_ENV !== "production" && isLiveStripeKey(env.STRIPE_SECRET_KEY)) {
      ctx.addIssue({
        code: "custom",
        path: ["STRIPE_SECRET_KEY"],
        message: "a live Stripe key is only accepted with NODE_ENV=production",
      });
    }
    const tasks = [env.TASKS_QUEUE, env.TASKS_INVOKER_SA];
    if (tasks.some(Boolean) && !(tasks.every(Boolean) && env.GCP_PROJECT_ID)) {
      ctx.addIssue({
        code: "custom",
        path: ["TASKS_QUEUE"],
        message: "Cloud Tasks needs GCP_PROJECT_ID, TASKS_QUEUE and TASKS_INVOKER_SA together",
      });
    }
    if (!(tasks.every(Boolean) && env.GCP_PROJECT_ID) && !env.WORKER_SHARED_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["WORKER_SHARED_SECRET"],
        message: "required when Cloud Tasks is not configured (web calls the worker directly)",
      });
    }
  });

export type Env = z.output<typeof envSchema>;

export interface Config {
  env: Env["NODE_ENV"];
  isProduction: boolean;
  logLevel: Env["LOG_LEVEL"];
  database: { url: string; poolMax: number };
  web: { publicUrl: string };
  mcp: {
    publicUrl: string;
    /** The OAuth protected resource identifier (RFC 8707 audience): `<mcp public url>/mcp`. */
    resource: string;
    allowedOrigins: string[];
  };
  auth: {
    secret: string;
    /** Issuer of OAuth access tokens: the web public URL (root issuer, research option A). */
    issuer: string;
    apiKeyPepper: string;
  };
  turbopuffer: { apiKey: string; region: string } | null;
  embedding:
    | {
        provider: "voyage";
        apiKey: string;
        model: string;
        dimensions: number;
        /** Client-side rate limit of the Voyage account (null = none). */
        requestsPerMinute: number | null;
        tokensPerMinute: number | null;
      }
    | { provider: "vertex"; project: string; location: string; model: string; dimensions: number }
    | { provider: "fake"; model: "fake"; dimensions: number };
  tokenEncryption: { key: Buffer; keyId: string } | null;
  worker: {
    url: string;
    sharedSecret: string | null;
    oidcAudience: string;
    /** Soft time budget of one sync slice, in milliseconds. */
    sliceBudgetMs: number;
  };
  /** Shoko-owned token for public GitHub repositories, or null (unauthenticated). */
  githubToken: string | null;
  cloudTasks: { project: string; location: string; queue: string; serviceAccount: string } | null;
  email: { resendApiKey: string; from: string } | null;
  emailFrom: string;
  /** Null without a secret key: every organization is on the free plan. */
  stripe: {
    secretKey: string;
    publishableKey: string | null;
    webhookSecret: string | null;
    priceId: string | null;
    meterEventName: string;
    portalConfigurationId: string | null;
    automaticTax: boolean;
    mode: "test" | "live";
  } | null;
  edgeSecret: string | null;
}

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join("\n  - ")}`);
    this.name = "ConfigError";
  }
}

/**
 * Accepted alternative names, mapped to the canonical name. An alias is used only when the
 * canonical variable is unset or empty. (The owner's key file uses these spellings.)
 */
export const ENV_ALIASES: Record<string, string[]> = {
  VOYAGE_API_KEY: ["VOYAGEAI_API_KEY"],
  STRIPE_SECRET_KEY: ["STRIPE_SK"],
  STRIPE_PUBLISHABLE_KEY: ["STRIPE_PK"],
  VERTEX_PROJECT: ["GCP_PROJECT_ID"],
};

function applyAliases(
  source: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const out = { ...source };
  for (const [canonical, aliases] of Object.entries(ENV_ALIASES)) {
    if (out[canonical]?.trim()) continue;
    const alias = aliases.find((a) => out[a]?.trim());
    if (alias) out[canonical] = out[alias];
  }
  return out;
}

function isLiveStripeKey(key: string | undefined): boolean {
  return Boolean(key && /^(sk|rk)_live_/.test(key.trim()));
}

/**
 * Paid plans can be bought: Stripe key, price and webhook secret are all configured.
 * Without them every organization stays on the free plan and nothing calls Stripe.
 */
export function billingAvailable(config: Pick<Config, "stripe">): boolean {
  return Boolean(config.stripe?.secretKey && config.stripe.priceId && config.stripe.webhookSecret);
}

/**
 * The same answer from raw environment variables, for pages that must not fail when the
 * rest of the configuration is absent (the public pricing page). Never throws.
 */
export function billingAvailableFromEnv(
  source: Record<string, string | undefined> = process.env,
): boolean {
  const env = applyAliases(source);
  const set = (k: string) => Boolean(env[k]?.trim());
  return set("STRIPE_SECRET_KEY") && set("STRIPE_PRICE_ID") && set("STRIPE_WEBHOOK_SECRET");
}

/** HKDF-derived pepper, used when API_KEY_PEPPER is not set. */
function derivePepper(secret: string): string {
  return Buffer.from(hkdfSync("sha256", secret, "shoko", "shoko-api-key-pepper-v1", 32)).toString(
    "base64",
  );
}

export function parseConfig(source: Record<string, string | undefined>): Config {
  const parsed = envSchema.safeParse(applyAliases(source));
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    );
  }
  const e = parsed.data;

  const embedding: Config["embedding"] =
    e.EMBEDDING_PROVIDER === "voyage"
      ? {
          provider: "voyage",
          apiKey: e.VOYAGE_API_KEY!,
          model: e.VOYAGE_MODEL,
          dimensions: EMBEDDING_DIMENSIONS,
          requestsPerMinute: e.VOYAGE_REQUESTS_PER_MINUTE ?? null,
          tokensPerMinute: e.VOYAGE_TOKENS_PER_MINUTE ?? null,
        }
      : e.EMBEDDING_PROVIDER === "vertex"
        ? {
            provider: "vertex",
            project: e.VERTEX_PROJECT!,
            location: e.VERTEX_LOCATION,
            model: e.VERTEX_MODEL,
            dimensions: EMBEDDING_DIMENSIONS,
          }
        : { provider: "fake", model: "fake", dimensions: EMBEDDING_DIMENSIONS };

  return {
    env: e.NODE_ENV,
    isProduction: e.NODE_ENV === "production",
    logLevel: e.LOG_LEVEL,
    database: { url: e.DATABASE_URL, poolMax: e.DATABASE_POOL_MAX },
    web: { publicUrl: e.WEB_PUBLIC_URL },
    mcp: {
      publicUrl: e.MCP_PUBLIC_URL,
      resource: `${e.MCP_PUBLIC_URL}/mcp`,
      allowedOrigins: [
        e.WEB_PUBLIC_URL,
        ...(e.MCP_ALLOWED_ORIGINS?.split(",")
          .map((o) => o.trim().replace(/\/+$/, ""))
          .filter(Boolean) ?? []),
      ],
    },
    auth: {
      secret: e.BETTER_AUTH_SECRET,
      issuer: e.WEB_PUBLIC_URL,
      apiKeyPepper: e.API_KEY_PEPPER ?? derivePepper(e.BETTER_AUTH_SECRET),
    },
    turbopuffer: e.TURBOPUFFER_API_KEY
      ? {
          apiKey: e.TURBOPUFFER_API_KEY,
          region: e.TURBOPUFFER_REGION,
        }
      : null,
    embedding,
    tokenEncryption: e.TOKEN_ENCRYPTION_KEY
      ? { key: Buffer.from(e.TOKEN_ENCRYPTION_KEY, "base64"), keyId: e.TOKEN_ENCRYPTION_KEY_ID }
      : null,
    worker: {
      url: e.WORKER_URL,
      sharedSecret: e.WORKER_SHARED_SECRET ?? null,
      oidcAudience: e.WORKER_OIDC_AUDIENCE ?? e.WORKER_URL,
      sliceBudgetMs: e.SYNC_SLICE_SECONDS * 1000,
    },
    githubToken: e.GITHUB_TOKEN ?? null,
    cloudTasks:
      e.GCP_PROJECT_ID && e.TASKS_QUEUE && e.TASKS_INVOKER_SA
        ? {
            project: e.GCP_PROJECT_ID,
            location: e.TASKS_LOCATION,
            queue: e.TASKS_QUEUE,
            serviceAccount: e.TASKS_INVOKER_SA,
          }
        : null,
    email: e.RESEND_API_KEY ? { resendApiKey: e.RESEND_API_KEY, from: e.EMAIL_FROM } : null,
    emailFrom: e.EMAIL_FROM,
    stripe: e.STRIPE_SECRET_KEY
      ? {
          secretKey: e.STRIPE_SECRET_KEY,
          publishableKey: e.STRIPE_PUBLISHABLE_KEY ?? null,
          webhookSecret: e.STRIPE_WEBHOOK_SECRET ?? null,
          priceId: e.STRIPE_PRICE_ID ?? null,
          meterEventName: e.STRIPE_METER_EVENT_NAME,
          portalConfigurationId: e.STRIPE_PORTAL_CONFIGURATION_ID ?? null,
          automaticTax: e.STRIPE_AUTOMATIC_TAX === "true",
          mode: isLiveStripeKey(e.STRIPE_SECRET_KEY) ? "live" : "test",
        }
      : null,
    edgeSecret: e.EDGE_SECRET ?? null,
  };
}

let cached: Config | undefined;

/**
 * Lazily parse `process.env` once per process (after loading `.env.local`, then `.env`,
 * from the repo root when present; see env-files.ts). Call it inside request handlers or
 * factories, never at module top level, so `next build` and Docker builds do not need
 * runtime secrets.
 */
export function getConfig(): Config {
  if (!cached) loadLocalEnvFiles();
  cached ??= parseConfig(process.env);
  return cached;
}

/** Tests only: drop the memoised config so a changed `process.env` is re-read. */
export function resetConfigForTests(): void {
  cached = undefined;
}
