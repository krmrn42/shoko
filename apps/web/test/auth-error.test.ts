/**
 * Where Better Auth's error redirects land (second review of issue #62, N2): Shoko's
 * /auth-error, which tells an application's refused request to connect from a sign-in
 * callback it cannot place. Every code the installed packages can send there has a decision
 * in `lib/auth-error.ts`; the codes are read from the package source, so an upgrade that
 * adds one fails here.
 */
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { AUTH_ERROR_PATH } from "@shoko/auth";
import { AUTH_ERROR_CODES, authErrorFor } from "../lib/auth-error";
import { googleSignInError } from "../lib/google-sign-in";
import { setupDashboardTest, WEB } from "./helpers";

const require = createRequire(new URL("../../../packages/auth/package.json", import.meta.url));
const distOf = (name: string) => dirname(require.resolve(name));
const sources = (dir: string): string =>
  readdirSync(dir, { withFileTypes: true })
    .map((e) =>
      e.isDirectory()
        ? sources(join(dir, e.name))
        : e.name.endsWith(".mjs")
          ? readFileSync(join(dir, e.name), "utf8")
          : "",
    )
    .join("\n");

describe("the codes the installed packages send to the error page", () => {
  it("the authorization server's (@better-auth/oauth-provider) are all application errors with their own words", () => {
    const source = sources(distOf("@better-auth/oauth-provider"));
    const codes = [...source.matchAll(/getErrorURL\(ctx, [`"]([a-z_]+)[`"]/g)].map((m) => m[1]!);
    expect(new Set(codes).size).toBeGreaterThanOrEqual(8);
    for (const code of new Set(codes)) {
      const error = authErrorFor(code);
      expect(error.kind, code).toBe("application");
      expect(AUTH_ERROR_CODES.application, code).toContain(code);
    }
  });

  it("the sign-in callback's (better-auth) all go on to the sign-in page, which has words for them", () => {
    const better = distOf("better-auth");
    const errors = readFileSync(join(better, "oauth2/errors.mjs"), "utf8");
    const table = errors.slice(
      errors.indexOf("OAUTH_CALLBACK_ERROR_CODES = {"),
      errors.indexOf("};"),
    );
    const callback = [...table.matchAll(/: "([a-z_]+)"/g)].map((m) => m[1]!);
    expect(callback.length).toBeGreaterThanOrEqual(10);
    const state = [
      ...readFileSync(join(better, "state.mjs"), "utf8").matchAll(/code: "([a-z_]+)"/g),
    ]
      .map((m) => m[1]!)
      // parseState reports this one as state_mismatch.
      .filter((code) => code !== "state_security_mismatch");
    expect(state).toContain("state_mismatch");
    const link = readFileSync(join(better, "oauth2/link-account.mjs"), "utf8");
    const answers = [...link.matchAll(/error: "([a-z ]+)"/g)].map((m) =>
      m[1]!.split(" ").join("_"),
    );
    expect(answers).toContain("account_not_linked");
    for (const code of new Set([
      ...callback,
      ...state,
      ...answers,
      "invalid_callback_request",
      "internal_server_error",
    ])) {
      expect(authErrorFor(code), code).toEqual({ kind: "sign-in", code });
      expect(googleSignInError(code), code).not.toBeNull();
    }
  });

  it("no code is decided twice, application errors never mention Google, and anything else gets a neutral fallback", () => {
    const both = AUTH_ERROR_CODES.application.filter((c) => AUTH_ERROR_CODES.signIn.includes(c));
    expect(both).toEqual([]);
    for (const code of AUTH_ERROR_CODES.application) {
      const error = authErrorFor(code);
      expect(JSON.stringify(error), code).not.toMatch(/google/i);
      expect(JSON.stringify(error), code).toMatch(/application|access/i);
    }
    for (const code of [undefined, null, "", "never_heard_of_it", "constructor", "<script>"]) {
      const error = authErrorFor(code);
      expect(error.kind).toBe("unknown");
      expect(JSON.stringify(error)).not.toMatch(/google/i);
      expect(JSON.stringify(error)).not.toContain("<script>");
    }
  });
});

describe("an application's refused request to connect", () => {
  let h: Awaited<ReturnType<typeof setupDashboardTest>>;
  let clientId: string;
  beforeAll(async () => {
    h = await setupDashboardTest({
      GOOGLE_CLIENT_ID: "errors.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "errors-secret-0001",
      FAKE_GOOGLE_URL: "http://localhost:4197",
    });
    const reg = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Errors",
          redirect_uris: ["http://127.0.0.1:8765/callback"],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    clientId = ((await reg.json()) as { client_id: string }).client_id;
  });

  const authorize = (change: Record<string, string>, headers: Record<string, string> = {}) => {
    const url = new URL(`${WEB}/api/auth/oauth2/authorize`);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: "http://127.0.0.1:8765/callback",
      scope: "openid libraries:read",
      state: "s",
      code_challenge: createHash("sha256").update(randomBytes(32)).digest("base64url"),
      code_challenge_method: "S256",
      resource: h.config.mcp.resource,
      ...change,
    }).toString();
    return h.auth.handler(
      new Request(url, {
        redirect: "manual",
        headers: { Accept: "text/html", "Sec-Fetch-Mode": "navigate", ...headers },
      }),
    );
  };

  it.each([
    ["an unknown client", { client_id: "no-such-client" }, "invalid_client"],
    [
      "a redirect address that is not the client's",
      { redirect_uri: "https://evil.example/cb" },
      "invalid_redirect",
    ],
  ])(
    "with %s lands on Shoko's error page as an application error, signed in or not",
    async (_what, change, code) => {
      const person = await h.signUp("Connector");
      for (const headers of [{}, { cookie: person.headers.get("cookie")! }] as Record<
        string,
        string
      >[]) {
        const res = await authorize(change, headers);
        expect(res.status).toBe(302);
        const to = new URL(res.headers.get("location")!, WEB);
        // Never to the address the request named, and never to sign-in or the dashboard.
        expect(`${to.origin}${to.pathname}`).toBe(`${WEB}${AUTH_ERROR_PATH}`);
        expect(to.searchParams.get("error")).toBe(code);
        const error = authErrorFor(to.searchParams.get("error"));
        expect(error.kind).toBe("application");
        expect(JSON.stringify(error)).not.toMatch(/google/i);
      }
    },
  );
});
