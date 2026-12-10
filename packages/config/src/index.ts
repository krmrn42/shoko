import { hkdfSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { loadLocalEnvFiles } from "./env-files";
import { FREE_EMBED_RESERVE_BYTES, FREE_PERSON_DAILY_EMBED_BYTES } from "./free-embedding";
import { PAID_PLANS_ON_SALE } from "./paid-plans";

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
 * - Requirements are per service (`SHOKO_SERVICE`, set by each image, or the `service`
 *   option): web, mcp and worker each need only the secrets they use, so production
 *   mounts nothing more (infra/services.tf). Without a service, everything is required
 *   (local development and scripts run all three from one environment). A value a
 *   service was not given throws a ConfigError when read, naming the variable.
 */

export const services = ["web", "mcp", "worker"] as const;
export type Service = (typeof services)[number];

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

/** Default OAUTH_KNOWN_PUBLISHERS: hosts of the metadata documents of well-known MCP clients. */
export const DEFAULT_KNOWN_PUBLISHERS = [
  "claude.ai",
  "chatgpt.com",
  "openai.com",
  "vscode.dev",
  "cursor.com",
] as const;

export {
  FREE_EMBED_RESERVE_BYTES,
  FREE_PERSON_DAILY_EMBED_BYTES,
  FREE_RESERVE_PER_PERSON_BYTES,
} from "./free-embedding";
export { PAID_PLANS_ON_SALE } from "./paid-plans";

const envObject = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  /** Which deployable this process is; decides what is required (see above). */
  SHOKO_SERVICE: z.preprocess(emptyToUndefined, z.enum(services).optional()),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  DATABASE_URL: z.preprocess(emptyToUndefined, z.string().startsWith("postgres")),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(5),

  WEB_PUBLIC_URL: url.default("http://localhost:3100"),
  /**
   * L6: how many proxies append to X-Forwarded-For after the hop that saw the client.
   * 0: Cloud Run reached directly (Google appends the client address last); 1 behind one
   * load balancer. The rate limiter keys on that entry, never on client-supplied ones.
   */
  TRUSTED_PROXY_HOPS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(0).max(5).default(0),
  ),
  MCP_PUBLIC_URL: url.default("http://localhost:3101"),

  /** web: sessions and the JWKS private key. Required for web. */
  BETTER_AUTH_SECRET: z.preprocess(
    emptyToUndefined,
    z.string().min(32, "must be at least 32 characters (openssl rand -base64 32)").optional(),
  ),
  /**
   * Pepper for HMAC-hashing `shk_` API keys. Optional: when unset it is derived from
   * BETTER_AUTH_SECRET (HKDF), so rotating that secret then invalidates every key.
   */
  API_KEY_PEPPER: z.preprocess(emptyToUndefined, z.string().min(32).optional()),
  /** Extra origins allowed to call POST /mcp from a browser (comma-separated). */
  MCP_ALLOWED_ORIGINS: optionalString,
  /**
   * Second security review N11: hosts whose Client ID Metadata Documents may name the
   * application on the consent page ("Allow Claude Code from claude.ai"); any other host
   * is shown as "an application from <host>". Comma-separated host names, exact match.
   */
  OAUTH_KNOWN_PUBLISHERS: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .default(DEFAULT_KNOWN_PUBLISHERS.join(","))
      .transform((v) =>
        v
          .split(",")
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
      )
      .pipe(
        z.array(
          z
            .string()
            .regex(
              /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/,
              "must be host names without scheme, port or path (claude.ai,chatgpt.com)",
            ),
        ),
      ),
  ),

  TURBOPUFFER_API_KEY: optionalString,
  TURBOPUFFER_REGION: z.preprocess(emptyToUndefined, z.string().default("gcp-us-central1")),
  /**
   * I5: prefix of every library namespace. Production uses `lib_` (D12); every other
   * environment defaults to `dev_lib_` and may not use `lib_`, so a dev or test run can
   * never read, overwrite or clean up production's namespaces even with the same key.
   */
  TURBOPUFFER_NAMESPACE_PREFIX: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[a-z][a-z0-9_-]{0,30}$/, "lowercase letters, digits, _ and -, at most 31")
      .optional(),
  ),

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
  /** H2: optional separate queue for free-plan syncs (falls back to TASKS_QUEUE). */
  TASKS_QUEUE_FREE: optionalString,
  /**
   * H2: global daily budget of bytes embedded for free-plan libraries, all accounts
   * together. When it is used up, free syncs pause until the next UTC day.
   */
  FREE_DAILY_EMBED_BYTES: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(200_000_000),
  ),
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
   * D24, D25: the Shoko GitHub App (https://github.com/apps/stillshoko), the only way
   * GitHub repositories are read. Everything is optional: without the app, GitHub
   * libraries cannot be added or synced.
   * - GITHUB_APP_SLUG (web): the install URL `https://github.com/apps/<slug>/installations/new`.
   * - GITHUB_APP_CLIENT_ID (web: user authorization; worker: the JWT issuer). Public.
   * - GITHUB_APP_CLIENT_SECRET (web only): exchanges the user authorization code.
   * - GITHUB_APP_WEBHOOK_SECRET (web only): verifies `X-Hub-Signature-256`.
   * - GITHUB_APP_ID (worker): checked against every installation GitHub returns.
   * - GITHUB_APP_PRIVATE_KEY (worker only): the PEM (or the PEM base64-encoded); locally
   *   GITHUB_APP_PRIVATE_KEY_FILE may name a file holding it instead.
   */
  GITHUB_APP_SLUG: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,99}$/, "the app's slug, as in github.com/apps/<slug>")
      .default("stillshoko"),
  ),
  GITHUB_APP_ID: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
  GITHUB_APP_CLIENT_ID: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,100}$/, "the app's client ID (Iv23...)")
      .optional(),
  ),
  // Trimmed: a secret pasted into a file often ends with a newline, which GitHub would refuse.
  GITHUB_APP_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  GITHUB_APP_WEBHOOK_SECRET: z.preprocess(emptyToUndefined, z.string().trim().min(20).optional()),
  GITHUB_APP_PRIVATE_KEY: optionalString,
  GITHUB_APP_PRIVATE_KEY_FILE: optionalString,

  /**
   * D25, issue #30: the fake OAuth provider that proves the generic connection flow in the
   * local stack and in tests (`@shoko/connectors/testing`). All three or none; refused with
   * NODE_ENV=production, and the URL must be on localhost. Real providers add their own
   * `<PROVIDER>_OAUTH_CLIENT_ID` and `<PROVIDER>_OAUTH_CLIENT_SECRET` with their connector
   * issue (#32 to #35). Web (code exchange) and the worker (refresh, revocation) read
   * them; mcp never does.
   */
  FAKE_OAUTH_URL: optionalUrl,
  FAKE_OAUTH_CLIENT_ID: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,100}$/)
      .optional(),
  ),
  FAKE_OAUTH_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().trim().min(16).optional()),

  /**
   * Issue #35: Shoko's OAuth application at Linear (D25). The client id and secret together
   * or neither: without them Linear is not offered and its libraries' syncs fail with "not
   * set up" (they ship off; kb/infra.md, "Linear"). Web exchanges the code and the worker
   * refreshes and revokes, so both read them. LINEAR_WEBHOOK_SIGNING_SECRET (web only)
   * verifies Linear's "OAuthApp revoked" webhook; without it that route answers 404 and a
   * withdrawn authorization is found at the next sync instead. The endpoints are constants
   * in code, never configuration.
   */
  LINEAR_OAUTH_CLIENT_ID: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{1,100}$/, "the Linear application's client ID")
      .optional(),
  ),
  // Trimmed: a secret pasted into a file often ends with a newline.
  LINEAR_OAUTH_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().trim().min(16).optional()),
  LINEAR_WEBHOOK_SIGNING_SECRET: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(16).optional(),
  ),

  /**
   * Issue #62: sign in and sign up with Google (Better Auth's Google provider). Both or
   * neither; without them the sign-in pages show no Google button and nothing else changes.
   * Only web reads them. FAKE_GOOGLE_URL points the provider at the fake Google of the local
   * stack and of tests (`@shoko/auth/testing`): refused with NODE_ENV=production, and it
   * must be on localhost.
   */
  GOOGLE_CLIENT_ID: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
  GOOGLE_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
  FAKE_GOOGLE_URL: optionalUrl,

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
  STRIPE_AUTOMATIC_TAX: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).default("false")),
  /**
   * Security review N9: with NODE_ENV=production a Stripe test key (`sk_test_`, `rk_test_`)
   * is refused, so a production deployment cannot take "payments" that never happen. Set
   * to 1 only for a production build that must run against Stripe test mode (a staging
   * copy). Unset in production.
   */
  STRIPE_ALLOW_TEST_KEYS_IN_PRODUCTION: z.preprocess(
    emptyToUndefined,
    z.enum(["0", "1"]).optional(),
  ),

  /** Cloudflare origin lock (hosting doc 4.4). When set, requests without it are rejected. */
  EDGE_SECRET: optionalString,

  /**
   * D31, issue #259: the PostHog project (EU Cloud) that counts visits, as PostHog's project
   * token (`phc_...`). Public by PostHog's design: the browser sends it with every event, so
   * it is a plain variable, not a secret. Unset: web loads no analytics code, sends nothing
   * and its forwarding path answers 404. Only web reads it.
   */
  POSTHOG_PROJECT_KEY: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .regex(/^phc_[A-Za-z0-9]{10,100}$/, "must be a PostHog project token (phc_...)")
      .optional(),
  ),
});

