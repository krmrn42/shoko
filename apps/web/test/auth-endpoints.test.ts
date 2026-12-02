/**
 * Every Better Auth endpoint that can be reached over HTTP, decided one by one (review of
 * issue #62, M1). Adding a provider or upgrading Better Auth can make new endpoints
 * reachable without a line of Shoko's changing: `/link-social`, `/unlink-account`,
 * `/get-access-token` and others arrived with the Google provider. This list is the
 * decision; an endpoint that is reachable and not listed fails here until someone decides.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { DISABLED_PATHS } from "@shoko/auth";
import { setupDashboardTest, WEB } from "./helpers";

/** Reachable, and why. `METHOD path`. */
const REACHABLE = [
  // Sign-up, sign-in, sessions.
  "POST /sign-up/email",
  "POST /sign-in/email",
  "POST /sign-in/social", // Google only; body fields are an allowlist (google.ts)
  "GET,POST /callback/:id", // the provider's redirect back; every identity passes the gate
  "POST /sign-out",
  "GET,POST /get-session",
  "GET /list-sessions",
  "POST /update-session",
  "GET /ok",
  "GET /error", // redirects to Shoko's sign-in page (onAPIError.errorURL)
  // Email verification and passwords.
  "GET /verify-email",
  "POST /verify-email/choose-password",
  "POST /send-verification-email",
  "POST /request-password-reset",
  "GET /reset-password/:token",
  "POST /reset-password",
  "POST /change-password", // asks for the current password
  // Issue #87: a Google identity of the account, removed or allowed again. Both ask for the
  // password or a fresh Google sign-in; a session alone gets 403 (google-identities.test.ts).
  "POST /sign-in-methods/remove-google",
  "POST /sign-in-methods/allow-google",
  "POST /sign-in-methods/sign-out-others", // every other session of the account; same proof
  // The account itself. change-email and delete-user are off in Better Auth unless
  // configured, and Shoko configures neither (asserted below).
  "POST /update-user",
  "POST /change-email",
  "POST /delete-user",
  "GET /delete-user/callback",
  // Organizations.
  "POST /organization/create",
  "POST /organization/update",
  "POST /organization/delete", // disableOrganizationDeletion
  "POST /organization/set-active",
  "GET /organization/get-full-organization",
  "GET /organization/get-organization",
  "GET /organization/list",
  "POST /organization/check-slug",
  "POST /organization/invite-member",
  "POST /organization/cancel-invitation",
  "POST /organization/accept-invitation",
  "POST /organization/reject-invitation",
  "GET /organization/get-invitation",
  "GET /organization/list-invitations",
  "GET /organization/list-user-invitations",
  "GET /organization/list-members",
  "GET /organization/get-active-member",
  "GET /organization/get-active-member-role",
  "POST /organization/remove-member",
  "POST /organization/update-member-role",
  "POST /organization/leave",
  "POST /organization/has-permission",
  // The OAuth authorization server for MCP clients.
  "GET /jwks",
  "GET,POST /oauth2/authorize",
  "POST /oauth2/consent",
  "POST /oauth2/token",
  "POST /oauth2/revoke",
  "POST /oauth2/introspect",
  "GET,POST /oauth2/userinfo",
  "POST /oauth2/register",
  "GET,POST /oauth2/end-session",
  "POST /oauth2/end-session/confirm",
  "GET /oauth2/public-client",
  "POST /oauth2/public-client-prelogin",
  "GET /oauth2/get-consent",
  "GET /oauth2/get-consents",
  "POST /oauth2/update-consent",
  "POST /oauth2/delete-consent",
].sort();

/** Switched off (404), by method. See DISABLED_PATHS in @shoko/auth for why. */
const SWITCHED_OFF = [
  // Second review of PR #97: ending sessions with a session alone, and a password oracle.
  // Nothing of Shoko's calls them.
  "POST /revoke-session",
  "POST /revoke-sessions",
  "POST /revoke-other-sessions",
  "POST /verify-password",
  "GET /token",
  "POST /link-social",
  "POST /unlink-account",
  "POST /get-access-token",
  "POST /refresh-token",
  "GET /account-info",
  "GET /list-accounts",
  // Issue #146 (auth sweep #108, M1 path B): managing OAuth clients with a session. The
  // registrant of a client could re-point it after someone else allowed it. Nothing of
  // Shoko's calls them; MCP clients register through /oauth2/register or CIMD.
  "POST /oauth2/create-client",
  "POST /oauth2/update-client",
  "POST /oauth2/delete-client",
  "GET /oauth2/get-client",
  "GET /oauth2/get-clients",
  "POST /oauth2/client/rotate-secret",
  "POST /oauth2/client/rotate-keys",
  // Issue #145 (review of PR #267): resuming an authorization by request skipped the
  // consent rules (the return address, #99). Nothing of Shoko's calls it.
  "POST /oauth2/continue",
].sort();

