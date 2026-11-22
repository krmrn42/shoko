/**
 * Password reset (launch gap A): the request answers the same for every address, is limited
 * per address, the link lands on /reset-password with a single-use token that expires, the
 * sign-up password policy applies, every session ends, and OAuth grants stay (except on an
 * account whose address was never verified: there the reset proves the inbox, verifies it,
 * and disconnects what was approved before).
 */
import { createHash, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { authServerMetadata, disconnectEverythingAfterReset, resetTokenState } from "@shoko/auth";
import { RESET_REQUESTS_PER_ADDRESS_PER_HOUR } from "@shoko/auth/limits";
import { createTokenVerifier } from "@shoko/auth/verify";
import { schema } from "@shoko/db";
import { createAgent, createApiKey } from "../lib/dashboard/agents";
import { setupDashboardTest, WEB } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
beforeAll(async () => {
  h = await setupDashboardTest();
});

const NEW_PASSWORD = "a-brand-new-password";

const post = (path: string, body: unknown, cookie?: string) =>
  h.auth.handler(
    new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );

async function signInWith(email: string, password: string) {
  return post("/sign-in/email", { email, password });
}

/** Ask for a reset link and return the token from the email. */
async function requestToken(email: string): Promise<string> {
  const res = await post("/request-password-reset", { email });
  expect(res.status).toBe(200);
  const link = new URL(h.linkFor(email, "/reset-password"));
  return link.searchParams.get("token")!;
}

async function sessionsOf(userId: string) {
  return h.db.select().from(schema.sessions).where(eq(schema.sessions.userId, userId));
}

/** An MCP client connected by `cookie`'s user, the way Claude or Cursor connects. */
async function connectClient(cookie: string) {
  const metadata = (await (
    await authServerMetadata(h.auth)(new Request(`${WEB}/.well-known/oauth-authorization-server`))
  ).json()) as Record<string, string>;
  const redirectUri = "http://127.0.0.1:8765/callback";
  const reg = await h.auth.handler(
    new Request(metadata.registration_endpoint!, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Reset test client",
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      }),
    }),
  );
  const { client_id: clientId } = (await reg.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const authorize = new URL(metadata.authorization_endpoint!);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid offline_access libraries:read",
    state: "s",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: h.config.mcp.resource,
  }).toString();
  const authz = await h.auth.handler(
    new Request(authorize, {
      headers: { cookie, Accept: "text/html", "Sec-Fetch-Mode": "navigate" },
      redirect: "manual",
    }),
  );
  const consentUrl = new URL(authz.headers.get("location")!, WEB);
  expect(consentUrl.pathname).toBe("/consent");
  const consent = await post(
    "/oauth2/consent",
    { accept: true, oauth_query: consentUrl.search.slice(1) },
    cookie,
  );
  const code = new URL(((await consent.json()) as { url: string }).url).searchParams.get("code")!;
  const tokenRequest = (fields: Record<string, string>) =>
    h.auth.handler(
      new Request(metadata.token_endpoint!, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: clientId,
          resource: h.config.mcp.resource,
          ...fields,
        }),
      }),
    );
  const tokens = (await (
    await tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    })
  ).json()) as { access_token: string; refresh_token: string };
  expect(tokens.refresh_token).toBeTruthy();
  const refresh = () =>
    tokenRequest({ grant_type: "refresh_token", refresh_token: tokens.refresh_token });
  return { clientId, accessToken: tokens.access_token, refresh };
}

const verifier = () =>
  createTokenVerifier({
    db: h.db,
    issuer: h.config.auth.issuer,
    resource: h.config.mcp.resource,
    apiKeyPepper: h.config.auth.apiKeyPepper,
  });

