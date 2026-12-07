import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfig, SERVICE_ENV, services, type Service } from "../src/index";

/**
 * Every variable is declared for exactly the services that read it (SERVICE_ENV), each
 * service starts with only its own, and infra/services.tf mounts exactly those.
 */

const key = Buffer.alloc(32, 7).toString("base64");

/** Production values for every variable any service reads. */
const everything: Record<string, string> = {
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

const own = (service: Service) =>
  Object.fromEntries(
    Object.entries(everything).filter(([k]) => (SERVICE_ENV[service] as string[]).includes(k)),
  );

describe("SERVICE_ENV", () => {
  it("each service starts with only its own variables", () => {
    for (const service of services) {
      expect(() => parseConfig(own(service), { service }), service).not.toThrow();
    }
  });

  it("ignores variables a service does not declare", () => {
    const web = parseConfig({ ...everything, SHOKO_SERVICE: "web" });
    expect(web.turbopuffer).toBeNull();
    expect(web.edgeSecret).toBeNull();
    const worker = parseConfig({ ...everything, SHOKO_SERVICE: "worker" });
    expect(() => worker.auth.secret).toThrow(/BETTER_AUTH_SECRET.*worker/);
    expect(worker.stripe).toMatchObject({
      secretKey: "rk_live_test",
      meterEventName: "shoko_gb_days",
    });
    const mcp = parseConfig({ ...everything, SHOKO_SERVICE: "mcp" });
    expect(mcp.tokenEncryption).toBeNull();
    expect(mcp.stripe).toBeNull();
    // mcp never derives the pepper from the auth secret: it needs API_KEY_PEPPER itself.
    const { API_KEY_PEPPER: _p, ...noPepper } = own("mcp");
    expect(() =>
      parseConfig({ ...noPepper, BETTER_AUTH_SECRET: "x".repeat(40) }, { service: "mcp" }),
    ).toThrow(/API_KEY_PEPPER/);
  });

  it("gives the GitHub App's private key to the worker only, its client secret to web only (D24)", () => {
    const web = parseConfig({ ...everything, SHOKO_SERVICE: "web" });
    expect(web.githubApp.app).toBeNull();
    expect(web.githubApp.user).toEqual({
      clientId: "Iv23liTestClient",
      clientSecret: "client-secret-test",
    });
    expect(web.githubApp.webhookSecret).toBe("w".repeat(32));
    const worker = parseConfig({ ...everything, SHOKO_SERVICE: "worker" });
    expect(worker.githubApp.user).toBeNull();
    expect(worker.githubApp.webhookSecret).toBeNull();
    expect(worker.githubApp.app).toMatchObject({
      clientId: "Iv23liTestClient",
      appId: 5879629,
    });
    expect(worker.githubApp.app!.privateKey).toContain("BEGIN RSA PRIVATE KEY");
    const mcp = parseConfig({ ...everything, SHOKO_SERVICE: "mcp" });
    expect(mcp.githubApp.app).toBeNull();
    expect(mcp.githubApp.user).toBeNull();
    for (const service of ["web", "mcp"] as const) {
      expect(SERVICE_ENV[service]).not.toContain("GITHUB_APP_PRIVATE_KEY");
      expect(SERVICE_ENV[service]).not.toContain("GITHUB_APP_PRIVATE_KEY_FILE");
    }
    expect(SERVICE_ENV.worker).not.toContain("GITHUB_APP_CLIENT_SECRET");
    expect(SERVICE_ENV.worker).not.toContain("GITHUB_APP_WEBHOOK_SECRET");
  });

  it("gives connection providers' clients to web and the worker, and nothing of them to mcp (D25)", () => {
    // The fake provider stands for every provider: `<PROVIDER>_OAUTH_*` and, in fact, any
    // variable that names an OAuth client or a provider secret.
    const dev = {
      ...everything,
      NODE_ENV: "development",
      STRIPE_SECRET_KEY: "",
      TURBOPUFFER_NAMESPACE_PREFIX: "dev_lib_",
      FAKE_OAUTH_URL: "http://localhost:4010",
      FAKE_OAUTH_CLIENT_ID: "shoko-dev",
      FAKE_OAUTH_CLIENT_SECRET: "fake-client-secret-0001",
    };
    const client = {
      baseUrl: "http://localhost:4010",
      clientId: "shoko-dev",
      clientSecret: "fake-client-secret-0001",
    };
    expect(parseConfig({ ...dev, SHOKO_SERVICE: "web" }).connections.fake).toEqual(client);
    expect(parseConfig({ ...dev, SHOKO_SERVICE: "worker" }).connections.fake).toEqual(client);
    const mcp = parseConfig({ ...dev, SHOKO_SERVICE: "mcp" });
    expect(mcp.connections).toEqual({ fake: null });
    expect(mcp.tokenEncryption).toBeNull();
    expect(mcp.githubApp).toMatchObject({ user: null, app: null, webhookSecret: null });
    const providerSecret = /OAUTH|CLIENT_SECRET|WEBHOOK_SECRET|PRIVATE_KEY|TOKEN_ENCRYPTION/;
    expect((SERVICE_ENV.mcp as string[]).filter((name) => providerSecret.test(name))).toEqual([]);
    for (const service of ["web", "worker"] as const) {
      expect(SERVICE_ENV[service]).toEqual(
        expect.arrayContaining([
          "FAKE_OAUTH_URL",
          "FAKE_OAUTH_CLIENT_ID",
          "FAKE_OAUTH_CLIENT_SECRET",
        ]),
      );
    }
  });

  it("refuses the fake provider in production, half-configured, or off this machine", () => {
    const fake = {
      FAKE_OAUTH_URL: "http://localhost:4010",
      FAKE_OAUTH_CLIENT_ID: "shoko-dev",
      FAKE_OAUTH_CLIENT_SECRET: "fake-client-secret-0001",
    };
    for (const service of ["web", "worker"] as const) {
      expect(() => parseConfig({ ...own(service), ...fake }, { service }), service).toThrow(
        /FAKE_OAUTH_URL: the fake OAuth provider is not allowed in production/,
      );
    }
    const dev = {
      ...own("worker"),
      NODE_ENV: "development",
      STRIPE_SECRET_KEY: "",
      TURBOPUFFER_NAMESPACE_PREFIX: "dev_lib_",
    };
    expect(() => parseConfig({ ...dev, ...fake }, { service: "worker" })).not.toThrow();
    expect(() =>
      parseConfig({ ...dev, ...fake, FAKE_OAUTH_CLIENT_SECRET: "" }, { service: "worker" }),
    ).toThrow(/FAKE_OAUTH_URL, FAKE_OAUTH_CLIENT_ID and FAKE_OAUTH_CLIENT_SECRET together/);
    // Not a URL at all: refused here too (this check runs even when the value is invalid).
    expect(() =>
      parseConfig({ ...dev, ...fake, FAKE_OAUTH_URL: "nonsense" }, { service: "worker" }),
    ).toThrow(/FAKE_OAUTH_URL: must be on localhost/);
    for (const url of ["https://provider.example", "http://localhost.evil.example"]) {
      expect(() =>
        parseConfig({ ...dev, ...fake, FAKE_OAUTH_URL: url }, { service: "worker" }),
      ).toThrow(/FAKE_OAUTH_URL: must be on localhost/);
    }
    expect(parseConfig(dev, { service: "worker" }).connections.fake).toBeNull();
  });

  it("gives the Google sign-in client to web only, both values or neither (issue #62)", () => {
    const client = {
      clientId: "1234-abc.apps.googleusercontent.com",
      clientSecret: "GOCSPX-test-secret",
      fakeUrl: null,
    };
    expect(parseConfig({ ...everything, SHOKO_SERVICE: "web" }).google).toEqual(client);
    expect(parseConfig(everything).google).toEqual(client);
    for (const service of ["mcp", "worker"] as const) {
      expect(parseConfig({ ...everything, SHOKO_SERVICE: service }).google).toBeNull();
      expect((SERVICE_ENV[service] as string[]).filter((name) => /GOOGLE/.test(name))).toEqual([]);
    }
    // Not configured: no provider, and web starts as before.
    const { GOOGLE_CLIENT_ID: _id, GOOGLE_CLIENT_SECRET: _secret, ...without } = own("web");
    expect(parseConfig(without, { service: "web" }).google).toBeNull();
    expect(
      parseConfig(
        { ...without, GOOGLE_CLIENT_ID: " ", GOOGLE_CLIENT_SECRET: "" },
        { service: "web" },
      ).google,
    ).toBeNull();
    for (const half of [{ GOOGLE_CLIENT_ID: "id" }, { GOOGLE_CLIENT_SECRET: "secret" }]) {
      expect(() => parseConfig({ ...without, ...half }, { service: "web" })).toThrow(
        /GOOGLE_CLIENT_ID: sign-in with Google needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET together/,
      );
    }
  });

  it("refuses the fake Google in production, without a client, or off this machine", () => {
    expect(() =>
      parseConfig({ ...own("web"), FAKE_GOOGLE_URL: "http://localhost:4020" }, { service: "web" }),
    ).toThrow(/FAKE_GOOGLE_URL: the fake Google is not allowed in production/);
    const dev = { ...own("web"), NODE_ENV: "development", STRIPE_SECRET_KEY: "" };
    expect(
      parseConfig({ ...dev, FAKE_GOOGLE_URL: "http://localhost:4020" }, { service: "web" }).google,
    ).toMatchObject({ fakeUrl: "http://localhost:4020" });
    expect(parseConfig(dev, { service: "web" }).google).toMatchObject({ fakeUrl: null });
    for (const url of ["https://accounts.example", "http://localhost.evil.example"]) {
      expect(() => parseConfig({ ...dev, FAKE_GOOGLE_URL: url }, { service: "web" })).toThrow(
        /FAKE_GOOGLE_URL: must be on localhost/,
      );
    }
    expect(() =>
      parseConfig(
        {
          ...dev,
          GOOGLE_CLIENT_ID: "",
          GOOGLE_CLIENT_SECRET: "",
          FAKE_GOOGLE_URL: "http://localhost:4020",
        },
        { service: "web" },
      ),
    ).toThrow(
      /FAKE_GOOGLE_URL: the fake Google needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET too/,
    );
    // Only web reads it.
    expect(SERVICE_ENV.worker).not.toContain("FAKE_GOOGLE_URL");
    expect(SERVICE_ENV.mcp).not.toContain("FAKE_GOOGLE_URL");
  });

  it("declares every variable for at least one service, except the publishable key", () => {
    const declared = new Set(services.flatMap((s) => SERVICE_ENV[s] as string[]));
    const unused = Object.keys(everything).filter((k) => !declared.has(k));
    expect(unused).toEqual([]);
    expect(declared.has("STRIPE_PUBLISHABLE_KEY")).toBe(false);
  });
});

describe("web needs email in production (gap C)", () => {
  const { RESEND_API_KEY: _r, ...webNoEmail } = own("web");

  it("refuses to start without RESEND_API_KEY", () => {
    expect(() => parseConfig(webNoEmail, { service: "web" })).toThrow(/RESEND_API_KEY/);
    expect(() => parseConfig(webNoEmail)).toThrow(/RESEND_API_KEY/);
  });

  it("allows the console fallback only outside production or on a loopback http URL", () => {
    const local = parseConfig(
      { ...webNoEmail, WEB_PUBLIC_URL: "http://localhost:3210" },
      { service: "web" },
    );
    expect(local.email).toBeNull();
    expect(local.emailConsoleFallback).toBe(true);
    expect(() =>
      parseConfig({ ...webNoEmail, WEB_PUBLIC_URL: "http://example.com" }, { service: "web" }),
    ).toThrow(/RESEND_API_KEY/);
    const dev = parseConfig(
      { ...webNoEmail, NODE_ENV: "development", STRIPE_SECRET_KEY: "" },
      { service: "web" },
    );
    expect(dev.emailConsoleFallback).toBe(true);
    const prod = parseConfig(own("web"), { service: "web" });
    expect(prod.emailConsoleFallback).toBe(false);
    expect(prod.email).toMatchObject({ resendApiKey: "re_test" });
  });

  it("mcp and the worker do not need email", () => {
    expect(() => parseConfig(own("mcp"), { service: "mcp" })).not.toThrow();
    expect(() => parseConfig(own("worker"), { service: "worker" })).not.toThrow();
  });

  it("the worker sends the spending-limit email only with RESEND_API_KEY, and never prints it in production (issue #277)", () => {
    const worker = parseConfig(own("worker"), { service: "worker" });
    expect(worker.email).toEqual({ resendApiKey: "re_test", from: "Shoko <hello@stillshoko.com>" });
    expect(worker.web.publicUrl).toBe("https://stillshoko.com");
    const { RESEND_API_KEY: _r, ...workerNoEmail } = own("worker");
    const off = parseConfig(workerNoEmail, { service: "worker" });
    expect(off.email).toBeNull();
    expect(off.emailConsoleFallback).toBe(false);
    expect(SERVICE_ENV.mcp).not.toContain("RESEND_API_KEY");
  });
});

/**
 * infra/services.tf: the env each service gets (plain and secret) is a subset of what it
 * declares, and holds every secret it requires. Read from the HCL with a small parser for
 * the shapes used there (`name = {` maps of `KEY = value` and `merge(local.a, ..., {...})`).
 */
describe("infra/services.tf", () => {
  const tf = readFileSync(new URL("../../../infra/services.tf", import.meta.url), "utf8");

  /** The text of the `{ ... }` block that starts at `from` (balanced braces). */
  const block = (from: number): string => {
    const start = tf.indexOf("{", from);
    let depth = 0;
    for (let i = start; i < tf.length; i++) {
      if (tf[i] === "{") depth++;
      if (tf[i] === "}" && --depth === 0) return tf.slice(start + 1, i);
    }
    throw new Error("unbalanced");
  };
  const envKeys = (text: string) =>
    [...text.matchAll(/^\s*([A-Z][A-Z0-9_]+)\s*=/gm)].map((m) => m[1]!);
  /** The keys of a local that is a map; none for any other local (a URL, a list). */
  const local = (name: string) => {
    const at = tf.search(new RegExp(`\\n  ${name} = \\{`));
    return at < 0 ? [] : envKeys(block(at));
  };

  const plain = (service: Service): string[] => {
    const body = block(tf.indexOf("\n  plain_env = {"));
    const line = body.slice(body.indexOf(`${service} = merge(`));
    const call = line.slice(0, line.indexOf("})") + 2);
    const locals = [...call.matchAll(/local\.([a-z_]+)/g)].map((m) => m[1]!);
    return [...locals.flatMap(local), ...envKeys(call.slice(call.indexOf("{")))];
  };
  const secrets = (service: Service): string[] =>
    envKeys(block(tf.indexOf(`${service} = {`, tf.indexOf("\n  secret_env = {"))));

  /**
   * Variables the code stopped reading that infra/services.tf may still mount until
   * its own change lands: unknown variables are ignored at start-up, so the order of the two
   * deploys does not matter. Remove a name here once Terraform no longer has it.
   */
  const RETIRED: string[] = [];

  it("mounts only declared variables, and what each service requires", () => {
    const image = ["NODE_ENV", "SHOKO_SERVICE"];
    for (const service of services) {
      const mounted = [...plain(service), ...secrets(service)].filter((k) => !RETIRED.includes(k));
      expect(mounted.length, service).toBeGreaterThan(3);
      const undeclared = mounted.filter((k) => !(SERVICE_ENV[service] as string[]).includes(k));
      expect(undeclared, service).toEqual([]);
      // Starting with only what Terraform gives it (values from the table above) works.
      const env = Object.fromEntries(
        [...mounted, ...image].map((k) => [k, k === "SHOKO_SERVICE" ? service : everything[k]]),
      );
      expect(() => parseConfig(env), service).not.toThrow();
    }
    expect(plain("web")).toContain("TRUSTED_PROXY_HOPS");
    expect(plain("worker")).toContain("TASKS_QUEUE_FREE");
    expect(plain("mcp")).toContain("TURBOPUFFER_NAMESPACE_PREFIX");
    expect(secrets("web")).toContain("RESEND_API_KEY");
    // Issue #62: the Google client goes to web only, as two optional secrets.
    expect(secrets("web")).toEqual(
      expect.arrayContaining(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]),
    );
    for (const service of ["mcp", "worker"] as const) {
      expect(secrets(service).filter((name) => /GOOGLE/.test(name))).toEqual([]);
    }
    const optional = tf.slice(
      tf.indexOf("optional_secret_ids = ["),
      tf.indexOf("mounted_secret_env"),
    );
    expect(optional).toContain('"google-client-id"');
    expect(optional).toContain('"google-client-secret"');
    expect(secrets("worker")).toContain("GITHUB_APP_PRIVATE_KEY");
    expect(secrets("web")).not.toContain("GITHUB_APP_PRIVATE_KEY");
    expect(secrets("mcp")).not.toContain("GITHUB_APP_PRIVATE_KEY");
    // Issue #277: the worker links to Settings, Billing in the spending-limit email, and
    // mounts the Resend key while the variable `worker_budget_email` is on (it is).
    expect(plain("worker")).toEqual(expect.arrayContaining(["WEB_PUBLIC_URL", "EMAIL_FROM"]));
    expect(plain("worker")).not.toContain("MCP_PUBLIC_URL");
    expect(secrets("worker")).toContain("RESEND_API_KEY");
    expect(tf).toMatch(/svc == "worker" && name == "RESEND_API_KEY" && !var\.worker_budget_email/);
    expect(tf).toMatch(/variable "worker_budget_email" \{[^}]*default\s*=\s*true/);
    // D31: the PostHog project token is plain (public by design), web's only, and mounted
    // only when the Terraform variable is set.
    expect(plain("web")).toContain("POSTHOG_PROJECT_KEY");
    expect(local("analytics_env")).toEqual(["POSTHOG_PROJECT_KEY"]);
    expect(tf).toMatch(/POSTHOG_PROJECT_KEY = var\.posthog_project_key\s*\} : k => v if v != ""/);
    for (const service of ["mcp", "worker"] as const) {
      expect(plain(service)).not.toContain("POSTHOG_PROJECT_KEY");
    }
    for (const service of services) expect(secrets(service)).not.toContain("POSTHOG_PROJECT_KEY");
  });
});

