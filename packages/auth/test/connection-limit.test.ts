/**
 * Issue #296 (D10): a connection of a client registered through open registration (DCR)
 * ends a fixed time after the authorization that started it, whether or not it refreshed
 * in between. Before, every refresh started a new 30 days, so one Allow pressed by mistake
 * for an impersonating client gave it read access with no end: its program refreshes every
 * hour. A client with a Client ID Metadata Document (an `https` client id) keeps the old
 * rule: each refresh token lasts 30 days from its issue, with rotation.
 *
 * Through Better Auth's real token endpoint, against Postgres, with the clock moved.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { parseConfig } from "@shoko/config";
import { schema } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import {
  DCR_CONNECTION_LIMIT_S,
  REFRESH_TOKEN_EXPIRES_IN_S,
  limitedConnection,
} from "../src/connection-limit";
import { hashStoredToken } from "../src/revocation";
import { createAuth } from "../src/server";

const served = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@better-auth/cimd/node", () => ({
  fetchClientMetadataResource: async (url: string) => {
    const body = served.get(url);
    return body === undefined
      ? new Response("not found", { status: 404 })
      : new Response(JSON.stringify(body), {
          status: 200,
          headers: { "Content-Type": "application/json", "Cache-Control": "max-age=60" },
        });
  },
}));

const WEB = "http://web.test";
const t = await setupTestDatabase();
afterAll(() => t.close());
await t.truncateAll();
const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0296",
  WORKER_SHARED_SECRET: "test-worker-secret-0296",
  WEB_PUBLIC_URL: WEB,
  MCP_PUBLIC_URL: "http://localhost:3993",
});
const outbox: Array<{ to: string; text: string }> = [];
const auth = createAuth({
  config,
  db: t.db,
  nextjs: false,
  sendEmail: async (message) => void outbox.push(message),
});

const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;
const LIMIT = DCR_CONNECTION_LIMIT_S * SECOND;
const THIRTY_DAYS = 30 * DAY;

const LOOPBACK = "http://127.0.0.1:53682/callback";
const CIMD_ID = "https://docs.example.org/oauth/client.json";
served.set(CIMD_ID, {
  client_id: CIMD_ID,
  client_name: "Docs helper",
  redirect_uris: [LOOPBACK],
  token_endpoint_auth_method: "none",
});

// The clock only moves forward across the file: Better Auth's signing keys and sessions are
// dated, and each test starts a day after the last one ended.
let clock = Date.parse("2027-03-01T09:00:00Z");
function setClock(ms: number) {
  clock = ms;
  vi.setSystemTime(new Date(ms));
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setClock(clock + DAY);
});
afterEach(() => {
  vi.useRealTimers();
});

const cookiesOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

interface Person {
  userId: string;
  email: string;
  cookie: string;
}

/** Sign up, and open the emailed link in the same browser, which signs in. */
async function signUp(name: string): Promise<Person> {
  const email = `${name.toLowerCase()}-${randomBytes(4).toString("hex")}@example.test`;
  const signedUp = await auth.handler(
    new Request(`${WEB}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB },
      body: JSON.stringify({ name, email, password: "a-long-test-password" }),
    }),
  );
  expect(signedUp.ok).toBe(true);
  const link = outbox
    .filter((m) => m.to === email)
    .flatMap((m) => m.text.match(/https?:\/\/\S+\/verify-email\S+/g) ?? [])
    .pop()!;
  const verified = await auth.handler(
    new Request(link, { redirect: "manual", headers: { cookie: cookiesOf(signedUp) } }),
  );
  const cookie = cookiesOf(verified);
  expect(cookie).toContain("session_token");
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  return { userId: session!.user.id, email, cookie };
}

/** Sign in again in the browser, as a person whose session ended does. */
async function signIn(person: Person): Promise<Person> {
  const res = await auth.handler(
    new Request(`${WEB}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB },
      body: JSON.stringify({ email: person.email, password: "a-long-test-password" }),
    }),
  );
  expect(res.ok).toBe(true);
  return { ...person, cookie: cookiesOf(res) };
}