describe("requesting a reset link", () => {
  it("answers the same for a known and an unknown address, and emails only the known one", async () => {
    const person = await h.signUp("Known");
    const unknown = `nobody-${randomBytes(3).toString("hex")}@example.test`;
    const before = h.outbox.length;
    const a = await post("/request-password-reset", { email: person.email });
    const b = await post("/request-password-reset", { email: unknown });
    expect(a.status).toBe(200);
    expect(b.status).toBe(a.status);
    expect(await b.json()).toEqual(await a.json());
    const sent = h.outbox.slice(before);
    expect(sent.map((m) => m.to)).toEqual([person.email]);
    expect(sent[0]!.subject).toBe("Reset your Shoko password");
    // The link lands on the web page with the token, on WEB_PUBLIC_URL.
    expect(h.linkFor(person.email, "/reset-password")).toMatch(
      new RegExp(`^${WEB}/reset-password\\?token=[A-Za-z0-9_-]+$`),
    );
    expect(sent[0]!.text).toContain("1 hour");
  });

  it("limits requests per address, for known and unknown addresses alike", async () => {
    const person = await h.signUp("Limited");
    const unknown = `ghost-${randomBytes(3).toString("hex")}@example.test`;
    for (const email of [person.email, unknown]) {
      const statuses: number[] = [];
      for (let i = 0; i <= RESET_REQUESTS_PER_ADDRESS_PER_HOUR; i++) {
        statuses.push((await post("/request-password-reset", { email })).status);
      }
      expect(statuses).toEqual([200, 200, 200, 429]);
    }
    const refusals = await Promise.all(
      [person.email, unknown].map(async (email) =>
        (await post("/request-password-reset", { email })).json(),
      ),
    );
    expect(refusals[0]).toEqual(refusals[1]);
    expect(refusals[0]).toMatchObject({ code: "TOO_MANY_EMAILS" });
  });
});

describe("setting the new password", () => {
  it("enforces the policy, signs out everywhere and works only once", async () => {
    const person = await h.signUp("Resetter");
    // Two more sessions, e.g. a laptop and a phone.
    await signInWith(person.email, "a-long-test-password");
    await signInWith(person.email, "a-long-test-password");
    expect((await sessionsOf(person.userId)).length).toBe(3);

    const token = await requestToken(person.email);
    expect(await resetTokenState(h.auth, token)).toBe("valid");

    // Same policy as sign-up: at least 10, at most 128 characters. The token survives.
    const short = await post("/reset-password", { token, newPassword: "too-short" });
    expect(short.status).toBe(400);
    expect(await short.json()).toMatchObject({ code: "PASSWORD_TOO_SHORT" });
    const long = await post("/reset-password", { token, newPassword: "x".repeat(129) });
    expect(await long.json()).toMatchObject({ code: "PASSWORD_TOO_LONG" });
    expect(await resetTokenState(h.auth, token)).toBe("valid");

    const ok = await post("/reset-password", { token, newPassword: NEW_PASSWORD });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: true, disconnectToken: expect.any(String) });

    // Every session is gone; the old cookie no longer works.
    expect(await sessionsOf(person.userId)).toEqual([]);
    expect(await h.auth.api.getSession({ headers: person.headers })).toBeNull();
    expect((await signInWith(person.email, "a-long-test-password")).status).toBe(401);
    expect((await signInWith(person.email, NEW_PASSWORD)).status).toBe(200);

    // Single use.
    expect(await resetTokenState(h.auth, token)).toBe("invalid");
    const again = await post("/reset-password", { token, newPassword: "yet-another-password" });
    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ code: "INVALID_TOKEN" });
    expect((await signInWith(person.email, NEW_PASSWORD)).status).toBe(200);
  });

  it("refuses an expired token", async () => {
    const person = await h.signUp("Late");
    const token = await requestToken(person.email);
    const expired = await h.db
      .update(schema.verifications)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.verifications.identifier, `reset-password:${token}`))
      .returning({ id: schema.verifications.id });
    expect(expired).toHaveLength(1);
    expect(await resetTokenState(h.auth, token)).toBe("expired");
    const res = await post("/reset-password", { token, newPassword: NEW_PASSWORD });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_TOKEN" });
    expect((await signInWith(person.email, "a-long-test-password")).status).toBe(200);
  });

  it("the link lasts one hour", async () => {
    const person = await h.signUp("Hour");
    const token = await requestToken(person.email);
    const [row] = await h.db
      .select({ expiresAt: schema.verifications.expiresAt })
      .from(schema.verifications)
      .where(eq(schema.verifications.identifier, `reset-password:${token}`));
    const minutes = (row!.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(58);
    expect(minutes).toBeLessThanOrEqual(60);
  });

  it("leaves a verified account's OAuth consents and refresh tokens as they are", async () => {
    const person = await h.signUp("Agents");
    const client = await connectClient(person.headers.get("cookie")!);
    await verifier().verifyAccessToken(client.accessToken);
    const consentsBefore = await h.db
      .select()
      .from(schema.oauthConsents)
      .where(eq(schema.oauthConsents.userId, person.userId));
    expect(consentsBefore).toHaveLength(1);

    const token = await requestToken(person.email);
    const res = await post("/reset-password", { token, newPassword: NEW_PASSWORD });
    expect(await res.json()).toEqual({ status: true, disconnectToken: expect.any(String) });
    expect(await sessionsOf(person.userId)).toEqual([]);

    const consentsAfter = await h.db
      .select()
      .from(schema.oauthConsents)
      .where(eq(schema.oauthConsents.userId, person.userId));
    expect(consentsAfter).toEqual(consentsBefore);
    const liveRefresh = await h.db
      .select()
      .from(schema.oauthRefreshTokens)
      .where(
        and(
          eq(schema.oauthRefreshTokens.userId, person.userId),
          isNull(schema.oauthRefreshTokens.revoked),
        ),
      );
    expect(liveRefresh).toHaveLength(1);
    // The agent keeps working: its access token verifies and its refresh token refreshes.
    await verifier().verifyAccessToken(client.accessToken);
    const refreshed = await client.refresh();
    expect(refreshed.status).toBe(200);
  });

  it("verifies an unverified address and revokes what it set up before", async () => {
    // Since N1 an unverified account has no session, so it cannot connect anything; an
    // account from before that rule could. Make one: connect, then mark it unverified.
    const person = await h.signUp("Squatted");
    const client = await connectClient(person.headers.get("cookie")!);
    const agent = await createAgent(h.ctxFor(person), { name: "squatter-bot" });
    const key = await createApiKey(h.ctxFor(person), agent.id);
    await h.db
      .update(schema.users)
      .set({ emailVerified: false })
      .where(eq(schema.users.id, person.userId));
    const token = await requestToken(person.email);
    const res = await post("/reset-password", { token, newPassword: NEW_PASSWORD });
    expect(await res.json()).toEqual({
      status: true,
      agentsDisconnected: true,
      // F1: the reset verified the address, so it signs the person in.
      signedIn: true,
      disconnectToken: expect.any(String),
    });
    expect(res.headers.getSetCookie().some((c) => c.includes("session_token"))).toBe(true);
    // The only session is the one just created; the old ones are gone.
    expect(await sessionsOf(person.userId)).toHaveLength(1);
    await expect(verifier().verifyApiKey(key.key)).rejects.toThrow();

    const [user] = await h.db
      .select({ verified: schema.users.emailVerified })
      .from(schema.users)
      .where(eq(schema.users.id, person.userId));
    expect(user!.verified).toBe(true);
    expect(
      await h.db
        .select()
        .from(schema.oauthConsents)
        .where(eq(schema.oauthConsents.userId, person.userId)),
    ).toEqual([]);
    await expect(verifier().verifyAccessToken(client.accessToken)).rejects.toThrow();
    expect((await client.refresh()).status).toBe(400);
  });
});