/** Read by every service. */
const COMMON_ENV = [
  "NODE_ENV",
  "SHOKO_SERVICE",
  "LOG_LEVEL",
  "DATABASE_URL",
  "DATABASE_POOL_MAX",
] as const;

/**
 * Every variable each service reads, and nothing else. With a service set (each image sets
 * `SHOKO_SERVICE`), variables outside its list are ignored, so a service behaves locally
 * exactly as it does in production, where infra/services.tf mounts only these. Without a
 * service (local development, scripts, tests) every variable is read.
 *
 * STRIPE_PUBLISHABLE_KEY belongs to no service: Checkout and the portal are redirects, so
 * only the setup script (`pnpm stripe:setup`) reads it.
 */
export const SERVICE_ENV: Record<Service, readonly (keyof z.input<typeof envObject>)[]> = {
  web: [
    ...COMMON_ENV,
    "WEB_PUBLIC_URL",
    "MCP_PUBLIC_URL",
    "TRUSTED_PROXY_HOPS",
    "OAUTH_KNOWN_PUBLISHERS",
    "BETTER_AUTH_SECRET",
    "API_KEY_PEPPER",
    // Recorded on each new library (D13); web never calls the provider.
    "EMBEDDING_PROVIDER",
    "VOYAGE_MODEL",
    "VERTEX_MODEL",
    "TOKEN_ENCRYPTION_KEY",
    "TOKEN_ENCRYPTION_KEY_ID",
    "WORKER_URL",
    "WORKER_SHARED_SECRET",
    "GCP_PROJECT_ID",
    "TASKS_LOCATION",
    "TASKS_QUEUE",
    "TASKS_QUEUE_FREE",
    "TASKS_INVOKER_SA",
    // D24: the user authorization half of the GitHub App. Never the private key: web
    // cannot mint installation tokens (kb/decisions.md D24).
    "GITHUB_APP_SLUG",
    "GITHUB_APP_CLIENT_ID",
    "GITHUB_APP_CLIENT_SECRET",
    "GITHUB_APP_WEBHOOK_SECRET",
    // D25: connection providers. Web exchanges the authorization code.
    "FAKE_OAUTH_URL",
    "FAKE_OAUTH_CLIENT_ID",
    "FAKE_OAUTH_CLIENT_SECRET",
    // Issue #35: Linear. Web also verifies its revocation webhook.
    "LINEAR_OAUTH_CLIENT_ID",
    "LINEAR_OAUTH_CLIENT_SECRET",
    "LINEAR_WEBHOOK_SIGNING_SECRET",
    // Issue #62: sign-in with Google. Web is the only OAuth client of Google.
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "FAKE_GOOGLE_URL",
    "RESEND_API_KEY",
    "EMAIL_FROM",
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "STRIPE_PRICE_ID",
    "STRIPE_METER_EVENT_NAME",
    "STRIPE_PORTAL_CONFIGURATION_ID",
    "STRIPE_AUTOMATIC_TAX",
    "STRIPE_ALLOW_TEST_KEYS_IN_PRODUCTION",
    // D31: page views in the browser, forwarded by web to PostHog (issue #259).
    "POSTHOG_PROJECT_KEY",
  ],
  mcp: [
    ...COMMON_ENV,
    "WEB_PUBLIC_URL",
    "MCP_PUBLIC_URL",
    "MCP_ALLOWED_ORIGINS",
    "API_KEY_PEPPER",
    "TURBOPUFFER_API_KEY",
    "TURBOPUFFER_REGION",
    "TURBOPUFFER_NAMESPACE_PREFIX",
    "EMBEDDING_PROVIDER",
    "VOYAGE_API_KEY",
    "VOYAGE_MODEL",
    "VERTEX_PROJECT",
    "VERTEX_LOCATION",
    "VERTEX_MODEL",
    "EDGE_SECRET",
  ],
  worker: [
    ...COMMON_ENV,
    "TURBOPUFFER_API_KEY",
    "TURBOPUFFER_REGION",
    "TURBOPUFFER_NAMESPACE_PREFIX",
    "EMBEDDING_PROVIDER",
    "VOYAGE_API_KEY",
    "VOYAGE_MODEL",
    "VOYAGE_REQUESTS_PER_MINUTE",
    "VOYAGE_TOKENS_PER_MINUTE",
    "VERTEX_PROJECT",
    "VERTEX_LOCATION",
    "VERTEX_MODEL",
    "TOKEN_ENCRYPTION_KEY",
    "TOKEN_ENCRYPTION_KEY_ID",
    "WORKER_URL",
    "WORKER_SHARED_SECRET",
    "WORKER_OIDC_AUDIENCE",
    "GCP_PROJECT_ID",
    "TASKS_LOCATION",
    "TASKS_QUEUE",
    "TASKS_QUEUE_FREE",
    "TASKS_INVOKER_SA",
    "FREE_DAILY_EMBED_BYTES",
    "SYNC_SLICE_SECONDS",
    // D24: installation tokens are minted only here.
    "GITHUB_APP_ID",
    "GITHUB_APP_CLIENT_ID",
    "GITHUB_APP_PRIVATE_KEY",
    "GITHUB_APP_PRIVATE_KEY_FILE",
    // D25: connection providers. The worker refreshes and revokes.
    "FAKE_OAUTH_URL",
    "FAKE_OAUTH_CLIENT_ID",
    "FAKE_OAUTH_CLIENT_SECRET",
    "LINEAR_OAUTH_CLIENT_ID",
    "LINEAR_OAUTH_CLIENT_SECRET",
    // Daily usage to the Stripe meter (D18).
    "STRIPE_SECRET_KEY",
    "STRIPE_METER_EVENT_NAME",
    "STRIPE_ALLOW_TEST_KEYS_IN_PRODUCTION",
    // Issue #277: the spending-limit email to owners, with its link to Settings, Billing.
    // Optional: without RESEND_API_KEY the worker sends none. WEB_PUBLIC_URL also keeps the
    // console fallback (which prints whole messages) off in production.
    "RESEND_API_KEY",
    "EMAIL_FROM",
    "WEB_PUBLIC_URL",
  ],
};

