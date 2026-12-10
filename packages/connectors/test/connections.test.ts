/**
 * D25, issue #30: the provider-independent OAuth client and token sealing, against the
 * fake provider; and the fake provider itself, which has to refuse what a real
 * authorization server refuses, or the flow's tests would prove nothing.
 */
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  assertGrantedScopes,
  authorizationUrl,
  boundedIdentity,
  boundedResources,
  isOneLine,
  nameKey,
  refusedCharacter,
  connectionProviders,
  connectionRemovedMessage,
  connectionStoppedMessage,
  connectionSuspendedMessage,
  createConnector,
  createFakeConnector,
  reconnectMessage,
  exchangeAuthorizationCode,
  fakeProvider,
  OAuthFlowError,
  openToken,
  pkceChallenge,
  providerGet,
  providerId,
  providerLabel,
  randomToken,
  refreshAccessToken,
  revokeToken,
  sealToken,
  type ConnectionProvider,
  type HttpDeps,
} from "../src/index";
import { FakeOAuthProvider } from "../src/testing/index";
import { ctx } from "./helpers";

const ISSUER = "http://localhost:4010";
const CALLBACK = "http://web.test/api/connections/fake/callback";
const CLIENT = { id: "shoko-dev", secret: "fake-client-secret-0001" };
const MINUTE = 60_000;

const provider: ConnectionProvider = fakeProvider({
  baseUrl: `${ISSUER}/`,
  clientId: CLIENT.id,
  clientSecret: CLIENT.secret,
});

function setup(options: { pkceRequired?: boolean; reuseWindowMs?: number } = {}) {
  const clock = { now: Date.UTC(2026, 10, 22) };
  const fake = new FakeOAuthProvider({
    issuer: ISSUER,
    clients: [{ ...CLIENT, redirectUris: [CALLBACK], pkceRequired: options.pkceRequired }],
    accounts: [
      {
        id: "acct-acme",
        name: "Acme",
        login: "alice@acme",
        spaces: [
          {
            id: "sp-eng",
            name: "Engineering",
            documents: ["a", "b", "c"].map((id) => ({
              id,
              path: `${id}.md`,
              title: id.toUpperCase(),
              content: `body ${id}`,
            })),
          },
          { id: "sp-empty", name: "Empty", parent: "Archive", documents: [] },
        ],
      },
      { id: "acct-beta", name: "Beta", login: "alice@beta", spaces: [] },
    ],
    now: () => clock.now,
    ...(options.reuseWindowMs === undefined ? {} : { reuseWindowMs: options.reuseWindowMs }),
  });
  const http: HttpDeps = { fetch: fake.fetch, sleep: async () => undefined, now: () => clock.now };
  return { clock, fake, http };
}

/** Authorize as a person would and exchange the code. */
async function grant(s: ReturnType<typeof setup>, accountId = "acct-acme") {
  const verifier = randomToken();
  const url = authorizationUrl(provider, {
    redirectUri: CALLBACK,
    state: "the-state",
    codeChallenge: pkceChallenge(verifier),
  });
  const back = await s.fake.approve(url, { accountId });
  const code = back.searchParams.get("code")!;
  const tokens = await exchangeAuthorizationCode(
    provider,
    { code, redirectUri: CALLBACK, codeVerifier: verifier },
    s.http,
  );
  return { url, back, code, verifier, tokens };
}

const failure = (reason: string) => ({ name: "OAuthFlowError", reason });

