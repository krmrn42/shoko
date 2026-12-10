import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseConfig, SERVICE_ENV, services, type Service } from "../src/index";
import { evaluateInfra, everything, type Infra, serviceEnv } from "./terraform-env";

/**
 * Every variable is declared for exactly the services that read it (SERVICE_ENV), each
 * service starts with only its own, and infra/services.tf mounts exactly those.
 */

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
    expect(mcp.connections).toEqual({ fake: null, linear: null });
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

  it("gives Linear's client to web and the worker, its webhook secret to web only, both or neither (issue #35)", () => {
    const client = {
      clientId: "bb0b64f0bb1450c8ec193b7483a049e2",
      clientSecret: "linear-client-secret-test",
    };
    expect(parseConfig({ ...everything, SHOKO_SERVICE: "web" }).connections.linear).toEqual({
      ...client,
      webhookSecret: "lin_wh_signing-secret-test",
    });
    expect(parseConfig({ ...everything, SHOKO_SERVICE: "worker" }).connections.linear).toEqual({
      ...client,
      webhookSecret: null,
    });
    expect(parseConfig({ ...everything, SHOKO_SERVICE: "mcp" }).connections.linear).toBeNull();
    expect(SERVICE_ENV.worker).not.toContain("LINEAR_WEBHOOK_SIGNING_SECRET");
    expect((SERVICE_ENV.mcp as string[]).filter((name) => /LINEAR/.test(name))).toEqual([]);
    // Not configured (production until it is switched on): no Linear, and both start.
    const linear = /^LINEAR_/;
    for (const service of ["web", "worker"] as const) {
      const without = Object.fromEntries(
        Object.entries(own(service)).filter(([name]) => !linear.test(name)),
      );
      expect(parseConfig(without, { service }).connections.linear, service).toBeNull();
      for (const half of [
        { LINEAR_OAUTH_CLIENT_ID: "bb0b64f0bb1450c8ec193b7483a049e2" },
        { LINEAR_OAUTH_CLIENT_SECRET: "linear-client-secret-test" },
      ]) {
        expect(() => parseConfig({ ...without, ...half }, { service }), service).toThrow(
          /Linear needs LINEAR_OAUTH_CLIENT_ID and LINEAR_OAUTH_CLIENT_SECRET together/,
        );
      }
    }
    const webWithout = Object.fromEntries(
      Object.entries(own("web")).filter(([name]) => !linear.test(name)),
    );
    // A webhook secret without the client would verify notices for nothing.
    expect(() =>
      parseConfig(
        { ...webWithout, LINEAR_WEBHOOK_SIGNING_SECRET: "lin_wh_signing-secret-test" },
        { service: "web" },
      ),
    ).toThrow(/LINEAR_WEBHOOK_SIGNING_SECRET/);
    // The client without the webhook: Linear works, and has no webhook.
    expect(
      parseConfig(
        {
          ...webWithout,
          LINEAR_OAUTH_CLIENT_ID: "abc",
          LINEAR_OAUTH_CLIENT_SECRET: "s".repeat(16),
        },
        { service: "web" },
      ).connections.linear,
    ).toEqual({ clientId: "abc", clientSecret: "s".repeat(16), webhookSecret: null });
    for (const bad of [
      { LINEAR_OAUTH_CLIENT_ID: "has space", LINEAR_OAUTH_CLIENT_SECRET: "s".repeat(16) },
      { LINEAR_OAUTH_CLIENT_ID: "abc", LINEAR_OAUTH_CLIENT_SECRET: "short" },
    ]) {
      expect(() => parseConfig({ ...webWithout, ...bad }, { service: "web" })).toThrow(/LINEAR_/);
    }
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
 * declares, and holds every secret it requires. Read through Terraform (terraform-env.ts).
 */
describe("infra/services.tf", () => {
  let infra: Infra;
  /** With every variable a map leaves out when empty set, and the worker's email off. */
  let variant: Infra;
  beforeAll(() => {
    infra = evaluateInfra();
    variant = evaluateInfra({
      vars: {
        posthog_project_key: "phc_TestProjectKey0123456789",
        stripe_automatic_tax: "true",
        voyage_requests_per_minute: "3",
        voyage_tokens_per_minute: "10000",
        worker_budget_email: "false",
        // Linear switched on (issue #35): its secrets ready, with the ones ready today.
        optional_secrets_ready: JSON.stringify([
          "turbopuffer-api-key",
          "voyage-api-key",
          "stripe-secret-key",
          "stripe-webhook-secret",
          "github-app-private-key",
          "github-app-client-secret",
          "github-app-webhook-secret",
          "google-client-id",
          "google-client-secret",
          "linear-oauth-client-secret",
          "linear-webhook-signing-secret",
        ]),
      },
    });
  }, 120_000);
  afterAll(() => {
    infra?.cleanup();
    variant?.cleanup();
  });

  /** Every plain variable the service gets with some setting of the variables. */
  const plain = (service: Service): string[] => [
    ...new Set([...Object.keys(infra.plain[service]), ...Object.keys(variant.plain[service])]),
  ];
  /** Every secret the service may mount, mounted now or once its secret has a version. */
  const secrets = (service: Service): string[] => Object.keys(infra.secretEnv[service]);

  /**
   * Variables the code stopped reading that infra/services.tf may still mount until
   * its own change lands: unknown variables are ignored at start-up, so the order of the two
   * deploys does not matter. Remove a name here once Terraform no longer has it.
   */
  const RETIRED: string[] = [];

  it("mounts only declared variables, and what each service requires", () => {
    for (const service of services) {
      const mounted = [...plain(service), ...secrets(service)].filter((k) => !RETIRED.includes(k));
      expect(mounted.length, service).toBeGreaterThan(3);
      const undeclared = mounted.filter((k) => !(SERVICE_ENV[service] as string[]).includes(k));
      expect(undeclared, service).toEqual([]);
      // Starting with what Terraform gives it, at Terraform's values, works.
      expect(() => parseConfig(serviceEnv(infra, service)), service).not.toThrow();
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
    expect(infra.optionalSecretIds).toEqual(
      expect.arrayContaining(["google-client-id", "google-client-secret"]),
    );
    expect(secrets("worker")).toContain("GITHUB_APP_PRIVATE_KEY");
    expect(secrets("web")).not.toContain("GITHUB_APP_PRIVATE_KEY");
    expect(secrets("mcp")).not.toContain("GITHUB_APP_PRIVATE_KEY");
    // Issue #277: the worker links to Settings, Billing in the spending-limit email, and
    // mounts the Resend key while the variable `worker_budget_email` is on (it is).
    expect(plain("worker")).toEqual(expect.arrayContaining(["WEB_PUBLIC_URL", "EMAIL_FROM"]));
    expect(plain("worker")).not.toContain("MCP_PUBLIC_URL");
    expect(secrets("worker")).toContain("RESEND_API_KEY");
    expect(infra.mounted.worker.RESEND_API_KEY).toBe("resend-api-key");
    expect(variant.mounted.worker).not.toHaveProperty("RESEND_API_KEY");
    // D31: the PostHog project token is plain (public by design), web's only, and mounted
    // only when the Terraform variable is set.
    expect(infra.plain.web).not.toHaveProperty("POSTHOG_PROJECT_KEY");
    expect(variant.plain.web.POSTHOG_PROJECT_KEY).toBe("phc_TestProjectKey0123456789");
    for (const service of ["mcp", "worker"] as const) {
      expect(plain(service)).not.toContain("POSTHOG_PROJECT_KEY");
    }
    for (const service of services) expect(secrets(service)).not.toContain("POSTHOG_PROJECT_KEY");
  });

  it("ships Linear switched off, and switches it on with its secrets (issue #35)", () => {
    for (const service of services) {
      expect(infra.plain[service], service).not.toHaveProperty("LINEAR_OAUTH_CLIENT_ID");
      expect(Object.keys(infra.mounted[service]).filter((n) => /LINEAR/.test(n))).toEqual([]);
    }
    expect(infra.optionalSecretIds).toEqual(
      expect.arrayContaining(["linear-oauth-client-secret", "linear-webhook-signing-secret"]),
    );
    // Switched on: the production client id with the secret, on web and the worker; the
    // webhook secret on web only; nothing on mcp. Each starts with what it gets.
    for (const service of ["web", "worker"] as const) {
      expect(variant.plain[service].LINEAR_OAUTH_CLIENT_ID).toBe(
        "bb0b64f0bb1450c8ec193b7483a049e2",
      );
      expect(variant.mounted[service].LINEAR_OAUTH_CLIENT_SECRET).toBe(
        "linear-oauth-client-secret",
      );
      expect(parseConfig(serviceEnv(variant, service)).connections.linear).not.toBeNull();
    }
    expect(variant.mounted.web.LINEAR_WEBHOOK_SIGNING_SECRET).toBe("linear-webhook-signing-secret");
    expect(variant.mounted.worker).not.toHaveProperty("LINEAR_WEBHOOK_SIGNING_SECRET");
    expect(variant.plain.mcp).not.toHaveProperty("LINEAR_OAUTH_CLIENT_ID");
    expect(Object.keys(variant.mounted.mcp).filter((n) => /LINEAR/.test(n))).toEqual([]);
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