/** Plain-http loopback (a local production build or image), where email may go to the console. */
export function isLoopbackHttpUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

/** Any URL on this machine (the fake OAuth provider of the local stack). */
function isLoopbackUrl(value: string | undefined): boolean {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value ?? "").hostname);
  } catch {
    return false;
  }
}

/**
 * What each service needs. `all` (no service given) is the union. Everything else in
 * the schema is optional or has a default for every service.
 *
 * - web: BETTER_AUTH_SECRET (Better Auth); TOKEN_ENCRYPTION_KEY in production (encrypts
 *   pasted source tokens); a way to reach the worker (Cloud Tasks, or the shared secret);
 *   RESEND_API_KEY in production (email verification, password reset and invitations
 *   cannot work without it), except on a plain-http loopback URL (local production builds,
 *   where email goes to the console). It records the embedding provider and model per
 *   library but never calls them.
 * - mcp: API_KEY_PEPPER to check `shk_` keys (without a service, BETTER_AUTH_SECRET may
 *   stand in for it); the embedding provider's key for query vectors. It never decrypts
 *   source tokens.
 * - worker: TOKEN_ENCRYPTION_KEY in production (decrypts source tokens); the embedding
 *   provider's key; Cloud Tasks or the shared secret (continuations, deletions, and
 *   authenticating direct calls locally). It never touches sessions or API keys. Email
 *   (RESEND_API_KEY) is optional: without it the spending-limit email is off (issue #277).
 */
