import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ConfigError,
  DEFAULT_KNOWN_PUBLISHERS,
  PAID_PLANS_ON_SALE,
  billingAvailable,
  billingAvailableFromEnv,
  checkoutOpen,
  checkoutOpenFromEnv,
  loadLocalEnvFiles,
  parseConfig,
} from "../src/index";

const base = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  BETTER_AUTH_SECRET: "x".repeat(40),
  WORKER_SHARED_SECRET: "y".repeat(20),
};

describe("parseConfig", () => {
  it("applies defaults and leaves optional integrations off", () => {
    const c = parseConfig(base);
    expect(c.web.publicUrl).toBe("http://localhost:3100");
    expect(c.mcp.resource).toBe("http://localhost:3101/mcp");
    expect(c.auth.issuer).toBe("http://localhost:3100");
    expect(c.embedding.provider).toBe("fake");
    expect(c.email).toBeNull();
    expect(c.stripe).toBeNull();
    expect(c.turbopuffer).toBeNull();
    expect(c.cloudTasks).toBeNull();
    expect(c.auth.apiKeyPepper).toHaveLength(44);
  });

  it("defaults the sync slice budget and reads it when set", () => {
    const d = parseConfig({ ...base, SYNC_SLICE_SECONDS: "" });
    expect(d.worker.sliceBudgetMs).toBe(900_000);
    const c = parseConfig({ ...base, SYNC_SLICE_SECONDS: "120" });
    expect(c.worker.sliceBudgetMs).toBe(120_000);
    expect(() => parseConfig({ ...base, SYNC_SLICE_SECONDS: "5" })).toThrow(ConfigError);
  });

  it("leaves the GitHub App off until its values are set, and reads the key lazily (D24)", () => {
    const off = parseConfig(base);
    expect(off.githubApp).toEqual({
      slug: "stillshoko",
      user: null,
      app: null,
      webhookSecret: null,
    });
    const pem = "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n";
    const dir = mkdtempSync(join(tmpdir(), "shoko-gh-"));
    writeFileSync(join(dir, "key.pem"), pem);
    const fromFile = parseConfig({
      ...base,
      GITHUB_APP_CLIENT_ID: "Iv23liX",
      GITHUB_APP_PRIVATE_KEY_FILE: join(dir, "key.pem"),
    });
    expect(fromFile.githubApp.app!.privateKey).toBe(pem);
    const escaped = parseConfig({
      ...base,
      GITHUB_APP_CLIENT_ID: "Iv23liX",
      GITHUB_APP_PRIVATE_KEY: pem.replace(/\n/g, "\\n"),
    });
    expect(escaped.githubApp.app!.privateKey).toBe(pem);
    const b64 = parseConfig({
      ...base,
      GITHUB_APP_CLIENT_ID: "Iv23liX",
      GITHUB_APP_PRIVATE_KEY: Buffer.from(pem).toString("base64"),
    });
    expect(b64.githubApp.app!.privateKey).toBe(pem);
    const bad = parseConfig({
      ...base,
      GITHUB_APP_CLIENT_ID: "Iv23liX",
      GITHUB_APP_PRIVATE_KEY: "nope",
    });
    expect(() => bad.githubApp.app!.privateKey).toThrow(/not a PEM/);
    expect(() => parseConfig({ ...base, GITHUB_APP_SLUG: "Bad Slug" })).toThrow(/GITHUB_APP_SLUG/);
  });

  it("defaults the known OAuth publishers and reads a comma-separated list of hosts (N11)", () => {
    const d = parseConfig({ ...base, OAUTH_KNOWN_PUBLISHERS: "" });
    expect(d.auth.knownPublishers).toEqual([
      "claude.ai",
      "chatgpt.com",
      "openai.com",
      "vscode.dev",
      "cursor.com",
    ]);
    expect(d.auth.knownPublishers).toEqual([...DEFAULT_KNOWN_PUBLISHERS]);
    const c = parseConfig({ ...base, OAUTH_KNOWN_PUBLISHERS: " Claude.ai, docs.example.org ,," });
    expect(c.auth.knownPublishers).toEqual(["claude.ai", "docs.example.org"]);
    for (const bad of ["https://claude.ai", "claude.ai:443", "claude.ai/x", "localhost", "*.ai"]) {
      expect(() => parseConfig({ ...base, OAUTH_KNOWN_PUBLISHERS: bad }), bad).toThrow(
        /OAUTH_KNOWN_PUBLISHERS/,
      );
    }
    // mcp and the worker do not read it (they get the default and never use it).
    expect(
      parseConfig(
        { ...base, API_KEY_PEPPER: "p".repeat(40), OAUTH_KNOWN_PUBLISHERS: "docs.example.org" },
        { service: "mcp" },
      ).auth.knownPublishers,
    ).toEqual([...DEFAULT_KNOWN_PUBLISHERS]);
  });

  it("strips trailing slashes from public URLs and builds the resource from the MCP URL", () => {
    const c = parseConfig({
      ...base,
      MCP_PUBLIC_URL: "https://mcp.stillshoko.com/",
      WEB_PUBLIC_URL: "https://stillshoko.com/",
    });
    expect(c.mcp.resource).toBe("https://mcp.stillshoko.com/mcp");
    expect(c.auth.issuer).toBe("https://stillshoko.com");
  });

  it("reports every missing required value in one error", () => {
    try {
      parseConfig({});
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const msg = (e as ConfigError).message;
      expect(msg).toContain("DATABASE_URL");
      expect(msg).toContain("BETTER_AUTH_SECRET");
    }
  });

  it("accepts the owner's alias names, canonical names win", () => {
    const c = parseConfig({
      ...base,
      STRIPE_SK: "sk_alias",
      STRIPE_PK: "pk_alias",
      VOYAGEAI_API_KEY: "va",
      EMBEDDING_PROVIDER: "voyage",
    });
    expect(c.stripe?.secretKey).toBe("sk_alias");
    expect(c.stripe?.publishableKey).toBe("pk_alias");
    expect(c.embedding).toMatchObject({
      provider: "voyage",
      apiKey: "va",
      requestsPerMinute: null,
      tokensPerMinute: null,
    });
    expect(
      parseConfig({
        ...base,
        VOYAGE_API_KEY: "va",
        EMBEDDING_PROVIDER: "voyage",
        VOYAGE_REQUESTS_PER_MINUTE: "3",
        VOYAGE_TOKENS_PER_MINUTE: "10000",
      }).embedding,
    ).toMatchObject({ requestsPerMinute: 3, tokensPerMinute: 10_000 });
    expect(() =>
      parseConfig({
        ...base,
        VOYAGE_API_KEY: "va",
        EMBEDDING_PROVIDER: "voyage",
        VOYAGE_TOKENS_PER_MINUTE: "10",
      }),
    ).toThrow(/VOYAGE_TOKENS_PER_MINUTE/);
    expect(
      parseConfig({ ...base, STRIPE_SECRET_KEY: "sk_canonical", STRIPE_SK: "sk_alias" }).stripe
        ?.secretKey,
    ).toBe("sk_canonical");
  });

  it("refuses fake embeddings and a missing encryption key in production", () => {
    expect(() => parseConfig({ ...base, NODE_ENV: "production" })).toThrow(
      /EMBEDDING_PROVIDER.*\n.*TOKEN_ENCRYPTION_KEY|TOKEN_ENCRYPTION_KEY/s,
    );
  });

  it("needs all Cloud Tasks settings together, and then no shared secret", () => {
    expect(() => parseConfig({ ...base, TASKS_QUEUE: "q" })).toThrow(/TASKS_QUEUE/);
    const { WORKER_SHARED_SECRET: _omit, ...noSecret } = base;
    const c = parseConfig({
      ...noSecret,
      GCP_PROJECT_ID: "p",
      TASKS_QUEUE: "q",
      TASKS_INVOKER_SA: "sa@p.iam.gserviceaccount.com",
    });
    expect(c.cloudTasks).toEqual({
      project: "p",
      location: "us-central1",
      queue: "q",
      serviceAccount: "sa@p.iam.gserviceaccount.com",
    });
    expect(c.worker.sharedSecret).toBeNull();
  });

  it("validates the token encryption key length", () => {
    expect(() =>
      parseConfig({ ...base, TOKEN_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") }),
    ).toThrow(/32 bytes/);
    const key = Buffer.alloc(32, 7).toString("base64");
    expect(parseConfig({ ...base, TOKEN_ENCRYPTION_KEY: key }).tokenEncryption?.key.length).toBe(
      32,
    );
  });
});

/**
 * Production as Terraform configures each service (infra/services.tf): the secrets each
 * one mounts and nothing more.
 */
describe("per-service configuration", () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  const prod = {
    NODE_ENV: "production",
    DATABASE_URL: "postgres://u:p@db.example/neondb",
    EMBEDDING_PROVIDER: "voyage",
    GCP_PROJECT_ID: "p",
    TASKS_QUEUE: "q",
    TASKS_INVOKER_SA: "sa@p.iam.gserviceaccount.com",
  };
  const web = {
    ...prod,
    BETTER_AUTH_SECRET: "x".repeat(40),
    API_KEY_PEPPER: "p".repeat(40),
    TOKEN_ENCRYPTION_KEY: key,
    RESEND_API_KEY: "re_test",
  };
  const mcp = {
    ...prod,
    API_KEY_PEPPER: "p".repeat(40),
    TURBOPUFFER_API_KEY: "tpuf_test",
    VOYAGE_API_KEY: "pa-test",
  };
  const worker = {
    ...prod,
    TOKEN_ENCRYPTION_KEY: key,
    TURBOPUFFER_API_KEY: "tpuf_test",
    VOYAGE_API_KEY: "pa-test",
  };

  it("starts web without the Voyage or turbopuffer keys", () => {
    const c = parseConfig(web, { service: "web" });
    expect(c.embedding).toMatchObject({ provider: "voyage", model: "voyage-4-lite" });
    expect(c.tokenEncryption?.key.length).toBe(32);
    expect(c.auth.apiKeyPepper).toBe("p".repeat(40));
    expect(c.turbopuffer).toBeNull();
  });

  it("starts mcp without the auth secret or the token encryption key", () => {
    const c = parseConfig(mcp, { service: "mcp" });
    expect(c.auth.apiKeyPepper).toBe("p".repeat(40));
    expect(c.tokenEncryption).toBeNull();
    expect(() => c.auth.secret).toThrow(/BETTER_AUTH_SECRET.*mcp/);
  });

  it("starts the worker without the auth secret or the API key pepper", () => {
    const c = parseConfig(worker, { service: "worker" });
    expect(c.tokenEncryption?.key.length).toBe(32);
    expect(c.embedding).toMatchObject({ provider: "voyage", apiKey: "pa-test" });
    expect(() => c.auth.apiKeyPepper).toThrow(/API_KEY_PEPPER.*worker/);
  });

  it("still requires what each service uses", () => {
    const { BETTER_AUTH_SECRET: _s, ...webNoSecret } = web;
    expect(() => parseConfig(webNoSecret, { service: "web" })).toThrow(/BETTER_AUTH_SECRET/);
    const { TOKEN_ENCRYPTION_KEY: _k, ...webNoKey } = web;
    expect(() => parseConfig(webNoKey, { service: "web" })).toThrow(/TOKEN_ENCRYPTION_KEY/);
    const { API_KEY_PEPPER: _p, ...mcpNoPepper } = mcp;
    expect(() => parseConfig(mcpNoPepper, { service: "mcp" })).toThrow(/API_KEY_PEPPER/);
    const { VOYAGE_API_KEY: _v, ...mcpNoVoyage } = mcp;
    expect(() => parseConfig(mcpNoVoyage, { service: "mcp" })).toThrow(/VOYAGE_API_KEY/);
    const { TOKEN_ENCRYPTION_KEY: _w, ...workerNoKey } = worker;
    expect(() => parseConfig(workerNoKey, { service: "worker" })).toThrow(/TOKEN_ENCRYPTION_KEY/);
    const { TASKS_QUEUE: _q, ...workerNoTasks } = worker;
    expect(() => parseConfig(workerNoTasks, { service: "worker" })).toThrow(/TASKS_QUEUE/);
  });

  it("reads the service from SHOKO_SERVICE (set by each image)", () => {
    expect(parseConfig({ ...mcp, SHOKO_SERVICE: "mcp" }).mcp.resource).toBe(
      "http://localhost:3101/mcp",
    );
    expect(() => parseConfig({ ...mcp, SHOKO_SERVICE: "nope" })).toThrow(/SHOKO_SERVICE/);
  });

  it("without a service, requires everything (local development, scripts)", () => {
    expect(() => parseConfig(mcp)).toThrow(/BETTER_AUTH_SECRET/);
  });
});

describe("loadLocalEnvFiles", () => {
  it("precedence: existing env > .env.local > .env; blanks in .env.local mask .env", () => {
    const root = mkdtempSync(join(tmpdir(), "shoko-env-"));
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages: []\n");
    writeFileSync(join(root, ".env"), "A=from-env\nB=from-env\nC=from-env\nMASKED=secret\n");
    writeFileSync(join(root, ".env.local"), "B=from-local\nC=from-local\nMASKED=\n");
    mkdirSync(join(root, "apps", "x"), { recursive: true });

    const target: Record<string, string | undefined> = { C: "from-process" };
    const used = loadLocalEnvFiles(join(root, "apps", "x"), target);

    expect(used.map((f) => f.slice(root.length))).toEqual(["/.env.local", "/.env"]);
    expect(target).toMatchObject({ A: "from-env", B: "from-local", C: "from-process", MASKED: "" });
    expect(parseConfig({ ...base, RESEND_API_KEY: target.MASKED }).email).toBeNull();
  });
});

describe("Stripe settings (D18)", () => {
  it("turns billing on only with the key, the price and the webhook secret", () => {
    const full = {
      ...base,
      STRIPE_SK: "sk_test_x",
      STRIPE_PRICE_ID: "price_x",
      STRIPE_WEBHOOK_SECRET: "whsec_x",
    };
    const c = parseConfig(full);
    expect(c.stripe).toMatchObject({
      secretKey: "sk_test_x",
      priceId: "price_x",
      meterEventName: "shoko_gb_days",
      portalConfigurationId: null,
      automaticTax: false,
      mode: "test",
    });
    expect(billingAvailable(c)).toBe(true);
    expect(billingAvailableFromEnv(full)).toBe(true);
    expect(billingAvailable(parseConfig({ ...full, STRIPE_WEBHOOK_SECRET: "" }))).toBe(false);
    expect(billingAvailableFromEnv({ ...full, STRIPE_PRICE_ID: " " })).toBe(false);
    expect(billingAvailableFromEnv({})).toBe(false);
    expect(parseConfig({ ...full, STRIPE_AUTOMATIC_TAX: "true" }).stripe?.automaticTax).toBe(true);
    expect(() => parseConfig({ ...full, STRIPE_AUTOMATIC_TAX: "yes" })).toThrow(
      /STRIPE_AUTOMATIC_TAX/,
    );
  });

  it("opens Checkout only while paid plans are on sale (#350), and keeps billing on", () => {
    const full = {
      ...base,
      STRIPE_SK: "sk_test_x",
      STRIPE_PRICE_ID: "price_x",
      STRIPE_WEBHOOK_SECRET: "whsec_x",
    };
    // As merged: on sale since the paid plan's updates bound is on (#350). Closing Checkout
    // again is PAID_PLANS_ON_SALE = false (paid-plans.ts).
    expect(PAID_PLANS_ON_SALE).toBe(true);
    const c = parseConfig(full);
    expect(c.stripe?.onSale).toBe(true);
    expect(checkoutOpen(c)).toBe(true);
    expect(checkoutOpenFromEnv(full)).toBe(true);

    // Not on sale: closed, and existing subscriptions still have billing (webhook, portal,
    // usage).
    const closed = { ...c, stripe: { ...c.stripe!, onSale: false } };
    expect(checkoutOpen(closed)).toBe(false);
    expect(billingAvailable(closed)).toBe(true);
    expect(checkoutOpenFromEnv(full, false)).toBe(false);

    // On sale: open exactly when billing is configured.
    const onSale = (config: typeof c) => ({
      ...config,
      stripe: { ...config.stripe!, onSale: true },
    });
    expect(checkoutOpen(onSale(c))).toBe(true);
    expect(checkoutOpen(onSale(parseConfig({ ...full, STRIPE_PRICE_ID: "" })))).toBe(false);
    expect(checkoutOpen(parseConfig(base))).toBe(false);
    expect(checkoutOpenFromEnv(full, true)).toBe(true);
    expect(checkoutOpenFromEnv({ ...full, STRIPE_WEBHOOK_SECRET: " " }, true)).toBe(false);
    expect(checkoutOpenFromEnv({}, true)).toBe(false);
  });

  it("refuses a live key outside production", () => {
    expect(() => parseConfig({ ...base, STRIPE_SECRET_KEY: "sk_live_x" })).toThrow(
      /STRIPE_SECRET_KEY: a live Stripe key/,
    );
    expect(() => parseConfig({ ...base, STRIPE_SK: "rk_live_x" })).toThrow(/live Stripe key/);
    const prod = parseConfig({
      ...base,
      NODE_ENV: "production",
      EMBEDDING_PROVIDER: "voyage",
      VOYAGE_API_KEY: "v",
      TOKEN_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
      STRIPE_SECRET_KEY: "rk_live_x",
    });
    expect(prod.stripe?.mode).toBe("live");
  });

  it("refuses a test key in production unless explicitly allowed (N9)", () => {
    const prod = {
      ...base,
      NODE_ENV: "production",
      EMBEDDING_PROVIDER: "voyage",
      VOYAGE_API_KEY: "v",
      TOKEN_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
    };
    expect(() => parseConfig({ ...prod, STRIPE_SECRET_KEY: "sk_test_x" })).toThrow(
      /STRIPE_SECRET_KEY: a Stripe test key is refused with NODE_ENV=production/,
    );
    expect(() => parseConfig({ ...prod, STRIPE_SK: "rk_test_x" })).toThrow(/test key/);
    // Anything that is not a live key is treated as a test key.
    expect(() => parseConfig({ ...prod, STRIPE_SECRET_KEY: "garbage" })).toThrow(/test key/);
    expect(() =>
      parseConfig({
        ...prod,
        STRIPE_SECRET_KEY: "sk_test_x",
        STRIPE_ALLOW_TEST_KEYS_IN_PRODUCTION: "0",
      }),
    ).toThrow(/test key/);
    const staging = parseConfig({
      ...prod,
      STRIPE_SECRET_KEY: "sk_test_x",
      STRIPE_ALLOW_TEST_KEYS_IN_PRODUCTION: "1",
    });
    expect(staging.stripe?.mode).toBe("test");
    // No key at all is fine (billing off), and development takes test keys as before.
    expect(parseConfig(prod).stripe).toBeNull();
    expect(parseConfig({ ...base, STRIPE_SECRET_KEY: "sk_test_x" }).stripe?.mode).toBe("test");
    // Each service that reads the key honours the override.
    for (const service of ["web", "worker"] as const) {
      expect(() =>
        parseConfig(
          {
            ...prod,
            BETTER_AUTH_SECRET: "x".repeat(40),
            RESEND_API_KEY: "re_x",
            STRIPE_SECRET_KEY: "sk_test_x",
            STRIPE_ALLOW_TEST_KEYS_IN_PRODUCTION: "1",
          },
          { service },
        ),
      ).not.toThrow();
    }
  });
});
