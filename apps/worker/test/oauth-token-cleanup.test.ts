/**
 * Issue #352: nothing deleted an expired OAuth token row, so `oauth_refresh_tokens` grew by
 * one row per refresh of every connection, for good, and a client disconnected on the
 * Connect page that never called the token endpoint again kept its revoked rows, and so
 * was never deleted by the unused-client cleanup either.
 *
 * Now the tick deletes every refresh- and access-token row whose `expires_at` has passed,
 * revoked or not, and keeps every row that has not: Better Auth's reuse detection needs a
 * rotated (revoked) row until it expires. Through Better Auth's real endpoints, the
 * dashboard's `revokeConnection` and the worker's tick, against Postgres.
 */
import { createHash, randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { listConnections, revokeConnection } from "../../web/lib/dashboard/connections";
import { allowConsent, setupDashboardTest, WEB } from "../../web/test/helpers";
import {
  deleteExpiredOAuthTokens,
  deleteUnusedOAuthClients,
  EXPIRED_TOKEN_GRACE_MS,
} from "../src/maintenance/oauth-clients";
import { runTick } from "../src/tick";

// A client with a Client ID Metadata Document, served here instead of from its owner's site.
// Mocked by its file, which the worker cannot name as a package: `@shoko/auth` imports it.
const CIMD_ID = "https://docs.example.org/oauth/client.json";
vi.mock("../../../packages/auth/node_modules/@better-auth/cimd/dist/node.mjs", () => ({
  fetchClientMetadataResource: async () =>
    new Response(
      JSON.stringify({
        client_id: "https://docs.example.org/oauth/client.json",
        client_name: "Docs helper",
        redirect_uris: ["http://127.0.0.1:53682/callback"],
        token_endpoint_auth_method: "none",
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "max-age=60" },
      },
    ),
}));

type Harness = Awaited<ReturnType<typeof setupDashboardTest>>;
type Person = Awaited<ReturnType<Harness["signUp"]>>;

const LOOPBACK = "http://127.0.0.1:53682/callback";
const DAY = 24 * 60 * 60_000;
const RT = schema.oauthRefreshTokens;
const AT = schema.oauthAccessTokens;

let h: Harness;
const logs: string[] = [];
const logger = createLogger("test", "debug", {}, (line) => logs.push(line));

beforeAll(async () => {
  h = await setupDashboardTest();
});
beforeEach(async () => {
  logs.length = 0;
  // Keep the seeded MCP resource row and the signing keys; drop people, clients and grants.
  await h.db.execute(sql`TRUNCATE users, organizations, oauth_clients CASCADE`);
});
afterEach(() => {
  vi.useRealTimers();
});

/** The tick as Cloud Scheduler runs it, at `at`; fails the test if housekeeping failed. */
async function tick(at: Date) {
  const result = await runTick({
    db: h.db,
    logger,
    enqueue: async () => {},
    sliceBudgetMs: 60_000,
    now: () => at.getTime(),
  });
  expect(logs.filter((l) => l.includes("housekeeping failed"))).toEqual([]);
  return result;
}

/** `POST /oauth2/register` with no session, as Claude Code or Cursor registers itself. */
async function register(): Promise<string> {
  const res = await h.auth.handler(
    new Request(`${WEB}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Local docs helper",
        redirect_uris: [LOOPBACK],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      }),
    }),
  );
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
}

async function destination(res: Response): Promise<URL> {
  const location = res.headers.get("location");
  if (location) return new URL(location, WEB);
  return new URL(((await res.json()) as { url: string }).url, WEB);
}

const token = (fields: Record<string, string>) =>
  h.auth.handler(
    new Request(`${WEB}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...fields, resource: h.config.mcp.resource }),
    }),
  );

/**
 * Allow a client on the consent page and exchange the code: a connection. The client
 * registers itself unless its id is given.
 */