type Requirement = "authSecret" | "pepper" | "encryptionKey" | "embeddingKey" | "jobs" | "email";
const requirements: Record<Service | "all", Requirement[]> = {
  web: ["authSecret", "encryptionKey", "jobs", "email"],
  mcp: ["pepper", "embeddingKey"],
  worker: ["encryptionKey", "embeddingKey", "jobs"],
  all: ["authSecret", "pepper", "encryptionKey", "embeddingKey", "jobs", "email"],
};

function envSchemaFor(forced?: Service) {
  return envObject.superRefine(
    (env, ctx) => {
      const service = forced ?? env.SHOKO_SERVICE ?? "all";
      const needs = new Set(requirements[service]);
      const label = service === "all" ? "" : ` (${service})`;
      const issue = (path: string, message: string) =>
        ctx.addIssue({ code: "custom", path: [path], message: `${message}${label}` });

      if (needs.has("authSecret") && !env.BETTER_AUTH_SECRET)
        issue("BETTER_AUTH_SECRET", "required");
      if (needs.has("pepper") && !env.API_KEY_PEPPER && !env.BETTER_AUTH_SECRET)
        issue("API_KEY_PEPPER", "required (or BETTER_AUTH_SECRET to derive it)");
      if (needs.has("embeddingKey")) {
        if (env.EMBEDDING_PROVIDER === "voyage" && !env.VOYAGE_API_KEY)
          issue("VOYAGE_API_KEY", "required when EMBEDDING_PROVIDER=voyage");
        if (env.EMBEDDING_PROVIDER === "vertex" && !env.VERTEX_PROJECT)
          issue("VERTEX_PROJECT", "required when EMBEDDING_PROVIDER=vertex");
      }
      if (env.NODE_ENV === "production") {
        if (env.EMBEDDING_PROVIDER === "fake")
          issue("EMBEDDING_PROVIDER", "fake is not allowed in production");
        if (needs.has("encryptionKey") && !env.TOKEN_ENCRYPTION_KEY)
          issue("TOKEN_ENCRYPTION_KEY", "required in production");
        if (needs.has("email") && !env.RESEND_API_KEY && !isLoopbackHttpUrl(env.WEB_PUBLIC_URL))
          issue(
            "RESEND_API_KEY",
            "required in production: sign-up needs email verification, so web refuses to start without email",
          );
      }
      // N3: one person's allowance must leave room for others in the unreserved part of
      // the budget, so no single person can pause free indexing for everyone.
      if (env.FREE_DAILY_EMBED_BYTES <= FREE_PERSON_DAILY_EMBED_BYTES + FREE_EMBED_RESERVE_BYTES)
        issue(
          "FREE_DAILY_EMBED_BYTES",
          `must be more than ${FREE_PERSON_DAILY_EMBED_BYTES + FREE_EMBED_RESERVE_BYTES} (one person's daily allowance plus the reserve for first syncs)`,
        );
      if (env.NODE_ENV !== "production" && env.TURBOPUFFER_NAMESPACE_PREFIX === "lib_")
        issue(
          "TURBOPUFFER_NAMESPACE_PREFIX",
          "lib_ is production's prefix; use another one outside production (default dev_lib_)",
        );
      if (env.NODE_ENV !== "production" && isLiveStripeKey(env.STRIPE_SECRET_KEY))
        issue("STRIPE_SECRET_KEY", "a live Stripe key is only accepted with NODE_ENV=production");
      if (
        env.NODE_ENV === "production" &&
        isTestStripeKey(env.STRIPE_SECRET_KEY) &&
        env.STRIPE_ALLOW_TEST_KEYS_IN_PRODUCTION !== "1"
      )
        issue(
          "STRIPE_SECRET_KEY",
          "a Stripe test key is refused with NODE_ENV=production (set STRIPE_ALLOW_TEST_KEYS_IN_PRODUCTION=1 only for a staging copy)",
        );
      const fake = [env.FAKE_OAUTH_URL, env.FAKE_OAUTH_CLIENT_ID, env.FAKE_OAUTH_CLIENT_SECRET];
      if (fake.some(Boolean)) {
        if (env.NODE_ENV === "production")
          issue("FAKE_OAUTH_URL", "the fake OAuth provider is not allowed in production");
        else if (!fake.every(Boolean))
          issue(
            "FAKE_OAUTH_URL",
            "the fake OAuth provider needs FAKE_OAUTH_URL, FAKE_OAUTH_CLIENT_ID and FAKE_OAUTH_CLIENT_SECRET together",
          );
        else if (!isLoopbackUrl(env.FAKE_OAUTH_URL))
          issue("FAKE_OAUTH_URL", "must be on localhost");
      }
      if (Boolean(env.LINEAR_OAUTH_CLIENT_ID) !== Boolean(env.LINEAR_OAUTH_CLIENT_SECRET))
        issue(
          "LINEAR_OAUTH_CLIENT_ID",
          "Linear needs LINEAR_OAUTH_CLIENT_ID and LINEAR_OAUTH_CLIENT_SECRET together",
        );
      if (env.LINEAR_WEBHOOK_SIGNING_SECRET && !env.LINEAR_OAUTH_CLIENT_ID)
        issue(
          "LINEAR_WEBHOOK_SIGNING_SECRET",
          "the Linear webhook secret needs LINEAR_OAUTH_CLIENT_ID and LINEAR_OAUTH_CLIENT_SECRET too",
        );
      if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET))
        issue(
          "GOOGLE_CLIENT_ID",
          "sign-in with Google needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET together",
        );
      if (env.FAKE_GOOGLE_URL) {
        if (env.NODE_ENV === "production")
          issue("FAKE_GOOGLE_URL", "the fake Google is not allowed in production");
        else if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET)
          issue(
            "FAKE_GOOGLE_URL",
            "the fake Google needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET too",
          );
        else if (!isLoopbackUrl(env.FAKE_GOOGLE_URL))
          issue("FAKE_GOOGLE_URL", "must be on localhost");
      }
      const tasks = [env.TASKS_QUEUE, env.TASKS_INVOKER_SA];
      if (tasks.some(Boolean) && !(tasks.every(Boolean) && env.GCP_PROJECT_ID)) {
        issue(
          "TASKS_QUEUE",
          "Cloud Tasks needs GCP_PROJECT_ID, TASKS_QUEUE and TASKS_INVOKER_SA together",
        );
      }
      if (
        needs.has("jobs") &&
        !(tasks.every(Boolean) && env.GCP_PROJECT_ID) &&
        !env.WORKER_SHARED_SECRET
      ) {
        issue(
          env.NODE_ENV === "production" ? "TASKS_QUEUE" : "WORKER_SHARED_SECRET",
          "TASKS_QUEUE (Cloud Tasks) or WORKER_SHARED_SECRET (direct calls) is required",
        );
      }
      // Run even when other values failed, so one error lists everything that is missing.
    },
    { when: () => true },
  );
}