interface Client {
  id: string;
  /** Set for a confidential client, which authenticates with HTTP Basic. */
  secret?: string;
}

/** A client registered through `POST /oauth2/register`, as Cursor registers (public). */
async function registerClient(): Promise<string> {
  return (await registerDcr("none")).id;
}

async function registerDcr(method: "none" | "client_secret_basic"): Promise<Client> {
  const res = await auth.handler(
    new Request(`${WEB}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Local docs helper",
        redirect_uris: [LOOPBACK],
        token_endpoint_auth_method: method,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      }),
    }),
  );
  expect(res.status).toBe(201);
  const body = (await res.json()) as { client_id: string; client_secret?: string };
  return { id: body.client_id, secret: body.client_secret };
}

async function destination(res: Response): Promise<URL> {
  const location = res.headers.get("location");
  if (location) return new URL(location, WEB);
  return new URL(((await res.json()) as { url: string }).url, WEB);
}

interface Connection {
  clientId: string;
  secret?: string;
  /** The refresh token the client holds now. */
  refreshToken: string;
  /** When the code was exchanged: the start of the connection. */
  startedAt: number;
}

/**
 * The client's authorization link, opened in the person's browser (with `prompt`, if given,
 * as a link someone else planted would). Where the browser goes, and the PKCE verifier.
 */
async function openLink(person: Person, clientId: string, prompt?: string) {
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL(`${WEB}/api/auth/oauth2/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: LOOPBACK,
    scope: "openid offline_access libraries:read",
    state: "x",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: config.mcp.resource,
    ...(prompt ? { prompt } : {}),
  }).toString();
  const to = await destination(
    await auth.handler(
      new Request(url, {
        headers: {
          cookie: person.cookie,
          Accept: "text/html",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Dest": "document",
        },
        redirect: "manual",
      }),
    ),
  );
  return { to, verifier };
}

const isConsentPage = (to: URL) => to.origin === WEB && to.pathname === "/consent";
/** A code at the client's own address: the client is connected without the person's Allow. */
const codeAtClient = (to: URL) =>
  to.toString().startsWith(LOOPBACK) ? to.searchParams.get("code") : null;

/**
 * The person connects the client: its authorization link in their browser, Allow on the
 * consent page if it is shown, and the code exchanged at the token endpoint.
 */