/**
 * Issue #248 (D34): `database-url-readonly` has one reader, the service account of the Cloud
 * Run job `counts`. No service mounts it, no other account may read it, and none of it is in
 * what the Deploy workflow applies, which the deployer could not create.
 */
describe("infra: database-url-readonly and the counts job", () => {
  const dir = new URL("../../../infra/", import.meta.url);
  const tf = (f: string) => readFileSync(new URL(f, dir), "utf8");
  const files = readdirSync(dir).filter((f) => f.endsWith(".tf"));
  const all = files.map(tf).join("\n");
  const refs = (pattern: RegExp) => files.filter((f) => pattern.test(tf(f))).sort();

  it("has one reader, the counts job's own account, and no mount in any service", () => {
    expect(all.match(/"database-url-readonly"/g)).toHaveLength(1);
    expect(all).toMatch(
      /resource "google_secret_manager_secret" "database_url_readonly" \{\s*secret_id = "database-url-readonly"/,
    );
    // Only the counts job and its binding refer to the secret and to the job's account.
    expect(refs(/google_secret_manager_secret\.database_url_readonly\b/)).toEqual(["counts.tf"]);
    expect(refs(/google_service_account\.counts\b/)).toEqual(["counts.tf"]);
    const counts = tf("counts.tf");
    expect(counts.match(/resource "google_secret_manager_secret_iam_member"/g)).toHaveLength(1);
    expect(counts).toMatch(
      /secret_id = google_secret_manager_secret\.database_url_readonly\.secret_id\s*role\s*= "roles\/secretmanager\.secretAccessor"\s*member\s*= "serviceAccount:\$\{google_service_account\.counts\.email\}"/,
    );
    expect(counts).toMatch(/service_account = google_service_account\.counts\.email/);
    expect(counts).not.toMatch(/google_project_iam/);
    // Not one of the secrets whose readers are derived from what services mount.
    const ids = all.slice(all.indexOf("secret_ids = ["), all.indexOf("secrets = {"));
    expect(ids).not.toContain("readonly");
    for (const service of services) {
      expect(SERVICE_ENV[service]).not.toContain("COUNTS_DATABASE_URL");
    }
  });
});