describe("disconnecting everything after a reset (I-8)", () => {
  it("the success page's token disconnects every agent and revokes the account's keys, once", async () => {
    const person = await h.signUp("Compromised");
    const client = await connectClient(person.headers.get("cookie")!);
    const agent = await createAgent(h.ctxFor(person), { name: "bot" });
    const key = await createApiKey(h.ctxFor(person), agent.id);
    await verifier().verifyApiKey(key.key);

    const token = await requestToken(person.email);
    const res = await post("/reset-password", { token, newPassword: NEW_PASSWORD });
    const { disconnectToken } = (await res.json()) as { disconnectToken: string };
    // Nothing is disconnected until the person asks.
    await verifier().verifyAccessToken(client.accessToken);

    expect(await disconnectEverythingAfterReset(h.db, disconnectToken)).toEqual({
      oauth: 2,
      apiKeys: 1,
    });
    await expect(verifier().verifyAccessToken(client.accessToken)).rejects.toThrow();
    expect((await client.refresh()).status).toBe(400);
    await expect(verifier().verifyApiKey(key.key)).rejects.toThrow();
    // Single use, and unknown tokens do nothing.
    expect(await disconnectEverythingAfterReset(h.db, disconnectToken)).toBe(false);
    expect(await disconnectEverythingAfterReset(h.db, "made-up")).toBe(false);
  });

  it("the token expires after 15 minutes", async () => {
    const person = await h.signUp("Slow");
    const token = await requestToken(person.email);
    const res = await post("/reset-password", { token, newPassword: NEW_PASSWORD });
    const { disconnectToken } = (await res.json()) as { disconnectToken: string };
    await h.db
      .update(schema.verifications)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.verifications.value, person.userId));
    expect(await disconnectEverythingAfterReset(h.db, disconnectToken)).toBe(false);
  });
});