async function connect(person: Person, clientId: string, secret?: string): Promise<Connection> {
  const opened = await openLink(person, clientId);
  const { verifier } = opened;
  let { to } = opened;
  if (isConsentPage(to)) {
    const session = await auth.api.getSession({
      headers: new Headers({ cookie: person.cookie }),
      query: { disableCookieCache: true },
    });
    to = await destination(
      await auth.handler(
        new Request(`${WEB}/api/auth/oauth2/consent`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: WEB,
            cookie: person.cookie,
            "x-shoko-organization": String(session?.session.activeOrganizationId ?? ""),
          },
          body: JSON.stringify({ accept: true, oauth_query: to.search.slice(1) }),
        }),
      ),
    );
  }
  const code = to.searchParams.get("code");
  expect(code, `expected a code, went to ${to}`).toBeTruthy();
  const connection = { clientId, secret, refreshToken: "", startedAt: Date.now() };
  const res = await token(connection, {
    grant_type: "authorization_code",
    code: code!,
    redirect_uri: LOOPBACK,
    code_verifier: verifier,
    resource: config.mcp.resource,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  connection.refreshToken = res.body.refresh_token!;
  return connection;
}

interface TokenAnswer {
  status: number;
  body: {
    access_token?: string;
    refresh_token?: string;
    error?: string;
    error_description?: string;
  };
}

/** A request to the token endpoint as `client`: its id in the body, or HTTP Basic. */
async function token(
  client: { clientId: string; secret?: string },
  params: Record<string, string>,
): Promise<TokenAnswer> {
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (client.secret) {
    const basic = `${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.secret)}`;
    headers.Authorization = `Basic ${Buffer.from(basic).toString("base64")}`;
  } else {
    params = { ...params, client_id: client.clientId };
  }
  const res = await auth.handler(
    new Request(`${WEB}/api/auth/oauth2/token`, {
      method: "POST",
      headers,
      body: new URLSearchParams(params),
    }),
  );
  return { status: res.status, body: (await res.json()) as TokenAnswer["body"] };
}

/** The client refreshes; on success it holds the new refresh token. */
async function refresh(connection: Connection): Promise<TokenAnswer> {
  const answer = await token(connection, {
    grant_type: "refresh_token",
    refresh_token: connection.refreshToken,
    resource: config.mcp.resource,
  });
  if (answer.status === 200) connection.refreshToken = answer.body.refresh_token!;
  return answer;
}

/** The stored row of a refresh token. */
async function stored(refreshToken: string) {
  const [row] = await t.db
    .select()
    .from(schema.oauthRefreshTokens)
    .where(eq(schema.oauthRefreshTokens.token, hashStoredToken(refreshToken)));
  return row!;
}

function expectAccepted(answer: TokenAnswer) {
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  expect(answer.body.refresh_token).toBeTruthy();
  expect(answer.body.access_token).toBeTruthy();
}

/**
 * Refused as MCP clients read "sign in again" (kb/research/mcp-and-auth.md, 1.2). By this
 * rule, unless `byLimit` is false (Better Auth's own expiry, as for a CIMD client).
 */
function expectSignInAgain(answer: TokenAnswer, byLimit = true) {
  expect(answer.status, JSON.stringify(answer.body)).toBe(400);
  expect(answer.body.error).toBe("invalid_grant");
  if (byLimit) expect(answer.body.error_description).toMatch(/Sign in to Shoko again/);
  expect(answer.body.access_token).toBeUndefined();
  expect(answer.body.refresh_token).toBeUndefined();
}

/** Refresh every day up to (not past) `until`, each refresh accepted. */
async function refreshDailyUntil(connection: Connection, until: number) {
  while (clock + DAY < until) {
    setClock(clock + DAY);
    expectAccepted(await refresh(connection));
  }
}

describe("a client registered through open registration (DCR)", () => {
  it("the limit is 7 days, inside the 30 days a refresh token lasts", () => {
    expect(DCR_CONNECTION_LIMIT_S).toBe(7 * 24 * 60 * 60);
    // The limit is carried forward in each token's expiry, which holds only while a refresh
    // token would otherwise outlive it (connection-limit.ts).
    expect(REFRESH_TOKEN_EXPIRES_IN_S).toBe(30 * 24 * 60 * 60);
    expect(REFRESH_TOKEN_EXPIRES_IN_S).toBeGreaterThan(DCR_CONNECTION_LIMIT_S);
  });

  it("(a) refreshing daily: accepted just before the limit, refused just after it", async () => {
    const person = await signUp("Daily");
    const connection = await connect(person, await registerClient());
    const ends = connection.startedAt + LIMIT;
    await refreshDailyUntil(connection, ends);

    setClock(ends - SECOND);
    expectAccepted(await refresh(connection));
    // No refresh token issued to it expires later than the end of the connection.
    expect((await stored(connection.refreshToken)).expiresAt.getTime()).toBe(ends);

    setClock(ends + SECOND);
    expectSignInAgain(await refresh(connection));
  });

  it("every refresh token issued to it expires at the end of the connection, not 30 days on", async () => {
    const person = await signUp("Expiry");
    const connection = await connect(person, await registerClient());
    const ends = connection.startedAt + LIMIT;
    expect((await stored(connection.refreshToken)).expiresAt.getTime()).toBe(ends);
    for (let day = 1; day < 7; day++) {
      setClock(connection.startedAt + day * DAY);
      expectAccepted(await refresh(connection));
      expect((await stored(connection.refreshToken)).expiresAt.getTime()).toBe(ends);
    }
  });

  it("refused at the exact end of the connection", async () => {
    const person = await signUp("Exact");
    const connection = await connect(person, await registerClient());
    setClock(connection.startedAt + LIMIT);
    expectSignInAgain(await refresh(connection));
  });

  it("(b) idle past the limit: refused", async () => {
    const person = await signUp("Idle");
    const connection = await connect(person, await registerClient());
    setClock(connection.startedAt + LIMIT + SECOND);
    expectSignInAgain(await refresh(connection));
  });

  it("idle for most of the limit, then refreshing: accepted until the limit only", async () => {
    const person = await signUp("Late");
    const connection = await connect(person, await registerClient());
    setClock(connection.startedAt + 6 * DAY);
    expectAccepted(await refresh(connection));
    setClock(connection.startedAt + LIMIT + SECOND);
    expectSignInAgain(await refresh(connection));
  });

  it("(c) a new authorization of the same client by the same person starts a new limit", async () => {
    let person = await signUp("Again");
    const clientId = await registerClient();
    const first = await connect(person, clientId);
    setClock(first.startedAt + LIMIT + SECOND);
    expectSignInAgain(await refresh(first));

    // The client asks the person to sign in again; their browser session has ended too.
    person = await signIn(person);
    const second = await connect(person, clientId);
    const ends = second.startedAt + LIMIT;
    await refreshDailyUntil(second, ends);
    setClock(ends - SECOND);
    expectAccepted(await refresh(second));
    setClock(ends + SECOND);
    expectSignInAgain(await refresh(second));
  });

  it("a second connection of the same client keeps its own limit; the first ends on time", async () => {
    const person = await signUp("Two");
    const clientId = await registerClient();
    const first = await connect(person, clientId);
    setClock(first.startedAt + 3 * DAY);
    const second = await connect(person, clientId);
    expectAccepted(await refresh(first));

    setClock(first.startedAt + LIMIT + SECOND);
    expectSignInAgain(await refresh(first));
    expectAccepted(await refresh(second));
    setClock(second.startedAt + LIMIT + SECOND);
    expectSignInAgain(await refresh(second));
  });

  it("a client that revokes each replaced refresh token cannot push the limit back", async () => {
    // Revoking a rotated token deletes its row (revocation.ts), so the connection's first
    // token is gone; the end is carried by the expiry of each token issued since.
    const person = await signUp("Revoker");
    const connection = await connect(person, await registerClient());
    const ends = connection.startedAt + LIMIT;
    while (clock + DAY < ends) {
      setClock(clock + DAY);
      const replaced = connection.refreshToken;
      expectAccepted(await refresh(connection));
      const res = await auth.handler(
        new Request(`${WEB}/api/auth/oauth2/revoke`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token: replaced,
            token_type_hint: "refresh_token",
            client_id: connection.clientId,
          }),
        }),
      );
      expect(res.status).toBe(200);
    }
    const left = await t.db
      .select()
      .from(schema.oauthRefreshTokens)
      .where(eq(schema.oauthRefreshTokens.clientId, connection.clientId));
    expect(left).toHaveLength(1);
    expect(left[0]!.createdAt.getTime()).toBeGreaterThan(connection.startedAt);

    setClock(ends + SECOND);
    expectSignInAgain(await refresh(connection));
  });

  it("a confidential client authenticating with HTTP Basic is held to the same limit", async () => {
    const client = await registerDcr("client_secret_basic");
    expect(client.secret).toBeTruthy();
    const connection = await connect(await signUp("Basic"), client.id, client.secret);
    const ends = connection.startedAt + LIMIT;
    setClock(ends - SECOND);
    expectAccepted(await refresh(connection));
    expect((await stored(connection.refreshToken)).expiresAt.getTime()).toBe(ends);
    setClock(ends + SECOND);
    expectSignInAgain(await refresh(connection));
  });

  it("a refresh token presented by another client is judged by its own connection", async () => {
    const connection = await connect(await signUp("Other"), await registerClient());
    const other = await registerClient();
    setClock(connection.startedAt + LIMIT + SECOND);
    const answer = await token(
      { clientId: other },
      {
        grant_type: "refresh_token",
        refresh_token: connection.refreshToken,
        resource: config.mcp.resource,
      },
    );
    expectSignInAgain(answer);
  });

  it("after the end, connecting again needs the person's Allow: a planted link gets no code", async () => {
    let person = await signUp("Planted");
    const clientId = await registerClient();
    const first = await connect(person, clientId);
    setClock(first.startedAt + LIMIT + SECOND);
    expectSignInAgain(await refresh(first));

    // The person still uses Shoko in this browser; someone loads the client's link there.
    person = await signIn(person);
    const silent = await openLink(person, clientId, "none");
    expect(codeAtClient(silent.to), `went to ${silent.to}`).toBeNull();
    expect(silent.to.origin).toBe(WEB);
    // Without `prompt` the person is shown the consent page, and only their Allow connects.
    const asked = await openLink(person, clientId);
    expect(isConsentPage(asked.to), `went to ${asked.to}`).toBe(true);
    const second = await connect(person, clientId);
    expectAccepted(await refresh(second));
  });

  it("within 7 days of the Allow, connecting again needs no consent page", async () => {
    const person = await signUp("Within");
    const clientId = await registerClient();
    const first = await connect(person, clientId);
    setClock(first.startedAt + LIMIT - SECOND);
    expect(codeAtClient((await openLink(person, clientId)).to)).toBeTruthy();
  });

  it("one Allow, then the client's link loaded again and again: access ends within 14 days", async () => {
    // Review of PR #342, P1: before, each load after the end started a new 7 days with no
    // page, so one Allow lasted as long as someone kept loading the link.
    let person = await signUp("Loop");
    const clientId = await registerClient();
    const allowed = await connect(person, clientId);
    let connection = allowed;
    for (let round = 0; round < 4; round++) {
      await refreshDailyUntil(connection, connection.startedAt + LIMIT);
      setClock(connection.startedAt + LIMIT - SECOND);
      expectAccepted(await refresh(connection));
      person = await signIn(person);
      const silent = await openLink(person, clientId, "none");
      const code = codeAtClient(silent.to);
      if (!code) break;
      const next: Connection = { clientId, refreshToken: "", startedAt: Date.now() };
      const answer = await token(next, {
        grant_type: "authorization_code",
        code,
        redirect_uri: LOOPBACK,
        code_verifier: silent.verifier,
        resource: config.mcp.resource,
      });
      expectAccepted(answer);
      next.refreshToken = answer.body.refresh_token!;
      connection = next;
    }
    // One connection started without the page, just before the Allow's 7 days ran out.
    expect(connection).not.toBe(allowed);
    expect(connection.startedAt).toBeLessThan(allowed.startedAt + LIMIT);
    setClock(connection.startedAt + LIMIT + SECOND);
    expectSignInAgain(await refresh(connection));
    expect(clock - allowed.startedAt).toBeLessThanOrEqual(2 * LIMIT);
  });

  it("the refusal ends nothing else: another person's connection of the same client still works", async () => {
    const clientId = await registerClient();
    const early = await connect(await signUp("Early"), clientId);
    setClock(early.startedAt + 5 * DAY);
    const later = await connect(await signUp("Later"), clientId);
    setClock(early.startedAt + LIMIT + SECOND);
    expectSignInAgain(await refresh(early));
    expectAccepted(await refresh(later));
  });
});

