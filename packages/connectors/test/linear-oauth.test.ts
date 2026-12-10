/**
 * Issue #35: Linear's descriptor in the generic connection flow, against recorded HTTP.
 * The authorization request (PKCE S256, `read`, consent shown every time), the code
 * exchange and refresh with the client in the form body, a grant whose scope is not
 * exactly `read` refused in every shape Linear may send it, the account read over GraphQL
 * (only Linear's refusal of the token reads as refused), teams paged into the picker, the
 * library a team becomes, and the "OAuthApp revoked" webhook verified before it is read.
 */
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseConfig } from "@shoko/config";
import {
  assertGrantedScopes,
  authorizationUrl,
  boundedResources,
  connectionProviders,
  exchangeAuthorizationCode,
  LINEAR_ENDPOINTS,
  linearProvider,
  OAuthFlowError,
  pkceChallenge,
  readLinearWebhook,
  refreshAccessToken,
  revokeToken,
  TOKEN_CALL,
  TOKEN_CALL_MAX_MS,
} from "../src/index";
import { fakeSleep, json, mockFetch, on, type Call } from "./helpers";

const CLIENT = { clientId: "lin-client-0001", clientSecret: "lin-client-secret-0001" };
const CALLBACK = "https://stillshoko.com/api/connections/linear/callback";
const provider = linearProvider(CLIENT);
const form = (call: Call) => Object.fromEntries(new URLSearchParams(call.body as string));