export type Env = z.output<typeof envObject>;

export interface Config {
  env: Env["NODE_ENV"];
  isProduction: boolean;
  logLevel: Env["LOG_LEVEL"];
  database: { url: string; poolMax: number };
  web: {
    publicUrl: string;
    /** Entries after the client address in X-Forwarded-For (L6). */
    trustedProxyHops: number;
  };
  /**
   * D31, issue #259: the PostHog project that counts visits; null when not configured, and
   * then nothing is loaded or sent (@shoko/config/analytics).
   */
  analytics: { projectKey: string } | null;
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
    /** OAUTH_KNOWN_PUBLISHERS: CIMD hosts whose client names the consent page trusts (N11). */
    knownPublishers: string[];
  };
  turbopuffer: {
    apiKey: string;
    region: string;
    /** Library namespaces are `<prefix><libraryId>`: `lib_` in production (I5). */
    namespacePrefix: string;
  } | null;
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
  /**
   * D24: the Shoko GitHub App. Each half is null when its values are not configured for
   * this service: `user` (web: install and user authorization), `app` (worker: installation
   * tokens), `webhookSecret` (web).
   */
  githubApp: {
    slug: string;
    user: { clientId: string; clientSecret: string } | null;
    app: {
      clientId: string;
      appId: number | null;
      /** PEM. A getter: read (and, for a file, loaded) only when a token is minted. */
      readonly privateKey: string;
    } | null;
    webhookSecret: string | null;
  };
  /**
   * D25: OAuth clients of the connection providers this service is configured for, by
   * provider id (`connectionProviders` in @shoko/connectors builds the descriptors); null
   * when not configured. `fake` is the local stack's and the tests' only.
   */
  connections: {
    fake: { baseUrl: string; clientId: string; clientSecret: string } | null;
    /** Issue #35. `webhookSecret` is web's only (null on the worker). */
    linear: { clientId: string; clientSecret: string; webhookSecret: string | null } | null;
  };
  /**
   * Issue #62: the OAuth client for sign-in with Google; null when not configured (no
   * button, no provider). `fakeUrl` is the local fake Google's base URL, never set in
   * production.
   */
  google: { clientId: string; clientSecret: string; fakeUrl: string | null } | null;
  cloudTasks: {
    project: string;
    location: string;
    queue: string;
    /** Queue for free-plan syncs (TASKS_QUEUE_FREE), or null to use `queue`. */
    freeQueue?: string | null;
    serviceAccount: string;
  } | null;
  /** H2: bytes free-plan libraries may embed per UTC day, all accounts together. */
  freeDailyEmbedBytes: number;
  email: { resendApiKey: string; from: string } | null;
  /**
   * No email provider, and email may be written to the log instead (development, tests, or
   * a production build on a plain-http loopback URL). False in a real deployment: there,
   * sending without a provider is an error (web does not start without one).
   */
  emailConsoleFallback: boolean;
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
    /** Issue #350: paid plans can be bought (`PAID_PLANS_ON_SALE`); see `checkoutOpen`. */
    onSale: boolean;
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
 * Anything that is not a live key counts as a test key, so a malformed key cannot slip
 * past the production check (N9).
 */
