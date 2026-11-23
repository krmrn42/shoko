/**
 * Security review I7 against real errors: a failed Drizzle query (bound parameters) and
 * Better Auth's own log lines (email addresses) go through the redacting logger.
 */
import { describe, expect, it } from "vitest";
import { createAuth } from "@shoko/auth";
import { parseConfig } from "@shoko/config";
import {
  connectionProviders,
  exchangeAuthorizationCode,
  refreshAccessToken,
  type HttpDeps,
} from "@shoko/connectors";
import { FakeOAuthProvider } from "@shoko/connectors/testing";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { completeConnection, startConnection } from "../lib/connections/flow";
import { reportRequestError, routeConsoleThroughLogger } from "../lib/server-logging";
import { setupDashboardTest, WEB } from "./helpers";

describe("production log redaction (I7)", () => {
  it("a failed query logs its SQL but not its parameters", async () => {
    const h = await setupDashboardTest();
    const lines: string[] = [];
    const logger = createLogger("test", "debug", {}, (l) => lines.push(l), { redact: true });
    const row = { id: "u-1", name: "x", email: "dup-secret@corp.example", emailVerified: false };
    await h.db.insert(schema.users).values(row);
    const error = await h.db
      .insert(schema.users)
      .values({ ...row, id: "u-2" })
      .then(() => null)
      .catch((e: unknown) => e);
    expect(String((error as Error).message)).toContain("dup-secret@corp.example");
    logger.error("query failed", { error });
    const out = lines.join("\n");
    expect(out).toContain("insert into");
    expect(out).toContain("users_email_unique");
    expect(out).not.toContain("dup-secret@corp.example");
    expect(out).not.toContain("u-2");
  });

  it("redacts every field, not only `error` (I-2)", () => {
    const lines: string[] = [];
    const logger = createLogger("test", "debug", {}, (l) => lines.push(l), { redact: true });
    logger.warn("odd", {
      detail: "mail alice@corp.example about https://stillshoko.com/reset-password?token=abc",
      nested: { list: ["bob@corp.example", 3, true, null] },
      count: 7,
    });
    const entry = JSON.parse(lines[0]!);
    expect(lines[0]).not.toMatch(/alice|bob|token=abc/);
    expect(entry).toMatchObject({
      detail: "mail [email] about https://stillshoko.com/[redacted]",
      nested: { list: ["[email]", 3, true, null] },
      count: 7,
    });
  });

  it("uncaught Next.js server errors and console output go through it (I-2)", async () => {
    const h = await setupDashboardTest();
    const lines: string[] = [];
    const logger = createLogger("web", "debug", {}, (l) => lines.push(l), { redact: true });
    const row = { id: "u-9", name: "x", email: "leak-secret@corp.example", emailVerified: false };
    await h.db.insert(schema.users).values(row);
    const error = await h.db
      .insert(schema.users)
      .values({ ...row, id: "u-10" })
      .catch((e: unknown) => e);
    reportRequestError(
      logger,
      error,
      { path: "/reset-password?token=secret-reset-token", method: "GET" },
      { routeType: "render" },
    );
    const fakeConsole = { ...console };
    routeConsoleThroughLogger(logger, fakeConsole);
    fakeConsole.error("Error rendering for leak-secret@corp.example", error);
    const out = lines.join("\n");
    expect(lines).toHaveLength(2);
    expect(out).not.toMatch(/leak-secret|secret-reset-token|u-10/);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      message: "uncaught server error",
      route: "/reset-password",
      method: "GET",
    });
  });

  it("Better Auth's messages go through the same logger", async () => {
    const h = await setupDashboardTest();
    const lines: string[] = [];
    const logger = createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: true });
    const auth = createAuth({ config: h.config, db: h.db, nextjs: false, logger });
    const person = await h.signUp("Known");
    await auth.handler(
      new Request(`${WEB}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB },
        body: JSON.stringify({ name: "x", email: person.email, password: "another-long-pass" }),
      }),
    );
    const out = lines.join("\n");
    expect(out).toContain("existing email");
    expect(out).not.toContain(person.email);
  });

  // Production check 2026-11-22: a sign-up with a foreign Origin made Better Auth log
  // "Invalid origin: https://evil.example" at ERROR. Anyone can send that request, so it
  // is a refused request, not a fault, and must not reach the error level.
  it("requests Better Auth refuses for their Origin or callback URL log as warnings", async () => {
    const h = await setupDashboardTest();
    const lines: string[] = [];
    const logger = createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: true });
    const auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      logger,
      originCheck: true,
    });
    const post = (path: string, body: unknown, origin: string) =>
      auth.handler(
        new Request(`${WEB}/api/auth${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: origin },
          body: JSON.stringify(body),
        }),
      );
    const origin = await post(
      "/sign-up/email",
      { name: "x", email: "origin-probe@corp.example", password: "a-long-enough-pass" },
      "https://evil.example",
    );
    const callback = await post(
      "/send-verification-email",
      { email: "callback-probe@corp.example", callbackURL: "https://evil.example/landing" },
      WEB,
    );
    expect(origin.status).toBe(403);
    expect(callback.status).toBe(403);
    const entries = lines.map((l) => JSON.parse(l) as { severity: string; message: string });
    const refusals = entries.filter((e) => /^Invalid (origin|callbackURL)/.test(e.message));
    expect(refusals.map((e) => e.severity)).toEqual(["WARN", "WARN"]);
    expect(entries.filter((e) => e.severity === "ERROR")).toEqual([]);
  });

  // D25, issue #30: no token, authorization code, state, verifier or client secret in any
  // log line of the connection flow, whether the logger redacts (production) or not.
  it("the connection flow logs no token, code, state or secret, even when a provider echoes them", async () => {
    const h = await setupDashboardTest();
    const ISSUER = "http://localhost:4010";
    const SECRET = "fake-client-secret-0001";
    const CALLBACK = `${WEB}/api/connections/fake/callback`;
    const config = parseConfig({
      DATABASE_URL: "postgres://unused/unused",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
      WORKER_SHARED_SECRET: "test-worker-secret-0001",
      WEB_PUBLIC_URL: WEB,
      MCP_PUBLIC_URL: "http://localhost:3998",
      TOKEN_ENCRYPTION_KEY: h.config.tokenEncryption!.key.toString("base64"),
      FAKE_OAUTH_URL: ISSUER,
      FAKE_OAUTH_CLIENT_ID: "shoko-dev",
      FAKE_OAUTH_CLIENT_SECRET: SECRET,
    });
    const fake = new FakeOAuthProvider({
      issuer: ISSUER,
      clients: [{ id: "shoko-dev", secret: SECRET, redirectUris: [CALLBACK] }],
      accounts: [{ id: "acct", name: "Acme", login: "alice@acme.example", spaces: [] }],
    });
    const person = await h.signUp("Alice");
    const secrets: string[] = [SECRET];
    // A provider that answers its failures by echoing everything it was sent, and the
    // tokens it would have issued: the worst an error body can do.
    const echoing: HttpDeps = {
      sleep: async () => undefined,
      fetch: async (input, init) => {
        const sent = typeof init?.body === "string" ? init.body : "";
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const leaked = `fko_${"L".repeat(43)}`;
        secrets.push(leaked);
        return new Response(
          JSON.stringify({
            error: "server_exploded",
            error_description: `request to ${String(input)} with ${sent} and ${headers.authorization}`,
            access_token: leaked,
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        );
      },
    };

    for (const redact of [true, false]) {
      const lines: string[] = [];
      const logger = createLogger("web", "debug", {}, (l) => lines.push(l), { redact });
      /** What `connectionStep` (lib/connections/routes.ts) does with a failure. */
      const step = async (name: string, body: () => Promise<unknown>) => {
        try {
          await body();
        } catch (error) {
          logger.error("connection step failed", { step: name, error });
        }
      };
      const ctx = (http: HttpDeps) => ({
        ...h.ctxFor(person),
        config,
        providerHttp: http,
      });
      const good = { fetch: fake.fetch, sleep: async () => undefined };

      // A whole successful connection, then every way it fails.
      const startUrl = new URL(await startConnection(ctx(good), "fake"));
      const back = await fake.approve(startUrl.href);
      const state = back.searchParams.get("state")!;
      const code = back.searchParams.get("code")!;
      secrets.push(state, code);
      await step("callback", () => completeConnection(ctx(good), "fake", { code, state }));
      await step("replay", () => completeConnection(ctx(good), "fake", { code, state }));

      const second = new URL(await startConnection(ctx(good), "fake"));
      const again = await fake.approve(second.href);
      secrets.push(again.searchParams.get("state")!, again.searchParams.get("code")!);
      await step("echo", () =>
        completeConnection(ctx(echoing), "fake", {
          code: again.searchParams.get("code")!,
          state: again.searchParams.get("state")!,
        }),
      );
      // The OAuth client's own errors, logged as the worker and the routes log them.
      const provider = connectionProviders(config).get("fake")!;
      for (const call of [
        () => refreshAccessToken(provider, "fkr_" + "R".repeat(43), echoing),
        () =>
          exchangeAuthorizationCode(
            provider,
            { code: "fkc_" + "C".repeat(32), redirectUri: CALLBACK, codeVerifier: "v".repeat(43) },
            echoing,
          ),
      ]) {
        const error = await call().catch((e: unknown) => e);
        logger.warn("connection refresh failed", { error, detail: (error as Error).message });
      }
      secrets.push("fkr_" + "R".repeat(43), "fkc_" + "C".repeat(32), "v".repeat(43));
      // And an unexpected error that carries a credential in its message.
      logger.error("connection step failed", {
        error: new Error(`boom: Authorization: Bearer ${secrets[1]} refresh_token=${secrets[2]}`),
      });

      // Everything the provider issued and the database holds in the clear nowhere.
      for (const call of fake.calls) {
        for (const key of ["code", "code_verifier", "refresh_token", "client_secret", "token"]) {
          if (call.params[key]) secrets.push(call.params[key]);
        }
        if (call.authorization) secrets.push(call.authorization.replace(/^\w+ /, ""));
      }
      const out = lines.join("\n");
      expect(lines.length).toBeGreaterThan(3);
      if (redact) {
        for (const secret of secrets) expect(out, secret).not.toContain(secret);
      } else {
        // Unredacted (development): only the deliberately planted message may hold one.
        const planted = lines.filter((l) => !l.includes("boom:")).join("\n");
        for (const secret of secrets) expect(planted, secret).not.toContain(secret);
      }
      await h.t.truncateAll();
      Object.assign(person, await h.signUp("Alice"));
    }
  });
});
