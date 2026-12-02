/**
 * Where Better Auth's error redirects land (second review of issue #62, N2): Shoko's
 * /auth-error, which tells an application's refused request to connect from a sign-in
 * callback it cannot place. The codes the installed packages name as literals are read from
 * their source, so an upgrade that adds one fails here. That is a floor, not the whole set:
 * the authorization server also relays codes it computes (a `request=` object, say). Those
 * are listed by hand from the OAuth and OpenID Connect registries, tried through the real
 * endpoint below where a request can provoke them, and anything else the authorization
 * server sends is marked `from=application` and gets the application wording.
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

// Issue #113: an error for a client the person has not approved lands here instead of at
// the client's address (packages/auth/test/authorize-errors.test.ts sends each one).
describe("the codes of an application's request sent here before the person approved it", () => {
  it.each([
    "invalid_scope",
    "invalid_request",
    "login_required",
    "interaction_required",
    "consent_required",
    "unsupported_response_type",
    "invalid_target",
    "request_not_supported",
  ])("%s: says the application could not be connected, what to do, and shows the code", (code) => {
    const error = authErrorFor(code, "application");
    expect(error).toMatchObject({ kind: "application", code });
    if (error.kind !== "application") return;
    expect(`${error.title} ${error.detail}`).toMatch(
      /not connected|could not|not valid|not offer|not support|did not say/i,
    );
    expect(error.detail).toContain("Go back to the application and connect again.");
  });

  it("shows no code it does not list: the page never repeats text from the request", () => {
    for (const code of ["brand_new_code", "<b>x</b>", "a".repeat(500)]) {
      const error = authErrorFor(code, "application");
      expect(error).toMatchObject({ kind: "application", code: null });
      expect(JSON.stringify(error)).not.toContain(code);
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

  // Third review, R4: codes the authorization server computes, which no search of its
  // source for literals finds.
  it.each([
    ["a request object (request=)", { request: "eyJhbGciOiJub25lIn0.e30." }],
    [
      "a request by reference (request_uri=)",
      { request_uri: "https://client.example/request.jwt" },
    ],
    ["registration by request", { registration: "{}" }],
  ])(
    "with %s and an unknown client is an application error, marked as the authorization server's",
    async (_what, extra) => {
      const res = await authorize({ client_id: "no-such-client", ...extra });
      expect(res.status).toBe(302);
      const to = new URL(res.headers.get("location")!, WEB);
      expect(`${to.origin}${to.pathname}`).toBe(`${WEB}${AUTH_ERROR_PATH}`);
      expect(to.searchParams.get("from")).toBe("application");
      const error = authErrorFor(to.searchParams.get("error"), to.searchParams.get("from"));
      expect(error.kind).toBe("application");
      expect(JSON.stringify(error)).not.toMatch(/google/i);
      // Each of these codes has its own entry, not only the marked fallback.
      expect(authErrorFor(to.searchParams.get("error")).kind).toBe("application");
    },
  );

  it("a code on no list gets the application wording when the authorization server sent it, the neutral one otherwise", () => {
    const marked = authErrorFor("brand_new_code_of_a_later_version", "application");
    expect(marked).toMatchObject({
      kind: "application",
      title: "The application could not be connected.",
    });
    expect(authErrorFor("brand_new_code_of_a_later_version").kind).toBe("unknown");
    expect(authErrorFor("brand_new_code_of_a_later_version", "sign-in").kind).toBe("unknown");
    // A code both senders use is the application's when the authorization server sent it.
    expect(authErrorFor("internal_server_error", "application").kind).toBe("application");
    expect(authErrorFor("internal_server_error").kind).toBe("sign-in");
    // The mark chooses between fixed texts; it cannot put words on the page.
    expect(JSON.stringify(authErrorFor("x", "<script>"))).not.toContain("<script>");
    for (const code of [
      "request_not_supported",
      "request_uri_not_supported",
      "registration_not_supported",
      "login_required",
      "consent_required",
      "interaction_required",
      "invalid_request_uri",
      "temporarily_unavailable",
      "account_selection_required",
    ]) {
      expect(authErrorFor(code).kind, code).toBe("application");
    }
  });

  it("an unknown scope from a client the person never approved lands here with its code (#113)", async () => {
    const person = await h.signUp("Unapproved");
    for (const headers of [{}, { cookie: person.headers.get("cookie")! }] as Record<
      string,
      string
    >[]) {
      const res = await authorize({ scope: "openid bogus" }, headers);
      expect(res.status).toBe(302);
      const to = new URL(res.headers.get("location")!, WEB);
      expect(`${to.origin}${to.pathname}`).toBe(`${WEB}${AUTH_ERROR_PATH}`);
      expect(authErrorFor(to.searchParams.get("error"), to.searchParams.get("from"))).toMatchObject(
        { kind: "application", code: "invalid_scope" },
      );
      expect(to.searchParams.has("state")).toBe(false);
      expect(to.searchParams.has("error_description")).toBe(false);
    }
  });

  it("the sign-in callback's redirects are not marked", async () => {
    const res = await h.auth.handler(
      new Request(`${WEB}/api/auth/callback/google?code=x&state=made-up`, { redirect: "manual" }),
    );
    const to = new URL(res.headers.get("location")!, WEB);
    expect(to.pathname).toBe(AUTH_ERROR_PATH);
    expect(to.searchParams.get("from")).toBeNull();
  });
});