function isTestStripeKey(key: string | undefined): boolean {
  return Boolean(key?.trim()) && !isLiveStripeKey(key);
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

/**
 * A new paid plan can be bought: billing is configured and paid plans are on sale
 * (`PAID_PLANS_ON_SALE`, issue #350). Only starting one asks this; an existing subscription
 * (webhook, portal, usage, cancelling, deleting) needs `billingAvailable` alone.
 */
export function checkoutOpen(config: Pick<Config, "stripe">): boolean {
  return billingAvailable(config) && Boolean(config.stripe?.onSale);
}

/** `checkoutOpen` from raw environment variables, for public pages. Never throws. */
export function checkoutOpenFromEnv(
  source: Record<string, string | undefined> = process.env,
  onSale: boolean = PAID_PLANS_ON_SALE,
): boolean {
  return onSale && billingAvailableFromEnv(source);
}

/** Keep only the variables the service reads (SERVICE_ENV); everything without a service. */
function onlyServiceEnv(
  env: Record<string, string | undefined>,
  forced?: Service,
): Record<string, string | undefined> {
  const raw = forced ?? env.SHOKO_SERVICE?.trim();
  if (!raw || !(services as readonly string[]).includes(raw)) return env;
  const keep = new Set<string>(SERVICE_ENV[raw as Service]);
  return Object.fromEntries(Object.entries(env).filter(([k]) => keep.has(k)));
}

/**
 * The GitHub App's private key: a PEM in the variable (Secret Manager in production), the
 * same PEM base64-encoded (one line, for env files), or a file named by
 * GITHUB_APP_PRIVATE_KEY_FILE (local development). Never logged.
 */
function readPrivateKey(value: string | undefined, file: string | undefined): string {
  const raw = value ?? readFileSync(file!, "utf8");
  const text = raw.includes("-----BEGIN") ? raw : Buffer.from(raw, "base64").toString("utf8");
  if (!text.includes("-----BEGIN") || !text.includes("PRIVATE KEY-----")) {
    throw new ConfigError(["GITHUB_APP_PRIVATE_KEY: not a PEM private key"]);
  }
  return text.replace(/\\n/g, "\n");
}

/** HKDF-derived pepper, used when API_KEY_PEPPER is not set. */
function derivePepper(secret: string): string {
  return Buffer.from(hkdfSync("sha256", secret, "shoko", "shoko-api-key-pepper-v1", 32)).toString(
    "base64",
  );
}

/** A value this service was not configured with: reading it is a bug, so it throws. */
function notConfigured(variable: string, service: string): never {
  throw new ConfigError([`${variable}: not configured for the ${service} service`]);
}

export interface ParseConfigOptions {
  /** Overrides SHOKO_SERVICE. */
  service?: Service;
}

export function parseConfig(
  source: Record<string, string | undefined>,
  options: ParseConfigOptions = {},
): Config {
  const parsed = envSchemaFor(options.service).safeParse(
    onlyServiceEnv(applyAliases(source), options.service),
  );
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    );
  }
  const e = parsed.data;
  const service = options.service ?? e.SHOKO_SERVICE ?? "all";

  const embedding: Config["embedding"] =
    e.EMBEDDING_PROVIDER === "voyage"
      ? {
          provider: "voyage",
          get apiKey(): string {
            return e.VOYAGE_API_KEY ?? notConfigured("VOYAGE_API_KEY", service);
          },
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
    web: { publicUrl: e.WEB_PUBLIC_URL, trustedProxyHops: e.TRUSTED_PROXY_HOPS },
    analytics: e.POSTHOG_PROJECT_KEY ? { projectKey: e.POSTHOG_PROJECT_KEY } : null,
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
      get secret(): string {
        return e.BETTER_AUTH_SECRET ?? notConfigured("BETTER_AUTH_SECRET", service);
      },
      issuer: e.WEB_PUBLIC_URL,
      get apiKeyPepper(): string {
        if (e.API_KEY_PEPPER) return e.API_KEY_PEPPER;
        if (e.BETTER_AUTH_SECRET) return derivePepper(e.BETTER_AUTH_SECRET);
        return notConfigured("API_KEY_PEPPER", service);
      },
      knownPublishers: e.OAUTH_KNOWN_PUBLISHERS,
    },
    turbopuffer: e.TURBOPUFFER_API_KEY
      ? {
          apiKey: e.TURBOPUFFER_API_KEY,
          region: e.TURBOPUFFER_REGION,
          namespacePrefix:
            e.TURBOPUFFER_NAMESPACE_PREFIX ?? (e.NODE_ENV === "production" ? "lib_" : "dev_lib_"),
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
    githubApp: {
      slug: e.GITHUB_APP_SLUG,
      user:
        e.GITHUB_APP_CLIENT_ID && e.GITHUB_APP_CLIENT_SECRET
          ? { clientId: e.GITHUB_APP_CLIENT_ID, clientSecret: e.GITHUB_APP_CLIENT_SECRET }
          : null,
      app:
        e.GITHUB_APP_CLIENT_ID && (e.GITHUB_APP_PRIVATE_KEY || e.GITHUB_APP_PRIVATE_KEY_FILE)
          ? {
              clientId: e.GITHUB_APP_CLIENT_ID,
              appId: e.GITHUB_APP_ID ?? null,
              get privateKey(): string {
                return readPrivateKey(e.GITHUB_APP_PRIVATE_KEY, e.GITHUB_APP_PRIVATE_KEY_FILE);
              },
            }
          : null,
      webhookSecret: e.GITHUB_APP_WEBHOOK_SECRET ?? null,
    },
    connections: {
      fake:
        e.FAKE_OAUTH_URL && e.FAKE_OAUTH_CLIENT_ID && e.FAKE_OAUTH_CLIENT_SECRET
          ? {
              baseUrl: e.FAKE_OAUTH_URL,
              clientId: e.FAKE_OAUTH_CLIENT_ID,
              clientSecret: e.FAKE_OAUTH_CLIENT_SECRET,
            }
          : null,
      linear:
        e.LINEAR_OAUTH_CLIENT_ID && e.LINEAR_OAUTH_CLIENT_SECRET
          ? {
              clientId: e.LINEAR_OAUTH_CLIENT_ID,
              clientSecret: e.LINEAR_OAUTH_CLIENT_SECRET,
              webhookSecret: e.LINEAR_WEBHOOK_SIGNING_SECRET ?? null,
            }
          : null,
    },
    google:
      e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET
        ? {
            clientId: e.GOOGLE_CLIENT_ID,
            clientSecret: e.GOOGLE_CLIENT_SECRET,
            fakeUrl: e.FAKE_GOOGLE_URL ?? null,
          }
        : null,
    cloudTasks:
      e.GCP_PROJECT_ID && e.TASKS_QUEUE && e.TASKS_INVOKER_SA
        ? {
            project: e.GCP_PROJECT_ID,
            location: e.TASKS_LOCATION,
            queue: e.TASKS_QUEUE,
            ...(e.TASKS_QUEUE_FREE ? { freeQueue: e.TASKS_QUEUE_FREE } : {}),
            serviceAccount: e.TASKS_INVOKER_SA,
          }
        : null,
    email: e.RESEND_API_KEY ? { resendApiKey: e.RESEND_API_KEY, from: e.EMAIL_FROM } : null,
    emailConsoleFallback:
      !e.RESEND_API_KEY && (e.NODE_ENV !== "production" || isLoopbackHttpUrl(e.WEB_PUBLIC_URL)),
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
          onSale: PAID_PLANS_ON_SALE,
        }
      : null,
    edgeSecret: e.EDGE_SECRET ?? null,
    freeDailyEmbedBytes: e.FREE_DAILY_EMBED_BYTES,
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