async function connect(person: Person, client?: string) {
  const clientId = client ?? (await register());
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
    resource: h.config.mcp.resource,
  }).toString();
  const cookie = person.headers.get("cookie")!;
  const page = await destination(
    await h.auth.handler(
      new Request(url, {
        headers: {
          cookie,
          Accept: "text/html",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Dest": "document",
        },
        redirect: "manual",
      }),
    ),
  );
  expect(page.pathname).toBe("/consent");
  const back = await destination(await allowConsent(h.auth, cookie, page.search.slice(1)));
  const code = back.searchParams.get("code");
  expect(code, `expected a code, went to ${back}`).toBeTruthy();
  const res = await token({
    grant_type: "authorization_code",
    code: code!,
    redirect_uri: LOOPBACK,
    client_id: clientId,
    code_verifier: verifier,
  });
  const body = (await res.json()) as { refresh_token?: string };
  expect(res.status, JSON.stringify(body)).toBe(200);
  return { clientId, refreshToken: body.refresh_token! };
}

async function refresh(clientId: string, refreshToken: string) {
  const res = await token({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
  });
  const body = (await res.json()) as { refresh_token?: string };
  return { status: res.status, refreshToken: body.refresh_token };
}

const refreshRows = (clientId: string) =>
  h.db.select().from(RT).where(eq(RT.clientId, clientId)).orderBy(RT.createdAt);
const clientExists = async (clientId: string) =>
  (
    await h.db
      .select({ id: schema.oauthClients.id })
      .from(schema.oauthClients)
      .where(eq(schema.oauthClients.clientId, clientId))
  ).length === 1;
const consents = (clientId: string) =>
  h.db.select().from(schema.oauthConsents).where(eq(schema.oauthConsents.clientId, clientId));

/** The latest `expires_at` among the client's refresh-token rows. */
async function lastExpiry(clientId: string): Promise<Date> {
  const rows = await refreshRows(clientId);
  expect(rows.length).toBeGreaterThan(0);
  return new Date(Math.max(...rows.map((r) => r.expiresAt.getTime())));
}

describe("a client disconnected on the Connect page that never calls again (a)", () => {
  it("loses its refresh rows once they expire, and then the client row, in the same tick", async () => {
    const person = await h.signUp("Leaver");
    const { clientId } = await connect(person);
    const [connection] = await listConnections(h.ctxFor(person));
    await revokeConnection(h.ctxFor(person), connection!.id);
    // Disconnect marks the rows revoked and keeps them (reuse detection, until expiry).
    const revoked = await refreshRows(clientId);
    expect(revoked).toHaveLength(1);
    expect(revoked[0]!.revoked).not.toBeNull();
    expect(await consents(clientId)).toEqual([]);
    const expiry = await lastExpiry(clientId);

    // A day after it was registered the client is unused, but its row still holds it.
    const early = await tick(new Date(Date.now() + DAY + 60_000));
    expect(early).toMatchObject({ oauthRefreshTokensDeleted: 0, oauthClientsDeleted: 0 });
    expect(await clientExists(clientId)).toBe(true);

    // At the expiry, and for a minute after it (a refresh accepted just before may still be
    // rotating it, L1 of the review), the row is kept.
    const atGrace = await tick(new Date(expiry.getTime() + EXPIRED_TOKEN_GRACE_MS));
    expect(atGrace).toMatchObject({ oauthRefreshTokensDeleted: 0, oauthClientsDeleted: 0 });
    expect(await refreshRows(clientId)).toHaveLength(1);

    // Just past that, one tick deletes the row (d: the count), then the client.
    const after = await tick(new Date(expiry.getTime() + EXPIRED_TOKEN_GRACE_MS + 1000));
    expect(after).toMatchObject({
      oauthRefreshTokensDeleted: 1,
      oauthAccessTokensDeleted: 0,
      oauthClientsDeleted: 1,
    });
    expect(await refreshRows(clientId)).toEqual([]);
    expect(await clientExists(clientId)).toBe(false);
  });

  it("keeps a client that still has a consent, whatever its tokens", async () => {
    const person = await h.signUp("Stayer");
    const { clientId } = await connect(person);
    const expiry = await lastExpiry(clientId);
    const result = await tick(new Date(expiry.getTime() + DAY));
    expect(result).toMatchObject({ oauthRefreshTokensDeleted: 1, oauthClientsDeleted: 0 });
    expect(await clientExists(clientId)).toBe(true);
    expect(await consents(clientId)).toHaveLength(1);
  });
});