describe("Linear descriptor", () => {
  it("uses Linear's endpoints, which no configuration can change", () => {
    expect(LINEAR_ENDPOINTS).toEqual({
      authorize: "https://linear.app/oauth/authorize",
      token: "https://api.linear.app/oauth/token",
      revoke: "https://api.linear.app/oauth/revoke",
      graphql: "https://api.linear.app/graphql",
    });
    expect(Object.isFrozen(LINEAR_ENDPOINTS)).toBe(true);
    // Configuration supplies the client and the webhook secret, and nothing else: every
    // variable that could name a URL is set, and the endpoints stay Linear's.
    const config = parseConfig({
      DATABASE_URL: "postgres://x@localhost/x",
      BETTER_AUTH_SECRET: "x".repeat(40),
      WORKER_SHARED_SECRET: "w".repeat(24),
      LINEAR_OAUTH_CLIENT_ID: CLIENT.clientId,
      LINEAR_OAUTH_CLIENT_SECRET: CLIENT.clientSecret,
      LINEAR_WEBHOOK_SIGNING_SECRET: "lin_wh_signing_secret_0001",
      FAKE_OAUTH_URL: "http://localhost:4010",
      FAKE_OAUTH_CLIENT_ID: "shoko-dev",
      FAKE_OAUTH_CLIENT_SECRET: "fake-client-secret-0001",
    });
    expect(Object.keys(config.connections.linear!).sort()).toEqual([
      "clientId",
      "clientSecret",
      "webhookSecret",
    ]);
    const linear = connectionProviders(config).get("linear")!;
    expect(linear).toMatchObject({
      id: "linear",
      label: "Linear",
      sourceTypes: ["linear"],
      authorizeUrl: LINEAR_ENDPOINTS.authorize,
      tokenUrl: LINEAR_ENDPOINTS.token,
      revokeUrl: LINEAR_ENDPOINTS.revoke,
      scopes: ["read"],
      pkce: true,
      clientAuth: "body",
      client: { id: CLIENT.clientId, secret: CLIENT.clientSecret },
      refreshReuseWindowMs: 30 * 60_000,
      refreshTokenTtlMs: 30 * 24 * 60 * 60_000,
    });
    expect(linear.issuer).toBeUndefined();
    expect(linear.connectorConfig).toBeUndefined();
    expect(linear.revocationWebhook).toBeDefined();
    // Without a webhook secret there is no webhook; without a client, no Linear.
    expect(linearProvider(CLIENT).revocationWebhook).toBeUndefined();
    expect(connectionProviders({ connections: { fake: null, linear: null } }).has("linear")).toBe(
      false,
    );
  });

  it("asks for read only, with PKCE S256, and has Linear show its consent page every time", () => {
    const url = new URL(
      authorizationUrl(provider, { redirectUri: CALLBACK, state: "st", codeChallenge: "ch" }),
    );
    expect(url.origin + url.pathname).toBe(LINEAR_ENDPOINTS.authorize);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      prompt: "consent",
      response_type: "code",
      client_id: CLIENT.clientId,
      redirect_uri: CALLBACK,
      scope: "read",
      state: "st",
      code_challenge: "ch",
      code_challenge_method: "S256",
    });
    // No `actor`: the default user actor reads what the person who authorized can read.
    expect(url.searchParams.has("actor")).toBe(false);
  });

  it("exchanges the code with the verifier and the client in the body, and sends no Authorization header", async () => {
    const { fetch, calls } = mockFetch(
      on("POST", "/oauth/token", () =>
        json({
          access_token: "lin_oauth_access_0001",
          token_type: "Bearer",
          expires_in: 86399,
          scope: "read",
          refresh_token: "lin_refresh_0001",
        }),
      ),
    );
    const tokens = await exchangeAuthorizationCode(
      provider,
      { code: "the-code", redirectUri: CALLBACK, codeVerifier: "the-verifier" },
      { fetch },
    );
    expect(tokens).toEqual({
      accessToken: "lin_oauth_access_0001",
      refreshToken: "lin_refresh_0001",
      expiresInMs: 86_399_000,
      refreshExpiresInMs: null,
      scopes: ["read"],
    });
    expect(calls[0]!.url.href).toBe(LINEAR_ENDPOINTS.token);
    expect(calls[0]!.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(calls[0]!.headers.authorization).toBeUndefined();
    expect(form(calls[0]!)).toEqual({
      grant_type: "authorization_code",
      code: "the-code",
      redirect_uri: CALLBACK,
      code_verifier: "the-verifier",
      client_id: CLIENT.clientId,
      client_secret: CLIENT.clientSecret,
    });
    expect(pkceChallenge("the-verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("refuses a grant whose scope is not exactly read, as a string or as a list", async () => {
    const granted = async (scope: unknown) => {
      const { fetch } = mockFetch(
        on("POST", "/oauth/token", () =>
          json({ access_token: "a", token_type: "Bearer", scope, refresh_token: "r" }),
        ),
      );
      const tokens = await exchangeAuthorizationCode(
        provider,
        { code: "c", redirectUri: CALLBACK, codeVerifier: "v" },
        { fetch },
      );
      return () => assertGrantedScopes(provider, tokens.scopes);
    };
    expect(await granted("read")).not.toThrow();
    // Linear's applications from before 2023-12-01 send the scope as a list.
    expect(await granted(["read"])).not.toThrow();
    for (const scope of [
      "read write",
      ["read", "write"],
      "write",
      ["admin"],
      "",
      [],
      // Not a shape Shoko can check: never "as requested".
      { read: true },
      [1],
      7,
    ]) {
      const check = await granted(scope);
      expect(check, JSON.stringify(scope)).toThrow(OAuthFlowError);
      expect(check, JSON.stringify(scope)).toThrow(/scope_mismatch/);
    }
  });

  it("refreshes with the client in the body; invalid_grant is the grant's end, a limit or an outage is not", async () => {
    const answers = [
      json({
        access_token: "lin_oauth_access_0002",
        token_type: "Bearer",
        expires_in: 86399,
        scope: "read",
        refresh_token: "lin_refresh_0002",
      }),
      json({ error: "invalid_grant" }, 400),
      json({ error: "rate_limited" }, 429, { "retry-after": "1" }),
      json({ error: "invalid_client" }, 401),
    ];
    const { fetch, calls } = mockFetch(on("POST", "/oauth/token", () => answers.shift()!));
    const deps = { fetch, ...fakeSleep() };
    expect(await refreshAccessToken(provider, "lin_refresh_0001", deps)).toMatchObject({
      accessToken: "lin_oauth_access_0002",
      refreshToken: "lin_refresh_0002",
    });
    expect(form(calls[0]!)).toEqual({
      grant_type: "refresh_token",
      refresh_token: "lin_refresh_0001",
      client_id: CLIENT.clientId,
      client_secret: CLIENT.clientSecret,
    });
    await expect(refreshAccessToken(provider, "r", deps)).rejects.toMatchObject({
      reason: "invalid_grant",
    });
    // The client retries a 429 itself; whatever it ends with says nothing about the grant.
    const limited = mockFetch(
      on("POST", "/oauth/token", () =>
        json({ error: "rate_limited" }, 429, { "retry-after": "1" }),
      ),
    );
    await expect(
      refreshAccessToken(provider, "r", { fetch: limited.fetch, ...fakeSleep() }),
    ).rejects.toMatchObject({ reason: "unavailable" });
    expect(limited.calls.length).toBeGreaterThan(1);
  });

  it("bounds every token call the worker makes under the connection's lock (#47, item 2)", async () => {
    // Two attempts of at most 5 s and at most 2 s between them: 12 s at the most.
    expect(TOKEN_CALL).toEqual({ attempts: 2, timeoutMs: 5_000, maxWaitMs: 2_000 });
    expect(TOKEN_CALL_MAX_MS).toBe(12_000);
    const down = fakeSleep();
    let calls = 0;
    const fetch = async () => {
      calls++;
      throw new TypeError("fetch failed");
    };
    await expect(
      refreshAccessToken(provider, "r", { fetch, sleep: down.sleep }),
    ).rejects.toMatchObject({ reason: "unavailable" });
    expect(calls).toBe(2);
    expect(down.waits.every((ms) => ms <= TOKEN_CALL.maxWaitMs)).toBe(true);
    // A 5xx waits no longer than the bound; a Retry-After past it is not waited for at all.
    const slow = fakeSleep();
    const busy = mockFetch(
      on("POST", "/oauth/token", () => json({}, 503, { "retry-after": "60" })),
    );
    await expect(
      refreshAccessToken(provider, "r", { fetch: busy.fetch, sleep: slow.sleep }),
    ).rejects.toMatchObject({ reason: "unavailable" });
    expect(busy.calls).toHaveLength(2);
    expect(slow.waits).toEqual([TOKEN_CALL.maxWaitMs]);
    const limited = fakeSleep();
    const rate = mockFetch(
      on("POST", "/oauth/token", () => json({}, 429, { "retry-after": "60" })),
    );
    await expect(
      refreshAccessToken(provider, "r", { fetch: rate.fetch, sleep: limited.sleep }),
    ).rejects.toMatchObject({ reason: "unavailable" });
    expect(rate.calls).toHaveLength(1);
    expect(limited.waits).toEqual([]);
  });

  it("revokes with the token in the form and no Authorization header", async () => {
    const { fetch, calls } = mockFetch(on("POST", "/oauth/revoke", () => json({})));
    expect(await revokeToken(provider, "lin_refresh_0001", "refresh_token", { fetch })).toBe(
      "revoked",
    );
    expect(calls[0]!.url.href).toBe(LINEAR_ENDPOINTS.revoke);
    expect(calls[0]!.headers.authorization).toBeUndefined();
    expect(form(calls[0]!)).toEqual({
      token: "lin_refresh_0001",
      token_type_hint: "refresh_token",
      client_id: CLIENT.clientId,
      client_secret: CLIENT.clientSecret,
    });
    // Already revoked (400) is not worth another attempt; an outage is.
    const answers = [json({}, 400), json({}, 503)];
    const again = mockFetch(on("POST", "/oauth/revoke", () => answers.shift() ?? json({}, 503)));
    expect(await revokeToken(provider, "t", "access_token", { fetch: again.fetch })).toBe("failed");
    expect(
      await revokeToken(provider, "t", "access_token", {
        fetch: again.fetch,
        ...fakeSleep(),
      }),
    ).toBe("retry");
  });
});

describe("Linear account and teams", () => {
  const graphql = (reply: (call: Call) => Response) => mockFetch(on("POST", "/graphql", reply));

  it("reads the account with the token as Bearer: the workspace and the person who authorized", async () => {
    const { fetch, calls } = graphql(() =>
      json({
        data: {
          viewer: {
            id: "user-1",
            name: "Alice Example",
            organization: { id: "org-acme", name: "Acme", urlKey: "acme" },
          },
        },
      }),
    );
    expect(await provider.identity("lin_oauth_access_0001", { fetch })).toEqual({
      // What a grant can read depends on the person, so the person is part of the account:
      // another person's authorization of Acme is another connection (review of #540, R1).
      externalAccountId: "org-acme/user-1",
      displayName: "Acme",
      externalLogin: "Alice Example",
      metadata: { workspaceId: "org-acme", userId: "user-1", urlKey: "acme" },
    });
    expect(calls[0]!.url.href).toBe(LINEAR_ENDPOINTS.graphql);
    expect(calls[0]!.headers.authorization).toBe("Bearer lin_oauth_access_0001");
    expect((calls[0]!.body as { query: string }).query).toContain(
      "organization { id name urlKey }",
    );

    // A workspace without a name is shown by its URL key; without an id of the workspace or
    // of the person there is no account.
    const nameless = graphql(() =>
      json({ data: { viewer: { id: "u", organization: { id: "org-x", urlKey: "x" } } } }),
    );
    expect(await provider.identity("t", { fetch: nameless.fetch })).toMatchObject({
      externalAccountId: "org-x/u",
      displayName: "x",
      externalLogin: null,
      metadata: { urlKey: "x" },
    });
    const noId = graphql(() => json({ data: { viewer: { id: "u", organization: {} } } }));
    await expect(provider.identity("t", { fetch: noId.fetch })).rejects.toThrow(/organization id/);
    const noUser = graphql(() => json({ data: { viewer: { organization: { id: "org-x" } } } }));
    await expect(provider.identity("t", { fetch: noUser.fetch })).rejects.toThrow(/user id/);
  });

  it("only Linear's refusal of the token reads as refused: a 401, or AUTHENTICATION_ERROR", async () => {
    const refusedAs = async (response: () => Response) => {
      const { fetch } = graphql(response);
      try {
        await provider.identity("t", { fetch, ...fakeSleep() });
      } catch (error) {
        return (error as OAuthFlowError).reason;
      }
      return "accepted";
    };
    const authError = {
      errors: [
        { message: "Authentication required", extensions: { code: "AUTHENTICATION_ERROR" } },
      ],
    };
    expect(await refusedAs(() => json(authError, 400))).toBe("token_refused");
    expect(await refusedAs(() => json(authError, 200))).toBe("token_refused");
    expect(await refusedAs(() => json({}, 401))).toBe("token_refused");
    // A permission, a limit, an outage, an answer without data: nothing about the grant.
    expect(
      await refusedAs(() => json({ errors: [{ extensions: { code: "FORBIDDEN" } }] }, 403)),
    ).toBe("unavailable");
    expect(
      await refusedAs(() =>
        json({ errors: [{ extensions: { code: "RATELIMITED" } }] }, 429, { "retry-after": "1" }),
      ),
    ).toBe("unavailable");
    expect(await refusedAs(() => json({}, 500))).toBe("unavailable");
    expect(await refusedAs(() => json({ errors: [{ message: "x" }] }, 400))).toBe("unavailable");
    expect(await refusedAs(() => new Response("<html>", { status: 502 }))).toBe("unavailable");
    expect(
      await refusedAs(() => {
        throw new TypeError("fetch failed");
      }),
    ).toBe("unavailable");
  });

  it("lists every team the person can read, page by page, with its key as the hint", async () => {
    const pages: Record<string, unknown> = {
      first: {
        nodes: [
          { id: "t-eng", name: "Engineering", key: "ENG" },
          { id: "t-ops", name: "Operations", key: "OPS" },
        ],
        pageInfo: { hasNextPage: true, endCursor: "c1" },
      },
      c1: {
        nodes: [
          { id: "t-eng2", name: "Engineering", key: "ENG2" },
          { id: 5, name: "Broken" },
          { id: "t-nokey", name: "No key" },
        ],
        pageInfo: { hasNextPage: false, endCursor: null },
      },
    };
    const { fetch, calls } = graphql((call) => {
      const { variables } = call.body as { variables: { after: string | null; first: number } };
      return json({ data: { teams: pages[variables.after ?? "first"] } });
    });
    const teams = await provider.resources("tok", { fetch });
    expect(teams).toEqual([
      { id: "t-eng", name: "Engineering", hint: "ENG" },
      { id: "t-ops", name: "Operations", hint: "OPS" },
      { id: "t-eng2", name: "Engineering", hint: "ENG2" },
      { id: "t-nokey", name: "No key" },
    ]);
    expect(calls).toHaveLength(2);
    expect((calls[0]!.body as { variables: { first: number } }).variables.first).toBe(250);
    // Names are bounded like every provider's before they are stored or shown.
    expect(boundedResources([{ id: "t", name: "Eng‮ineering", hint: "E\nNG" }])).toEqual([
      { id: "t", name: "Engineering", hint: "E NG" },
    ]);
  });

  it("stops after four pages (the picker keeps 1000 rows)", async () => {
    let n = 0;
    const { fetch, calls } = graphql(() =>
      json({
        data: {
          teams: {
            nodes: [{ id: `t${n++}`, name: "T", key: "T" }],
            pageInfo: { hasNextPage: true, endCursor: `c${n}` },
          },
        },
      }),
    );
    expect(await provider.resources("tok", { fetch })).toHaveLength(4);
    expect(calls).toHaveLength(4);
  });

  it("makes a team the library <workspace>/<team>, read by the team's id", () => {
    const identity = {
      externalAccountId: "org-acme",
      displayName: "Acme",
      externalLogin: null,
      metadata: {},
    };
    expect(provider.library({ id: "t-eng", name: "Engineering", hint: "ENG" }, identity)).toEqual({
      name: "Acme/Engineering",
      sourceType: "linear",
      sourceConfig: { teamId: "t-eng", team: "Engineering", teamKey: "ENG" },
    });
    expect(provider.library({ id: "t-x", name: "X" }, identity).sourceConfig).toEqual({
      teamId: "t-x",
      team: "X",
    });
  });
});

describe("Linear's OAuthApp revoked webhook", () => {
  const SECRET = "lin_wh_signing_secret_0001";
  const NOW = Date.UTC(2026, 11, 10, 12);
  const body = (fields: Record<string, unknown> = {}) =>
    JSON.stringify({
      type: "OAuthApp",
      action: "revoked",
      oauthClientId: CLIENT.clientId,
      organizationId: "org-acme",
      createdAt: new Date(NOW).toISOString(),
      webhookTimestamp: NOW,
      webhookId: "wh-1",
      ...fields,
    });
  const sign = (text: string, secret = SECRET) =>
    createHmac("sha256", secret).update(text).digest("hex");
  const read = (text: string, signature: string | null, now = NOW) =>
    readLinearWebhook(SECRET, CLIENT.clientId, {
      body: text,
      headers: new Headers(signature === null ? {} : { "linear-signature": signature }),
      now,
    });

  it("names the workspace the application was removed from, once signed and fresh", () => {
    const text = body();
    expect(read(text, sign(text))).toEqual({ kind: "revoked", externalAccountId: "org-acme" });
    // Upper-case hex is the same signature.
    expect(read(text, sign(text).toUpperCase())).toMatchObject({ kind: "revoked" });
    // Through the descriptor, with the secret from configuration.
    const linear = linearProvider({ ...CLIENT, webhookSecret: SECRET });
    expect(
      linear.revocationWebhook!.read({
        body: text,
        headers: new Headers({ "linear-signature": sign(text) }),
        now: NOW,
      }),
    ).toEqual({ kind: "revoked", externalAccountId: "org-acme" });
  });

  it("refuses (401) anything unsigned, wrongly signed or altered; acknowledges a signed late one without acting (R4)", () => {
    const text = body();
    expect(read(text, null)).toEqual({ kind: "refused" });
    expect(read(text, "")).toEqual({ kind: "refused" });
    expect(read(text, `sha256=${sign(text)}`)).toEqual({ kind: "refused" });
    expect(read(text, sign(text, "another-secret-000000"))).toEqual({ kind: "refused" });
    expect(read(text, sign(text).slice(0, 62))).toEqual({ kind: "refused" });
    expect(read(body({ organizationId: "org-other" }), sign(text))).toEqual({ kind: "refused" });
    // Signed, but delivered after more than a minute (a retry after a cold start, a replay)
    // or from the future: Linear gets its 200, and nothing is done.
    expect(read(text, sign(text), NOW + 61_000)).toEqual({ kind: "ignored" });
    expect(read(text, sign(text), NOW - 61_000)).toEqual({ kind: "ignored" });
    expect(read(text, sign(text), NOW + 60_000)).toMatchObject({ kind: "revoked" });
    const untimed = body({ webhookTimestamp: undefined });
    expect(read(untimed, sign(untimed))).toEqual({ kind: "ignored" });
    const stringTime = body({ webhookTimestamp: String(NOW) });
    expect(read(stringTime, sign(stringTime))).toEqual({ kind: "ignored" });
    // Signed but not JSON, or JSON that is not an object.
    expect(read("not json", sign("not json"))).toEqual({ kind: "ignored" });
    expect(read("null", sign("null"))).toEqual({ kind: "ignored" });
  });

  it("acknowledges and ignores another event, another action or another application", () => {
    for (const fields of [
      { type: "Issue", action: "create" },
      { action: "created" },
      { oauthClientId: "someone-elses-app" },
      { organizationId: "" },
      { organizationId: 42 },
    ]) {
      const text = body(fields);
      expect(read(text, sign(text)), JSON.stringify(fields)).toEqual({ kind: "ignored" });
    }
  });
});