describe("the authorization request and the code exchange", () => {
  it("asks for exactly the provider's scopes with PKCE, and exchanges with the verifier and the client's credentials", async () => {
    const s = setup();
    const { url, back, tokens } = await grant(s);
    const request = new URL(url);
    expect(request.origin + request.pathname).toBe(`${ISSUER}/oauth/authorize`);
    expect(Object.fromEntries(request.searchParams)).toEqual({
      response_type: "code",
      client_id: CLIENT.id,
      redirect_uri: CALLBACK,
      scope: "read",
      state: "the-state",
      code_challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      code_challenge_method: "S256",
    });
    expect(Object.fromEntries(back.searchParams)).toEqual({
      state: "the-state",
      iss: ISSUER,
      code: expect.stringMatching(/^fkc_/),
    });
    expect(tokens).toEqual({
      accessToken: expect.stringMatching(/^fko_/),
      refreshToken: expect.stringMatching(/^fkr_/),
      expiresInMs: 60 * MINUTE,
      refreshExpiresInMs: null,
      scopes: ["read"],
    });
    const exchange = s.fake.calls.find((c) => c.path === "/oauth/token")!;
    expect(exchange.authorization).toBe(
      `Basic ${Buffer.from(`${CLIENT.id}:${CLIENT.secret}`).toString("base64")}`,
    );
    expect(exchange.params).not.toHaveProperty("client_secret");
    // Fixed extra parameters of a provider (Atlassian's audience and prompt) are sent too.
    const extra = new URL(
      authorizationUrl(
        { ...provider, scopes: [], pkce: false, authorizeParams: { audience: "api.example" } },
        { redirectUri: CALLBACK, state: "s", codeChallenge: null },
      ),
    );
    expect(Object.fromEntries(extra.searchParams)).toEqual({
      audience: "api.example",
      response_type: "code",
      client_id: CLIENT.id,
      redirect_uri: CALLBACK,
      state: "s",
    });
    expect(() =>
      authorizationUrl(provider, { redirectUri: CALLBACK, state: "s", codeChallenge: null }),
    ).toThrow(/PKCE/);
  });

  it("a code works once, only with its verifier and redirect URI, and only for a minute", async () => {
    const s = setup();
    const exchange = (code: string, verifier: string, redirectUri = CALLBACK) =>
      exchangeAuthorizationCode(provider, { code, redirectUri, codeVerifier: verifier }, s.http);
    const authorize = async () => {
      const verifier = randomToken();
      const back = await s.fake.approve(
        authorizationUrl(provider, {
          redirectUri: CALLBACK,
          state: "s",
          codeChallenge: pkceChallenge(verifier),
        }),
      );
      return { code: back.searchParams.get("code")!, verifier };
    };
    // Replay: refused, and what the first use issued is revoked (RFC 6749 4.1.2).
    const first = await grant(s);
    expect(s.fake.accepts(first.tokens.accessToken)).toBe(true);
    await expect(exchange(first.code, first.verifier)).rejects.toMatchObject(
      failure("exchange_failed"),
    );
    expect(s.fake.accepts(first.tokens.accessToken)).toBe(false);
    // Wrong verifier, wrong redirect URI, expired, unknown.
    const wrongVerifier = await authorize();
    await expect(exchange(wrongVerifier.code, randomToken())).rejects.toMatchObject(
      failure("exchange_failed"),
    );
    const wrongRedirect = await authorize();
    await expect(
      exchange(wrongRedirect.code, wrongRedirect.verifier, "http://web.test/other"),
    ).rejects.toMatchObject(failure("exchange_failed"));
    const late = await authorize();
    s.clock.now += 61_000;
    await expect(exchange(late.code, late.verifier)).rejects.toMatchObject(
      failure("exchange_failed"),
    );
    await expect(exchange("fkc_never-issued", randomToken())).rejects.toMatchObject(
      failure("exchange_failed"),
    );
    expect(s.fake.activeGrants()).toEqual([]);
  });

  it("tells a refused client, a failing provider and a malformed answer apart, without quoting the response", async () => {
    const s = setup();
    const { code, verifier } = await (async () => {
      const v = randomToken();
      const back = await s.fake.approve(
        authorizationUrl(provider, {
          redirectUri: CALLBACK,
          state: "s",
          codeChallenge: pkceChallenge(v),
        }),
      );
      return { code: back.searchParams.get("code")!, verifier: v };
    })();
    const input = { code, redirectUri: CALLBACK, codeVerifier: verifier };
    const wrongSecret = { ...provider, client: { id: CLIENT.id, secret: "not-the-secret-0000" } };
    const error = await exchangeAuthorizationCode(wrongSecret, input, s.http).catch((e) => e);
    expect(error).toMatchObject(failure("client_refused"));
    expect(String(error.message) + String(error.stack)).not.toContain("not-the-secret-0000");
    expect(error.message).not.toContain(code);

    s.fake.failNext("/oauth/token", 503, 2);
    await expect(exchangeAuthorizationCode(provider, input, s.http)).rejects.toMatchObject(
      failure("unavailable"),
    );
    s.fake.failNext("/oauth/token", 429, 2);
    await expect(exchangeAuthorizationCode(provider, input, s.http)).rejects.toMatchObject(
      failure("unavailable"),
    );
    // Answers that are not a bearer token set.
    const answering = (body: unknown, status = 200): HttpDeps => ({
      fetch: async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
    });
    await expect(
      exchangeAuthorizationCode(provider, input, answering({ token_type: "bearer" })),
    ).rejects.toMatchObject(failure("exchange_failed"));
    await expect(
      exchangeAuthorizationCode(
        provider,
        input,
        answering({ access_token: "x", token_type: "mac" }),
      ),
    ).rejects.toMatchObject(failure("exchange_failed"));
    await expect(
      exchangeAuthorizationCode(provider, input, answering({ error: "invalid_request" }, 400)),
    ).rejects.toMatchObject(failure("exchange_failed"));
    await expect(
      refreshAccessToken(provider, "r", answering({ error: "server_error" }, 400)),
    ).rejects.toMatchObject(failure("unavailable"));
    await expect(refreshAccessToken(provider, "r", answering({}))).rejects.toMatchObject(
      failure("unavailable"),
    );
    // Lifetimes as strings, a comma-separated scope, a refresh token's own lifetime.
    expect(
      await refreshAccessToken(
        provider,
        "r",
        answering({
          access_token: "a",
          expires_in: "3600",
          refresh_token_expires_in: 7776000,
          scope: "read,extra",
        }),
      ),
    ).toEqual({
      accessToken: "a",
      refreshToken: null,
      expiresInMs: 3_600_000,
      refreshExpiresInMs: 7_776_000_000,
      scopes: ["read", "extra"],
    });
    // The network itself fails.
    await expect(
      refreshAccessToken(provider, "r", {
        fetch: async () => {
          throw new TypeError("fetch failed");
        },
        sleep: async () => undefined,
      }),
    ).rejects.toMatchObject(failure("unavailable"));
  });

  it("accepts only the exact read-only scope set", () => {
    expect(() => assertGrantedScopes(provider, ["read"])).not.toThrow();
    // Not listed in the response means "as requested".
    expect(() => assertGrantedScopes(provider, null)).not.toThrow();
    for (const granted of [["read", "write"], ["write"], []]) {
      expect(() => assertGrantedScopes(provider, granted)).toThrow(OAuthFlowError);
    }
    const two = { ...provider, scopes: ["read:a", "read:b"] };
    expect(() => assertGrantedScopes(two, ["read:b", "read:a"])).not.toThrow();
    expect(() => assertGrantedScopes(two, ["read:a"])).toThrow(/scope_mismatch/);
  });
});