describe("an active connection", () => {
  it("keeps a rotated row that has not expired: presenting it is refused and ends the family (b)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = new Date();
    vi.setSystemTime(t0);
    const person = await h.signUp("Rotator");
    const { clientId, refreshToken } = await connect(person);
    const next = await refresh(clientId, refreshToken);
    expect(next.status).toBe(200);
    const rows = await refreshRows(clientId);
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.rotatedAt !== null)).toHaveLength(1);

    // A minute later: past the 30-second window in which a lost answer is replayed.
    const later = new Date(t0.getTime() + 60_000);
    vi.setSystemTime(later);
    const result = await tick(later);
    expect(result).toMatchObject({ oauthRefreshTokensDeleted: 0, oauthClientsDeleted: 0 });
    expect(await refreshRows(clientId)).toHaveLength(2);

    // Better Auth's reuse detection, as before: the old token is refused and the family goes.
    expect((await refresh(clientId, refreshToken)).status).toBe(400);
    expect(await refreshRows(clientId)).toEqual([]);
    expect((await refresh(clientId, next.refreshToken!)).status).toBe(400);
  });

  it("loses a rotated row once it expires; the live row, the consent and the client stay (c)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = new Date();
    vi.setSystemTime(t0);
    const person = await h.signUp("Daily");
    // A client with a metadata document: each of its refresh tokens lasts 30 days from its
    // issue, so a rotated row expires before the live one. Every token of a registered
    // client's connection expires at the connection's end, 7 days on (#296, D10).
    const { clientId, refreshToken } = await connect(person, CIMD_ID);
    const [first] = await refreshRows(clientId);

    // Twenty days later the agent refreshes: the first row is rotated, a new one issued.
    vi.setSystemTime(new Date(t0.getTime() + 20 * DAY));
    const next = await refresh(clientId, refreshToken);
    expect(next.status).toBe(200);
    expect(await refreshRows(clientId)).toHaveLength(2);

    // A minute past its expiry the rotated row is still kept; just after that, the tick
    // deletes it and nothing else.
    const grace = new Date(first!.expiresAt.getTime() + EXPIRED_TOKEN_GRACE_MS);
    vi.setSystemTime(grace);
    expect(await tick(grace)).toMatchObject({ oauthRefreshTokensDeleted: 0 });
    const at = new Date(grace.getTime() + 1000);
    vi.setSystemTime(at);
    const result = await tick(at);
    expect(result).toMatchObject({ oauthRefreshTokensDeleted: 1, oauthClientsDeleted: 0 });
    const left = await refreshRows(clientId);
    expect(left).toHaveLength(1);
    expect(left[0]!.id).not.toBe(first!.id);
    expect(left[0]!.revoked).toBeNull();
    expect(await consents(clientId)).toHaveLength(1);
    expect(await clientExists(clientId)).toBe(true);

    // The deleted token is refused, as it was when expired; the connection still works.
    expect((await refresh(clientId, refreshToken)).status).toBe(400);
    expect((await refresh(clientId, next.refreshToken!)).status).toBe(200);
  });

  it("of a registered client loses every row a minute after its end, 7 days on; the consent and the client stay (#296)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = new Date();
    vi.setSystemTime(t0);
    const person = await h.signUp("Weekly");
    const { clientId, refreshToken } = await connect(person);
    vi.setSystemTime(new Date(t0.getTime() + DAY));
    const next = await refresh(clientId, refreshToken);
    expect(next.status).toBe(200);

    // Every token of the connection, rotated or live, expires at its end (#296, D10).
    const rows = await refreshRows(clientId);
    expect(rows).toHaveLength(2);
    const end = rows[0]!.expiresAt;
    expect(rows[1]!.expiresAt).toEqual(end);
    expect(end.getTime()).toBe(rows[0]!.createdAt.getTime() + 7 * DAY);

    const grace = new Date(end.getTime() + EXPIRED_TOKEN_GRACE_MS);
    vi.setSystemTime(grace);
    expect(await tick(grace)).toMatchObject({ oauthRefreshTokensDeleted: 0 });
    const at = new Date(grace.getTime() + 1000);
    vi.setSystemTime(at);
    expect(await tick(at)).toMatchObject({ oauthRefreshTokensDeleted: 2, oauthClientsDeleted: 0 });
    expect(await refreshRows(clientId)).toEqual([]);
    expect(await consents(clientId)).toHaveLength(1);
    expect(await clientExists(clientId)).toBe(true);

    // The live token is gone too: Better Auth refuses it, still `invalid_grant`.
    const res = await token({
      grant_type: "refresh_token",
      refresh_token: next.refreshToken!,
      client_id: clientId,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toBe("invalid_grant");
  });
});