interface Endpoint {
  path?: string;
  options?: { method?: string | string[]; metadata?: { SERVER_ONLY?: boolean } };
}

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
let endpoints: { key: string; path: string; methods: string[] }[];
beforeAll(async () => {
  // With the Google client configured: the widest set of endpoints Shoko ever serves.
  h = await setupDashboardTest({
    GOOGLE_CLIENT_ID: "inventory.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "inventory-secret-0001",
    FAKE_GOOGLE_URL: "http://localhost:4198",
  });
  endpoints = Object.values(h.auth.api as unknown as Record<string, Endpoint>)
    .filter((e) => typeof e.path === "string" && !e.options?.metadata?.SERVER_ONLY)
    .map((e) => {
      const methods = ([] as string[]).concat(e.options?.method ?? "GET");
      return { key: `${methods.join(",")} ${e.path}`, path: e.path!, methods };
    });
});

describe("Better Auth endpoints", () => {
  it("are exactly the ones decided here: reachable, or switched off", () => {
    const off = new Set<string>(DISABLED_PATHS);
    const reachable = endpoints.filter((e) => !off.has(e.path)).map((e) => e.key);
    expect([...new Set(reachable)].sort()).toEqual(REACHABLE);
    const disabled = endpoints.filter((e) => off.has(e.path)).map((e) => e.key);
    expect(disabled.sort()).toEqual(SWITCHED_OFF);
    // Every switched-off path names an endpoint that exists (no typo that disables nothing).
    expect([...off].sort()).toEqual([...new Set(SWITCHED_OFF.map((k) => k.split(" ")[1]!))].sort());
  });

  it("answers 404 for every switched-off endpoint, signed in or not, however the path is spelled", async () => {
    const person = await h.signUp("Inventory");
    const cookie = person.headers.get("cookie")!;
    for (const key of SWITCHED_OFF) {
      const [method, path] = key.split(" ") as [string, string];
      for (const spelled of [path, `${path}/`, `${path}?x=1`, path.toUpperCase(), `/${path}`]) {
        for (const headers of [{}, { cookie }] as Record<string, string>[]) {
          const res = await h.auth.handler(
            new Request(`${WEB}/api/auth${spelled}`, {
              method,
              redirect: "manual",
              headers: { Origin: WEB, "Content-Type": "application/json", ...headers },
              ...(method === "POST" ? { body: JSON.stringify({ providerId: "google" }) } : {}),
            }),
          );
          expect(res.status, `${method} ${spelled}`).toBe(404);
        }
      }
    }
  });

  it("server-only endpoints are not routes", async () => {
    for (const path of [
      "/set-password",
      "/sign-jwt",
      "/verify-jwt",
      "/admin/oauth2/create-client",
    ]) {
      const res = await h.auth.handler(
        new Request(`${WEB}/api/auth${path}`, {
          method: "POST",
          headers: { Origin: WEB, "Content-Type": "application/json" },
          body: "{}",
        }),
      );
      expect(res.status, path).toBe(404);
    }
  });

  it("change-email and delete-user stay off: Shoko configures neither", async () => {
    const person = await h.signUp("Unchanged");
    const post = (path: string, body: unknown) =>
      h.auth.handler(
        new Request(`${WEB}/api/auth${path}`, {
          method: "POST",
          headers: {
            Origin: WEB,
            "Content-Type": "application/json",
            cookie: person.headers.get("cookie")!,
          },
          body: JSON.stringify(body),
        }),
      );
    expect((await post("/change-email", { newEmail: "other@example.test" })).status).toBe(400);
    expect((await post("/delete-user", {})).status).toBe(404);
    const session = await h.auth.api.getSession({ headers: person.headers });
    expect(session!.user.email).toBe(person.email);
  });
});