describe("refresh", () => {
  it("rotates: the new refresh token works, the old one only inside the reuse window", async () => {
    const s = setup({ reuseWindowMs: 10 * MINUTE });
    const { tokens } = await grant(s);
    const second = await refreshAccessToken(provider, tokens.refreshToken!, s.http);
    expect(second.refreshToken).not.toBe(tokens.refreshToken);
    expect(s.fake.accepts(second.accessToken)).toBe(true);
    // The answer was lost and Shoko asks again with the old token: the same successor.
    s.clock.now += 9 * MINUTE;
    const again = await refreshAccessToken(provider, tokens.refreshToken!, s.http);
    expect(again.refreshToken).toBe(second.refreshToken);
    // The successor works and rotates in turn.
    const third = await refreshAccessToken(provider, second.refreshToken!, s.http);
    expect(third.refreshToken).not.toBe(second.refreshToken);
    // After the window a replayed refresh token ends the whole grant.
    s.clock.now += 2 * MINUTE;
    await expect(refreshAccessToken(provider, tokens.refreshToken!, s.http)).rejects.toMatchObject(
      failure("invalid_grant"),
    );
    await expect(refreshAccessToken(provider, third.refreshToken!, s.http)).rejects.toMatchObject(
      failure("invalid_grant"),
    );
    expect(s.fake.accepts(third.accessToken)).toBe(false);
  });

  it("answers invalid_grant for an expired, revoked, unknown or another client's refresh token", async () => {
    const s = setup();
    const expired = await grant(s);
    s.fake.expireRefreshTokens();
    await expect(
      refreshAccessToken(provider, expired.tokens.refreshToken!, s.http),
    ).rejects.toMatchObject(failure("invalid_grant"));
    const revoked = await grant(s);
    s.fake.revokeGrants("acct-acme");
    await expect(
      refreshAccessToken(provider, revoked.tokens.refreshToken!, s.http),
    ).rejects.toMatchObject(failure("invalid_grant"));
    await expect(refreshAccessToken(provider, "fkr_unknown", s.http)).rejects.toMatchObject(
      failure("invalid_grant"),
    );
    // A provider that is down says nothing about the grant.
    const fine = await grant(s, "acct-beta");
    s.fake.failNext("/oauth/token", 500, 2);
    await expect(
      refreshAccessToken(provider, fine.tokens.refreshToken!, s.http),
    ).rejects.toMatchObject(failure("unavailable"));
    expect(
      (await refreshAccessToken(provider, fine.tokens.refreshToken!, s.http)).accessToken,
    ).toMatch(/^fko_/);
    await expect(
      s.fake
        .handle(
          new Request(`${ISSUER}/oauth/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "password",
              client_id: CLIENT.id,
              client_secret: CLIENT.secret,
            }),
          }),
        )
        .then((r) => r.json()),
    ).resolves.toEqual({ error: "unsupported_grant_type" });
  });

  it("providers without expiry or refresh tokens say so", async () => {
    const s = setup();
    s.fake.reportExpiry = false;
    s.fake.issueRefreshTokens = false;
    const { tokens } = await grant(s);
    expect(tokens).toMatchObject({ refreshToken: null, expiresInMs: null });
  });
});

describe("revocation", () => {
  it("revoking either token ends the grant; failures are told apart; no endpoint is not an error", async () => {
    const s = setup();
    const byRefresh = await grant(s);
    expect(
      await revokeToken(provider, byRefresh.tokens.refreshToken!, "refresh_token", s.http),
    ).toBe("revoked");
    expect(s.fake.accepts(byRefresh.tokens.accessToken)).toBe(false);
    const byAccess = await grant(s);
    expect(await revokeToken(provider, byAccess.tokens.accessToken, "access_token", s.http)).toBe(
      "revoked",
    );
    expect(s.fake.activeGrants()).toEqual([]);
    // RFC 7009: an unknown token is not an error.
    expect(await revokeToken(provider, "fkr_unknown", "refresh_token", s.http)).toBe("revoked");

    const live = await grant(s);
    s.fake.failNext("/oauth/revoke", 503, 2);
    expect(await revokeToken(provider, live.tokens.refreshToken!, "refresh_token", s.http)).toBe(
      "retry",
    );
    s.fake.loseNextResponse("/oauth/revoke", 2);
    const other = await grant(s, "acct-beta");
    expect(await revokeToken(provider, other.tokens.accessToken, "access_token", s.http)).toBe(
      "retry",
    );
    const wrongSecret = { ...provider, client: { id: CLIENT.id, secret: "not-the-secret-0000" } };
    expect(await revokeToken(wrongSecret, live.tokens.refreshToken!, "refresh_token", s.http)).toBe(
      "failed",
    );
    expect(s.fake.accepts(live.tokens.accessToken)).toBe(true);
    const calls = s.fake.calls.length;
    expect(
      await revokeToken({ ...provider, revokeUrl: null }, "anything", "access_token", s.http),
    ).toBe("not_supported");
    expect(s.fake.calls.length).toBe(calls);
  });
});

describe("the fake provider's authorization endpoint", () => {
  const query = (overrides: Record<string, string | null> = {}) => {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: CLIENT.id,
      redirect_uri: CALLBACK,
      scope: "read",
      state: "s",
      code_challenge: pkceChallenge("v"),
      code_challenge_method: "S256",
    });
    for (const [key, value] of Object.entries(overrides)) {
      if (value === null) params.delete(key);
      else params.set(key, value);
    }
    return `${ISSUER}/oauth/authorize?${params}`;
  };

  it("never redirects to an unregistered redirect URI or for an unknown client", async () => {
    const s = setup();
    for (const url of [
      query({ redirect_uri: "https://evil.example/callback" }),
      query({ redirect_uri: `${CALLBACK}/extra` }),
      query({ client_id: "someone-else" }),
    ]) {
      const res = await s.fake.handle(new Request(url));
      expect(res.status).toBe(400);
      expect(res.headers.get("location")).toBeNull();
      await expect(s.fake.approve(url)).rejects.toThrow(/refused/);
    }
  });

  it("sends other faults back to the client as errors with the state", async () => {
    const s = setup();
    const cases: Array<[string, string]> = [
      [query({ response_type: "token" }), "unsupported_response_type"],
      [query({ scope: "read admin" }), "invalid_scope"],
      [query({ scope: null }), "invalid_scope"],
      [query({ code_challenge: null }), "invalid_request"],
      [query({ code_challenge_method: "plain" }), "invalid_request"],
    ];
    for (const [url, error] of cases) {
      const res = await s.fake.handle(new Request(url));
      const location = new URL(res.headers.get("location")!);
      expect(location.origin + location.pathname).toBe(CALLBACK);
      expect(Object.fromEntries(location.searchParams)).toEqual({ error, state: "s", iss: ISSUER });
    }
    // A client registered without PKCE may leave the challenge out.
    const plain = setup({ pkceRequired: false });
    const back = await plain.fake.approve(
      query({ code_challenge: null, code_challenge_method: null }),
    );
    expect(back.searchParams.get("code")).toMatch(/^fkc_/);
  });

  it("shows a consent page that escapes what it echoes, and honours Cancel and the chosen account", async () => {
    const s = setup();
    const page = await s.fake.handle(new Request(query({ state: `"><script>alert(1)</script>` })));
    const html = await page.text();
    expect(page.headers.get("content-type")).toMatch(/text\/html/);
    expect(html).toContain("Allow Shoko to read?");
    expect(html).toContain("Acme (signed in as alice@acme)");
    expect(html).not.toContain("<script>alert(1)</script>");
    const denied = await s.fake.approve(query(), { deny: true });
    expect(Object.fromEntries(denied.searchParams)).toEqual({
      state: "s",
      iss: ISSUER,
      error: "access_denied",
    });
    const unknownAccount = await s.fake.approve(query(), { accountId: "acct-nobody" });
    expect(unknownAccount.searchParams.get("error")).toBe("access_denied");
    expect(s.fake.activeGrants()).toEqual([]);
  });

  it("has a page where a person revokes a grant or expires the access tokens", async () => {
    const s = setup();
    const empty = await (await s.fake.handle(new Request(`${ISSUER}/`))).text();
    expect(empty).toContain("No application has been authorized yet.");
    const { tokens } = await grant(s);
    const listed = await (await s.fake.handle(new Request(`${ISSUER}/`))).text();
    expect(listed).toContain("Acme");
    const grantId = /name="grant" value="([0-9a-f]+)"/.exec(listed)![1]!;
    const post = (path: string, body: Record<string, string> = {}) =>
      s.fake.handle(
        new Request(`${ISSUER}${path}`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(body),
        }),
      );
    expect((await post("/settings/expire")).status).toBe(302);
    expect(s.fake.accepts(tokens.accessToken)).toBe(false);
    const refreshed = await refreshAccessToken(provider, tokens.refreshToken!, s.http);
    expect(s.fake.accepts(refreshed.accessToken)).toBe(true);
    expect((await post("/settings/revoke", { grant: grantId })).headers.get("location")).toBe(
      `${ISSUER}/`,
    );
    expect(s.fake.accepts(refreshed.accessToken)).toBe(false);
    expect(await (await s.fake.handle(new Request(`${ISSUER}/`))).text()).toContain("revoked");
    await post("/settings/revoke", { grant: "unknown" });
    expect((await s.fake.handle(new Request(`${ISSUER}/nowhere`))).status).toBe(404);
    // The client's credentials may also come in the body, and a wrong secret is refused.
    const form = { token: "x", client_id: CLIENT.id };
    expect((await post("/oauth/revoke", { ...form, client_secret: CLIENT.secret })).status).toBe(
      200,
    );
    expect((await post("/oauth/revoke", { ...form, client_secret: "wrong" })).status).toBe(401);
    expect((await post("/oauth/revoke", { token: "x" })).status).toBe(401);
  });
});

describe("the provider descriptor and its API", () => {
  it("reads the account and what can be indexed with the token, and refuses a dead token", async () => {
    const s = setup();
    const { tokens } = await grant(s);
    const identity = await provider.identity(tokens.accessToken, s.http);
    expect(identity).toEqual({
      externalAccountId: "acct-acme",
      displayName: "Acme",
      externalLogin: "alice@acme",
      metadata: {},
    });
    const resources = await provider.resources(tokens.accessToken, s.http);
    expect(resources).toEqual([
      { id: "sp-eng", name: "Engineering" },
      // The folder a space is in is what tells it from another of the same name.
      { id: "sp-empty", name: "Empty", hint: "in Archive" },
    ]);
    expect(provider.resourceNoun).toEqual({ one: "space", many: "spaces" });
    expect(provider.library(resources[0]!, identity)).toEqual({
      name: "Acme/Engineering",
      sourceType: "fake",
      sourceConfig: { spaceId: "sp-eng", space: "Engineering" },
    });
    s.fake.expireAccessTokens();
    await expect(provider.identity(tokens.accessToken, s.http)).rejects.toMatchObject(
      failure("token_refused"),
    );
    await expect(provider.resources("fko_unknown", s.http)).rejects.toMatchObject(
      failure("token_refused"),
    );
    // Only a 401 means the token is refused: 403 (permission, rate limit), 429 and 5xx
    // say nothing about the grant.
    for (const status of [500, 429, 403]) {
      s.fake.failNext("/api/me", status, status === 403 ? 1 : 2);
      await expect(provider.identity(tokens.accessToken, s.http)).rejects.toMatchObject(
        failure("unavailable"),
      );
    }
    await expect(
      providerGet("Fake provider", `${ISSUER}/api/me`, "t", {
        fetch: async () => {
          throw new TypeError("fetch failed");
        },
        sleep: async () => undefined,
      }),
    ).rejects.toMatchObject(failure("unavailable"));
    // An answer that is not JSON, or lacks the account, is not an identity.
    await expect(
      providerGet("Fake provider", `${ISSUER}/api/me`, "t", {
        fetch: async () => new Response("<html>", { status: 200 }),
      }),
    ).rejects.toMatchObject(failure("unavailable"));
    await expect(
      provider.identity("t", { fetch: async () => new Response("{}", { status: 200 }) }),
    ).rejects.toThrow(/no account id/);
    expect(
      await provider.identity("t", {
        fetch: async () => new Response(JSON.stringify({ account: { id: "only-id" } })),
      }),
    ).toMatchObject({ displayName: "only-id", externalLogin: null });
    expect(
      await provider.resources("t", {
        fetch: async () =>
          new Response(JSON.stringify({ spaces: [{ id: 1 }, { id: "s", name: "S" }] })),
      }),
    ).toEqual([{ id: "s", name: "S" }]);
    expect(await provider.resources("t", { fetch: async () => new Response("{}") })).toEqual([]);
  });

  it("is registered only where it is configured", () => {
    expect([...connectionProviders({ connections: { fake: null, linear: null } }).keys()]).toEqual(
      [],
    );
    const configured = connectionProviders({
      connections: {
        fake: { baseUrl: ISSUER, clientId: CLIENT.id, clientSecret: CLIENT.secret },
        linear: null,
      },
    });
    expect([...configured.keys()]).toEqual(["fake"]);
    expect(configured.get("fake")).toMatchObject({
      authorizeUrl: `${ISSUER}/oauth/authorize`,
      tokenUrl: `${ISSUER}/oauth/token`,
      revokeUrl: `${ISSUER}/oauth/revoke`,
      scopes: ["read"],
      pkce: true,
      sourceTypes: ["fake"],
    });
  });
});

describe("the fake connector", () => {
  const config = { baseUrl: ISSUER, spaceId: "sp-eng" };

  it("lists a space in pages, as a delta too, and fetches documents with the access token", async () => {
    const s = setup();
    const { tokens } = await grant(s);
    const connector = createConnector("fake", s.http);
    const c = ctx(config, tokens.accessToken);
    await connector.validate(c);
    const first = await connector.list(c, null);
    expect(first.documents.map((d) => d.sourceId)).toEqual(["a", "b"]);
    expect(first.cursor).toEqual({ offset: 2 });
    const second = await connector.list(c, first.cursor);
    expect(second).toMatchObject({ documents: [{ sourceId: "c", path: "c.md" }], cursor: null });
    expect(first.documents[0]).toMatchObject({ title: "A", bytes: 6 });
    const delta = await connector.listChanges!(
      c,
      { cursor: null, lastSyncStartedAt: new Date() },
      null,
    );
    expect(delta).toMatchObject({ deletes: [], complete: false, cursor: { offset: 2 } });
    const document = await connector.fetch(c, first.documents[0]!);
    expect(document).toMatchObject({ sourceId: "a", content: "body a" });
    expect(await connector.fetch(c, { sourceId: "gone", path: "gone.md" })).toBeNull();
    expect(
      (await connector.list(ctx({ ...config, spaceId: "sp-empty" }, tokens.accessToken), null))
        .documents,
    ).toEqual([]);
    for (const call of s.fake.calls.filter((call) => call.path.startsWith("/api/"))) {
      expect(call.authorization).toBe(`Bearer ${tokens.accessToken}`);
    }
  });

  it("turns a refused token, a missing space, a failing provider and a missing connection into connector errors", async () => {
    const s = setup();
    const { tokens } = await grant(s);
    const connector = createConnector("fake", s.http);
    const c = ctx(config, tokens.accessToken);
    await expect(connector.list(ctx(config, null), null)).rejects.toMatchObject({ kind: "config" });
    await expect(
      connector.list(ctx({ spaceId: "sp-eng" }, tokens.accessToken), null),
    ).rejects.toMatchObject({ kind: "config" });
    await expect(
      connector.list(ctx({ ...config, spaceId: "sp-nowhere" }, tokens.accessToken), null),
    ).rejects.toMatchObject({ kind: "not_found" });
    s.fake.failNext("/api/spaces/sp-eng/documents", 500, 3);
    await expect(connector.list(c, null)).rejects.toMatchObject({ kind: "unavailable" });
    s.fake.failNext("/api/documents/a", 500, 3);
    await expect(connector.fetch(c, { sourceId: "a", path: "a.md" })).rejects.toMatchObject({
      kind: "unavailable",
    });
    s.fake.revokeGrants();
    await expect(connector.list(c, null)).rejects.toMatchObject({ kind: "auth" });
    await expect(connector.fetch(c, { sourceId: "a", path: "a.md" })).rejects.toMatchObject({
      kind: "auth",
    });
  });

  it("a connector's own fake adds its API routes to the same server", async () => {
    const fake = new FakeOAuthProvider({
      issuer: ISSUER,
      clients: [{ ...CLIENT, redirectUris: [CALLBACK] }],
      accounts: [{ id: "acct", name: "A", login: "a", spaces: [] }],
      api: (request, account) =>
        new URL(request.url).pathname === "/api/vendor/teams"
          ? Response.json({ teams: [`${account?.name}-team`] })
          : null,
    });
    const s = { fake, http: { fetch: fake.fetch } as HttpDeps, clock: { now: 0 } };
    const { tokens } = await grant(s, "acct");
    const get = (path: string) =>
      fake.handle(
        new Request(`${ISSUER}${path}`, {
          headers: { authorization: `Bearer ${tokens.accessToken}` },
        }),
      );
    expect(await (await get("/api/vendor/teams")).json()).toEqual({ teams: ["A-team"] });
    expect((await get("/api/me")).status).toBe(200);
    expect((await get("/api/unknown")).status).toBe(404);
    expect((await fake.handle(new Request(`${ISSUER}/api/vendor/teams`))).status).toBe(401);
  });
});

describe("what a stopped connection says", () => {
  it("one text per state, and none while it works", () => {
    expect(connectionStoppedMessage("active", "Linear")).toBeNull();
    expect(connectionStoppedMessage("needs_reauth", "Linear")).toBe(reconnectMessage("Linear"));
    expect(connectionStoppedMessage("removed", "Linear")).toBe(connectionRemovedMessage("Linear"));
    expect(connectionStoppedMessage("suspended", "Linear")).toBe(
      connectionSuspendedMessage("Linear"),
    );
    expect(connectionSuspendedMessage("Linear")).toMatch(/suspended at Linear.*stays searchable/);
  });
});

describe("a source that refuses while the provider vouches for the token", () => {
  it("the fake provider's switch: documents answer 401, the account and the listing of spaces do not", async () => {
    const s = setup();
    const { tokens } = await grant(s);
    s.fake.refuseDocuments = true;
    expect((await provider.identity(tokens.accessToken, s.http)).externalAccountId).toBe(
      "acct-acme",
    );
    expect(await provider.resources(tokens.accessToken, s.http)).toHaveLength(2);
    const source = {
      config: { baseUrl: ISSUER, spaceId: "sp-eng" },
      credential: tokens.accessToken,
      signal: new AbortController().signal,
    };
    await expect(createFakeConnector(s.http).list(source, null)).rejects.toMatchObject({
      kind: "auth",
    });
    // The switch on its settings page turns it off again.
    await s.fake.handle(new Request(`${ISSUER}/settings/refuse`, { method: "POST" }));
    expect(s.fake.refuseDocuments).toBe(false);
    expect((await createFakeConnector(s.http).list(source, null)).documents).toHaveLength(2);
    expect(await (await s.fake.handle(new Request(`${ISSUER}/`))).text()).toMatch(
      /Refuse every request for documents/,
    );
  });
});

describe("token sealing", () => {
  const k1 = { key: randomBytes(32), keyId: "k1" };
  const k2 = { key: randomBytes(32), keyId: "k2" };

  it("round-trips, and never contains the token", () => {
    const sealed = sealToken("fkr_the-refresh-token", "conn-1", "refresh", k1);
    expect(sealed.includes(Buffer.from("fkr_the-refresh-token"))).toBe(false);
    expect(openToken(sealed, "conn-1", "refresh", "k1", [k2, k1])).toBe("fkr_the-refresh-token");
  });

  it("a ciphertext moved to another connection's row, or to the other token column, does not decrypt", () => {
    const sealed = sealToken("fkr_the-refresh-token", "conn-1", "refresh", k1);
    expect(() => openToken(sealed, "conn-2", "refresh", "k1", [k1])).toThrow();
    expect(() => openToken(sealed, "conn-1", "access", "k1", [k1])).toThrow();
    // Nor is it a library credential (D15's ciphertexts are bound to a library id).
    expect(() => openToken(sealed, "conn-1", "refresh", "k2", [k1, k2])).toThrow();
    expect(() => openToken(sealed, "conn-1", "refresh", "k9", [k1])).toThrow(/k9/);
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => openToken(tampered, "conn-1", "refresh", "k1", [k1])).toThrow();
  });
});

describe("text a provider supplies (reviewer L2)", () => {
  it("a label is one printable line, shortened in the middle by whole characters", () => {
    expect(providerLabel("  Acme\r\n\tEngineering  ")).toBe("Acme Engineering");
    expect(providerLabel("a\u0000b\u200Bc\u202Ed\u2028e\u2029f")).toBe("a bcd e f");
    // What separated words leaves a space; what has no width leaves nothing.
    expect(providerLabel("co\u00ADop\u200B store\ttoday")).toBe("coop store today");
    expect(providerLabel("x".repeat(500))).toHaveLength(100);
    expect(providerLabel("x".repeat(500), 140)).toHaveLength(140);
    expect(providerLabel("x".repeat(100))).toBe("x".repeat(100));
    // Issue #52 (L5): both ends are kept, so names that differ only at the end stay apart.
    expect(providerLabel(`${"a".repeat(120)} volume A`, 21)).toBe("aaaaaaaaaa…a volume A");
    expect(providerLabel("abcdefghij", 6)).toBe("abc…ij");
    // Shortened twice (a resource's name, then the library name built from it): one mark.
    const once = providerLabel(`${"a".repeat(60)}${"b".repeat(60)}`, 41);
    expect(once).toBe(`${"a".repeat(20)}…${"b".repeat(20)}`);
    expect(providerLabel(`Owner/${once}`, 31)).toBe(`Owner/${"a".repeat(9)}…${"b".repeat(15)}`);
    expect(providerLabel(`${"x".repeat(40)}${once}`, 31)).toBe(
      `${"x".repeat(15)}…${"b".repeat(15)}`,
    );
    expect(providerLabel("a…b…c and a long tail of words", 12)).toBe("a…l of words");
    // An emoji is two UTF-16 units: never cut in half, never over the cap.
    expect(providerLabel("😀".repeat(80))).toBe(`${"😀".repeat(25)}…${"😀".repeat(24)}`);
    expect(providerLabel("ab 😀", 4)).toBe("ab…");
    // Nor is a sequence of joined emoji: it stays whole or goes.
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    expect(providerLabel(`${family}${"x".repeat(20)}${family}`, 20)).toBe(`${family}xx…x${family}`);
    expect(providerLabel(`xxxx${family}`, 6)).toBe("xxx…");
    for (const nothing of [undefined, null, 7, {}, "", " \n "]) {
      expect(providerLabel(nothing)).toBe("");
    }
    expect(providerLabel("Ünïcödé 名前")).toBe("Ünïcödé 名前");
  });

  // Issue #52 (reviewer's observation): one rule for names, typed or supplied.
  it("keeps a joiner where emoji and scripts need it, and nowhere else", () => {
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    const kept = [
      family,
      "\u{1F3F3}\uFE0F\u200D\u{1F308}", // a flag: variation selector, joiner, rainbow
      "\u{1F469}\u{1F3FD}\u200D\u{1F4BB}", // a skin tone before the joiner
      "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645", // Persian, non-joiner
      "\u0915\u094D\u200D\u0937", // Devanagari, joiner after a virama
      "\u0DC1\u0DCA\u200D\u0DBB\u0DD3", // Sinhala "sri"
    ];
    for (const text of kept) {
      expect(isOneLine(text), text).toBe(true);
      expect(providerLabel(`a ${text} b`), text).toBe(`a ${text} b`);
    }
    const refused = [
      "ig\u200Cnore", // between Latin letters: invisible, and a look-alike of "ignore"
      "pay\u200Dpal",
      `\u200D${family}`,
      `${family}\u200D`,
      "\u{1F468}\u200D x", // a joiner that joins nothing
      "\u0645\u200C m", // a script letter on one side only
      "a\u200Bb", // zero-width space
      "a\u2060b", // word joiner
      "a\u00ADb", // soft hyphen
      "a\u202Eb", // bidi override
      "a\u2066b", // bidi isolate
      "a\u200Fb", // right-to-left mark
      "a\uFEFFb",
      "a\u{E0041}b", // tag characters: invisible ASCII
      "\u{1F3F4}\u{E0067}\u{E0062}\u{E007F}", // also inside a flag sequence
      "a\nb",
      "a\tb",
      "a\u0000b",
      "a\u2028b",
      "a\uE000b", // private use
    ];
    for (const text of refused) expect(isOneLine(text), JSON.stringify(text)).toBe(false);
    expect(providerLabel("ig\u200Cnore")).toBe("ignore");
    expect(providerLabel(`${family}\u200D\u200D`)).toBe(family);
    // Asked twice: the patterns keep no position between calls.
    expect(isOneLine(family)).toBe(true);
    expect(isOneLine(family)).toBe(true);
    expect(isOneLine("plain words, 123 (ok) é 名前")).toBe(true);
  });

  // Issue #29, from the review of PR #54: what only makes two names look alike is refused
  // or folded away.
  it("refuses a joiner that changes nothing a reader sees, and letters that draw nothing", () => {
    const refused = [
      "\u0661\u200D\u0662", // between Arabic-Indic digits
      "\u0640\u200C\u0640", // between tatweels
      "\u0628\u200C\u0640", // a letter and a tatweel
      "\u0628\u200C\u060C", // a letter and a comma
      "a\u3164b", // Hangul filler
      "\u3164",
      "a\u2800b", // blank braille pattern
      "a\u115Fb",
      "a\u1160b",
      "a\uFFA0b",
      "a\u17B4b",
    ];
    for (const text of refused) expect(isOneLine(text), JSON.stringify(text)).toBe(false);
    // Review of PR #58: marks and selectors that are letters or marks by category and
    // drawn as nothing. A name never holds one, so none can hide after a tag.
    const ignorable = [
      "tag [sp-1]\uFE0F", // the emoji selector where no emoji is
      "a\uFE00b",
      "a\u034Fb", // combining grapheme joiner
      "a\u180Bb", // Mongolian free variation selector
      "a\u{E0100}b", // variation selector supplement
      "1\uFE0F", // a keycap's selector without its keycap
    ];
    for (const text of ignorable) expect(isOneLine(text), JSON.stringify(text)).toBe(false);
    expect(providerLabel("Meeting notes [sp-1]\uFE0F\u034F")).toBe("Meeting notes [sp-1]");
    expect(refusedCharacter("x]\uFE0F")).toEqual({
      what: "a variation selector",
      codePoint: "U+FE0F",
      after: "x]",
    });
    expect(refusedCharacter("a\u034Fb")).toMatchObject({ what: "a combining grapheme joiner" });
    // Where an emoji needs its selector, it stays.
    for (const text of [
      "I \u2764\uFE0F docs",
      "step 1\uFE0F\u20E3",
      "\u{1F3F3}\uFE0F\u200D\u{1F308}",
    ]) {
      expect(isOneLine(text), JSON.stringify(text)).toBe(true);
      expect(providerLabel(text)).toBe(text);
    }
    // What a name may hold never changes what it is compared as, beyond the kept few.
    for (const text of [...refused, ...ignorable]) {
      const label = providerLabel(text);
      expect(isOneLine(label), JSON.stringify(text)).toBe(true);
    }
    expect(providerLabel("\u3164")).toBe("");
    expect(providerLabel("a\u2800b")).toBe("a b");
  });

  it("says which character it refuses, and where", () => {
    expect(refusedCharacter("plain name")).toBeNull();
    expect(refusedCharacter("zero\u200Bwidth")).toEqual({
      what: "a zero-width space",
      codePoint: "U+200B",
      after: "zero",
    });
    expect(refusedCharacter("two\nlines")).toMatchObject({ what: "a line break", after: "two" });
    expect(refusedCharacter("\tx")).toEqual({ what: "a tab", codePoint: "U+0009", after: "" });
    expect(refusedCharacter("x\u202Ey")).toMatchObject({
      what: "a text-direction control",
      codePoint: "U+202E",
    });
    expect(refusedCharacter("x\u2067y")).toMatchObject({ what: "a text-direction control" });
    expect(refusedCharacter("t\u{E0041}")).toMatchObject({
      what: "an invisible tag character",
      codePoint: "U+E0041",
    });
    expect(refusedCharacter("a\u0000")).toMatchObject({ what: "a control character" });
    expect(refusedCharacter("a\u0085")).toMatchObject({ what: "a control character" });
    expect(refusedCharacter("a\u2061")).toMatchObject({ what: "an invisible character" });
    expect(refusedCharacter("pay\u200Dpal")).toMatchObject({ what: "a zero-width joiner" });
    // Only the last visible characters before it, and nothing invisible among them.
    expect(refusedCharacter(`${"x".repeat(30)}\u200B\u200B`)!.after).toBe("x".repeat(20));
    expect(refusedCharacter("a\u200B\u200Bb")).toMatchObject({ after: "a" });
  });

  it("two names with one key look the same to a reader", () => {
    const same: Array<[string, string]> = [
      ["Acme/Notes", "acme/NOTES"],
      ["Acme/Notes", "\uFF21cme/Notes"], // a full-width A
      ["Acme  Notes", " Acme Notes "],
      ["\u2764\uFE0F", "\u2764"], // a variation selector
      ["\u0645\u06CC\u200C\u062E", "\u0645\u06CC\u062E"], // a non-joiner
      ["\u{1F468}\u200D\u{1F469}", "\u{1F468}\u{1F469}"],
      ["office", "o\uFB03ce"], // a ligature
    ];
    for (const [a, b] of same) expect(nameKey(a), `${a} / ${b}`).toBe(nameKey(b));
    expect(nameKey("Notes A")).not.toBe(nameKey("Notes B"));
    expect(nameKey("\u0645\u06CC")).not.toBe(nameKey("\u0645\u06CC\u062E"));
  });

  it("an id is kept exactly or refused", () => {
    expect(providerId("T-123_abc")).toBe("T-123_abc");
    expect(providerId("x".repeat(200))).toHaveLength(200);
    for (const bad of ["", "x".repeat(201), "a\nb", "a\u200Bb", 7, null, undefined]) {
      expect(providerId(bad), String(bad)).toBeNull();
    }
    // Checked twice: the pattern keeps no position between calls.
    expect(providerId("a\nb")).toBeNull();
    expect(providerId("a\nb")).toBeNull();
  });

  it("an identity and a resource list are bounded as a whole", () => {
    expect(
      boundedIdentity({
        externalAccountId: "acct",
        displayName: "\n",
        externalLogin: " ",
        metadata: { sites: ["a"] },
      }),
    ).toEqual({
      externalAccountId: "acct",
      displayName: "acct",
      externalLogin: null,
      metadata: { sites: ["a"] },
    });
    expect(
      boundedIdentity({
        externalAccountId: "acct",
        displayName: "A",
        externalLogin: "a@a",
        metadata: { blob: "x".repeat(5000) },
      })!.metadata,
    ).toEqual({});
    expect(
      boundedIdentity({
        externalAccountId: "",
        displayName: "A",
        externalLogin: null,
        metadata: {},
      }),
    ).toBeNull();
    expect(
      boundedResources([
        { id: "1", name: "One\nline" },
        { id: "1", name: "again" },
        { id: "", name: "no id" },
        { id: "2", name: "" },
      ]),
    ).toEqual([
      { id: "1", name: "One line" },
      { id: "2", name: "2" },
    ]);
    // A resource's name is kept up to 300 characters, so the picker can show it whole.
    expect(
      boundedResources([
        { id: "1", name: "n".repeat(300) },
        { id: "2", name: "n".repeat(301) },
      ]).map((r) => r.name),
    ).toEqual(["n".repeat(300), `${"n".repeat(150)}…${"n".repeat(149)}`]);
    // What tells two apart is bounded like every other provider text, and left out when
    // nothing is left of it.
    expect(
      boundedResources([
        { id: "1", name: "Notes", hint: "in  Engineering\n" },
        { id: "2", name: "Notes", hint: "\u200B" },
        { id: "3", name: "Notes", hint: "h".repeat(90) },
      ]),
    ).toEqual([
      { id: "1", name: "Notes", hint: "in Engineering" },
      { id: "2", name: "Notes" },
      { id: "3", name: "Notes", hint: `${"h".repeat(20)}…${"h".repeat(19)}` },
    ]);
  });
});