describe("the rule, row by row", () => {
  /** A client and a person to hang token rows on. */
  async function owner() {
    const person = await h.signUp("Rows");
    const clientId = `client-${crypto.randomUUID()}`;
    await h.db.insert(schema.oauthClients).values({
      id: crypto.randomUUID(),
      clientId,
      name: "Rows",
      redirectUris: [LOOPBACK],
    });
    return { userId: person.userId, clientId };
  }
  const now = new Date("2027-01-01T12:00:00.000Z");
  const rid = () => crypto.randomUUID();

  async function refreshRow(
    o: { userId: string; clientId: string },
    expiresAt: Date,
    revoked = false,
  ) {
    const id = rid();
    await h.db.insert(RT).values({
      id,
      token: rid(),
      clientId: o.clientId,
      userId: o.userId,
      expiresAt,
      createdAt: new Date(expiresAt.getTime() - 30 * DAY),
      revoked: revoked ? new Date(expiresAt.getTime() - 29 * DAY) : null,
      scopes: ["libraries:read"],
    });
    return id;
  }
  async function accessRow(
    o: { userId: string; clientId: string },
    expiresAt: Date,
    refreshId: string | null = null,
  ) {
    const id = rid();
    await h.db.insert(AT).values({
      id,
      token: rid(),
      clientId: o.clientId,
      userId: o.userId,
      refreshId,
      expiresAt,
      createdAt: new Date(expiresAt.getTime() - 60 * 60_000),
      scopes: ["libraries:read"],
    });
    return id;
  }
  const ids = async (table: typeof RT | typeof AT) =>
    (await h.db.select({ id: table.id }).from(table)).map((r) => r.id).sort();

  it("deletes rows expired over a minute ago, revoked or not, and keeps the rest", async () => {
    const o = await owner();
    const cutoff = new Date(now.getTime() - EXPIRED_TOKEN_GRACE_MS);
    const before = new Date(cutoff.getTime() - 1);
    const later = new Date(now.getTime() + 1);
    await refreshRow(o, before);
    await refreshRow(o, before, true);
    const atCutoff = await refreshRow(o, cutoff);
    // Expired, but within the minute: a refresh accepted just before may be rotating it (L1).
    const justExpired = await refreshRow(o, new Date(now.getTime() - 1));
    const liveRevoked = await refreshRow(o, later, true);
    const live = await refreshRow(o, later);
    await accessRow(o, before);
    const accessAtCutoff = await accessRow(o, cutoff);
    const accessJustExpired = await accessRow(o, new Date(now.getTime() - 1));
    const accessLive = await accessRow(o, later, live);

    expect(await deleteExpiredOAuthTokens(h.db, now)).toEqual({
      accessTokens: 1,
      refreshTokens: 2,
    });
    expect(await ids(RT)).toEqual([atCutoff, justExpired, liveRevoked, live].sort());
    expect(await ids(AT)).toEqual([accessAtCutoff, accessJustExpired, accessLive].sort());
  });

  it("keeps an expired refresh row while an access token issued with it has not expired", async () => {
    const o = await owner();
    const expired = await refreshRow(o, new Date(now.getTime() - DAY));
    await accessRow(o, new Date(now.getTime() + 60_000), expired);
    expect(await deleteExpiredOAuthTokens(h.db, now)).toEqual({
      accessTokens: 0,
      refreshTokens: 0,
    });
    expect(await ids(RT)).toEqual([expired]);
    // Once that access token has expired too, both go in one pass.
    const later = new Date(now.getTime() + 60_000 + EXPIRED_TOKEN_GRACE_MS + 1);
    expect(await deleteExpiredOAuthTokens(h.db, later)).toEqual({
      accessTokens: 1,
      refreshTokens: 1,
    });
    expect(await ids(RT)).toEqual([]);
    expect(await ids(AT)).toEqual([]);
  });

  it("deletes at most `limit` rows of each table per pass", async () => {
    const o = await owner();
    const before = new Date(now.getTime() - DAY);
    for (let i = 0; i < 3; i++) {
      await refreshRow(o, before);
      await accessRow(o, before);
    }
    expect(await deleteExpiredOAuthTokens(h.db, now, 2)).toEqual({
      accessTokens: 2,
      refreshTokens: 2,
    });
    expect(await deleteExpiredOAuthTokens(h.db, now, 2)).toEqual({
      accessTokens: 1,
      refreshTokens: 1,
    });
    expect(await deleteExpiredOAuthTokens(h.db, now, 2)).toEqual({
      accessTokens: 0,
      refreshTokens: 0,
    });
  });

  it("reports expired access-token rows in the tick's result (d)", async () => {
    const o = await owner();
    await accessRow(o, new Date(Date.now() - EXPIRED_TOKEN_GRACE_MS - 60_000));
    await accessRow(o, new Date(Date.now() + 60 * 60_000));
    const result = await tick(new Date());
    expect(result.oauthAccessTokensDeleted).toBe(1);
    expect(await h.db.select().from(AT).where(eq(AT.clientId, o.clientId))).toHaveLength(1);
  });
});