describe("(e) a DCR refresh token stored before the change", () => {
  /** What the release before this one stored: 30 days from issue, whatever the client. */
  async function storedBeforeTheChange(refreshToken: string) {
    const row = await stored(refreshToken);
    const expiresAt = new Date(row.createdAt.getTime() + THIRTY_DAYS);
    await t.db
      .update(schema.oauthRefreshTokens)
      .set({ expiresAt })
      .where(eq(schema.oauthRefreshTokens.id, row.id));
    return { id: row.id, expiresAt };
  }

  it("is not rewritten, and its next refresh counts from the authorization", async () => {
    const person = await signUp("Before");
    const connection = await connect(person, await registerClient());
    const before = await storedBeforeTheChange(connection.refreshToken);
    const ends = connection.startedAt + LIMIT;

    setClock(connection.startedAt + 3 * DAY);
    const old = connection.refreshToken;
    expectAccepted(await refresh(connection));
    // The stored row keeps the expiry it was issued with; only the new token is limited.
    const row = await stored(old);
    expect(row.id).toBe(before.id);
    expect(row.expiresAt.getTime()).toBe(before.expiresAt.getTime());
    expect((await stored(connection.refreshToken)).expiresAt.getTime()).toBe(ends);

    setClock(ends + SECOND);
    expectSignInAgain(await refresh(connection));
  });

  it("with no authorization code recorded: the end still carries from token to token", async () => {
    // Better Auth records the code on every token it issues; a row without one is followed
    // through the token it replaced and the expiry each new token gets.
    const person = await signUp("NoCode");
    const connection = await connect(person, await registerClient());
    const ends = connection.startedAt + LIMIT;
    await t.db
      .update(schema.oauthRefreshTokens)
      .set({ authorizationCodeId: null })
      .where(eq(schema.oauthRefreshTokens.clientId, connection.clientId));
    await refreshDailyUntil(connection, ends);
    expect((await stored(connection.refreshToken)).authorizationCodeId).toBeNull();
    expect((await stored(connection.refreshToken)).expiresAt.getTime()).toBe(ends);
    setClock(ends + SECOND);
    expectSignInAgain(await refresh(connection));
  });

  it("past the end is refused even when the request names its client twice", async () => {
    // Review of PR #342, P2: with `client_id=<id>&client_id=` the hook read the empty value
    // and let Better Auth, which reads the first, rotate a token stored before the rule.
    const person = await signUp("Twice");
    const connection = await connect(person, await registerClient());
    await storedBeforeTheChange(connection.refreshToken);
    setClock(connection.startedAt + LIMIT + DAY);
    const res = await auth.handler(
      new Request(`${WEB}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `${new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: connection.refreshToken,
          resource: config.mcp.resource,
          client_id: connection.clientId,
        })}&client_id=`,
      }),
    );
    expectSignInAgain({ status: res.status, body: (await res.json()) as TokenAnswer["body"] });
  });

  it("whose connection is older than the limit is refused at its next refresh", async () => {
    const person = await signUp("Older");
    const connection = await connect(person, await registerClient());
    // It refreshed under the old rule for a while: each token 30 days from its issue.
    for (let day = 1; day <= 3; day++) {
      setClock(connection.startedAt + day * DAY);
      await storedBeforeTheChange(connection.refreshToken);
      expectAccepted(await refresh(connection));
    }
    await storedBeforeTheChange(connection.refreshToken);
    setClock(connection.startedAt + LIMIT + SECOND);
    expectSignInAgain(await refresh(connection));
  });
});

describe("(d) a client with a Client ID Metadata Document keeps today's rule", () => {
  it("refreshing keeps working past the DCR limit; each token lasts 30 days from its issue", async () => {
    const person = await signUp("Cimd");
    const connection = await connect(person, CIMD_ID);
    await refreshDailyUntil(connection, connection.startedAt + 3 * LIMIT);
    const row = await stored(connection.refreshToken);
    expect(row.expiresAt.getTime()).toBe(clock + THIRTY_DAYS);
  });

  it("connecting again after 7 days needs no consent page", async () => {
    let person = await signUp("CimdAgain");
    const first = await connect(person, CIMD_ID);
    setClock(first.startedAt + LIMIT + DAY);
    person = await signIn(person);
    expect(codeAtClient((await openLink(person, CIMD_ID)).to)).toBeTruthy();
  });

  it("idle for 30 days from its last refresh: accepted just before, refused just after", async () => {
    const person = await signUp("CimdIdle");
    const kept = await connect(person, CIMD_ID);
    const dropped = await connect(person, CIMD_ID);
    setClock(kept.startedAt + 10 * DAY);
    expectAccepted(await refresh(kept));
    expectAccepted(await refresh(dropped));
    const issued = clock;

    setClock(issued + THIRTY_DAYS - SECOND);
    expectAccepted(await refresh(kept));
    setClock(issued + THIRTY_DAYS + SECOND);
    expectSignInAgain(await refresh(dropped), false);
  });
});

describe("limitedConnection", () => {
  it("limits every client but one identified by an https metadata document", () => {
    expect(limitedConnection("aBcDeFgHiJkLmNoPqRsTuVwXyZaBcDeF")).toBe(true);
    expect(limitedConnection("http://docs.example.org/client.json")).toBe(true);
    expect(limitedConnection(CIMD_ID)).toBe(false);
  });
});