describe("races with the tick", () => {
  it("keeps a row a slightly slow clock still accepts: the tick just past expiry leaves it (L1)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const person = await h.signUp("Skewed");
    const { clientId, refreshToken } = await connect(person);
    const expiry = await lastExpiry(clientId);
    // The tick's clock is a second past the expiry; web's is still a second before it.
    expect(await tick(new Date(expiry.getTime() + 1000))).toMatchObject({
      oauthRefreshTokensDeleted: 0,
    });
    vi.setSystemTime(new Date(expiry.getTime() - 1000));
    expect((await refresh(clientId, refreshToken)).status).toBe(200);
  });

  it("does not delete a client while a consent for it is being written (L2)", async () => {
    const person = await h.signUp("Racer");
    const clientId = await register();
    await h.db
      .update(schema.oauthClients)
      .set({ createdAt: new Date(Date.now() - 40 * DAY) })
      .where(eq(schema.oauthClients.clientId, clientId));
    // Another request is writing the consent (Allow pressed) and has not committed yet.
    const allow = await h.db.$client.connect();
    try {
      await allow.query("BEGIN");
      await allow.query(
        `INSERT INTO oauth_consents (id, client_id, user_id, reference_id, scopes, created_at, updated_at)
         VALUES ($1, $2, $3, $4, '{libraries:read}', now(), now())`,
        [crypto.randomUUID(), clientId, person.userId, person.organizationId],
      );
      // The cleanup skips the client at once rather than waiting and deleting it after.
      expect(await deleteUnusedOAuthClients(h.db)).toBe(0);
      await allow.query("COMMIT");
    } finally {
      allow.release();
    }
    expect(await consents(clientId)).toHaveLength(1);
    expect(await clientExists(clientId)).toBe(true);
    expect(await deleteUnusedOAuthClients(h.db)).toBe(0);
  });

  it("re-checks under the lock: a client whose consent was committed is kept", async () => {
    const person = await h.signUp("Late");
    const stale = await register();
    const kept = await register();
    await h.db
      .update(schema.oauthClients)
      .set({ createdAt: new Date(Date.now() - 40 * DAY) })
      .where(sql`${schema.oauthClients.clientId} in (${stale}, ${kept})`);
    await h.db.insert(schema.oauthConsents).values({
      id: crypto.randomUUID(),
      clientId: kept,
      userId: person.userId,
      referenceId: person.organizationId,
      scopes: ["libraries:read"],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(await deleteUnusedOAuthClients(h.db)).toBe(1);
    expect(await clientExists(stale)).toBe(false);
    expect(await clientExists(kept)).toBe(true);
  });
});
