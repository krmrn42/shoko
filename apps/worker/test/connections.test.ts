/**
 * D25, issue #30: what the worker does with a connection's tokens, against real Postgres
 * and a fake OAuth provider that rotates, expires and revokes like the real ones. Refresh
 * at the start of a slice (once for concurrent slices, rotation persisted, a lost answer
 * retried with the same refresh token), `invalid_grant` and a refused fresh token turning
 * into "needs reconnecting" with the libraries failed and still searchable, revocation on
 * removal even when the provider does not answer, and the tick's housekeeping.
 */
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { finishOrganizationDeletion } from "@shoko/access";
import { parseConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import {
  authorizationUrl,
  ConnectorError,
  connectionProviders,
  connectionRemovedMessage,
  createConnector,
  exchangeAuthorizationCode,
  openToken,
  pkceChallenge,
  randomToken,
  fakeProvider,
  reconnectMessage,
  sealToken,
  type ConnectionProvider,
  type HttpDeps,
} from "@shoko/connectors";
import { FakeOAuthProvider } from "@shoko/connectors/testing";
import { schema, type Database } from "@shoko/db";
import { lockConnection } from "@shoko/db/connections";
import { setupTestDatabase } from "@shoko/db/testing";
import { createWorkerApp } from "../src/app";
import { createConnections, REVOKE_FOREIGN_CLIENT_WINDOW_MS } from "../src/connections";
import { MemoryLibraryIndex } from "../src/memory-index";
import { runSyncSlice } from "../src/sync/engine";
import { runTick } from "../src/tick";
import { engineDeps, FakeSource, makeLibrary, makeOrg, silentLogger } from "./support";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;
beforeAll(async () => {
  const t = await setupTestDatabase();
  db = t.db;
  close = t.close;
  truncateAll = t.truncateAll;
});
beforeEach(() => truncateAll());
afterAll(() => close());

const ISSUER = "http://localhost:4010";
const CALLBACK = "http://web.test/api/connections/fake/callback";
const SECRET = "s".repeat(24);
const ENV = {
  DATABASE_URL: "postgres://x@localhost/x",
  BETTER_AUTH_SECRET: "x".repeat(40),
  WORKER_SHARED_SECRET: SECRET,
  WORKER_URL: "https://worker.example.run.app",
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
  FAKE_OAUTH_URL: ISSUER,
  FAKE_OAUTH_CLIENT_ID: "shoko-dev",
  FAKE_OAUTH_CLIENT_SECRET: "fake-client-secret-0001",
};
const config = parseConfig(ENV);
const key = config.tokenEncryption!;
const provider: ConnectionProvider = connectionProviders(config).get("fake")!;
const RECONNECT = reconnectMessage("Fake provider");
const OTHER_CLIENT = { id: "shoko-staging", secret: "another-client-secret-01" };
/** The same provider as a worker deployed with the other app's valid id and secret sees it. */
const otherClient: ConnectionProvider = fakeProvider({
  baseUrl: ISSUER,
  clientId: OTHER_CLIENT.id,
  clientSecret: OTHER_CLIENT.secret,
});
const MINUTE = 60_000;

const C = schema.connections;
const L = schema.libraries;

/** The provider, a movable clock shared with the worker, and the worker's connections. */
function world(options: { reuseWindowMs?: number } = {}) {
  const clock = { now: Date.now() };
  const now = () => clock.now;
  const fake = new FakeOAuthProvider({
    issuer: ISSUER,
    clients: [
      { id: "shoko-dev", secret: "fake-client-secret-0001", redirectUris: [CALLBACK] },
      // Another registered app of Shoko's at the same provider (staging's, say).
      { ...OTHER_CLIENT, redirectUris: [CALLBACK] },
    ],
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
              title: id,
              content: `heron notes ${id}`,
            })),
          },
        ],
      },
    ],
    now,
    ...options,
  });
  const http: HttpDeps = { fetch: fake.fetch, sleep: async () => undefined, now };
  /** A worker configured with `client` for the fake provider, writing its log to `lines`. */
  const workerWith = (client: ConnectionProvider, lines: Array<Record<string, unknown>> = []) =>
    createConnections({
      db,
      logger: createLogger("test", "warn", {}, (line) => void lines.push(JSON.parse(line))),
      providers: new Map([[client.id, client]]),
      encryptionKeys: [key],
      encryptionKey: key,
      http,
      now,
    });
  const connections = createConnections({
    db,
    logger: silentLogger,
    providers: new Map([[provider.id, provider]]),
    encryptionKeys: [key],
    encryptionKey: key,
    http,
    now,
  });
  return { clock, now, fake, http, connections, workerWith };
}
type World = ReturnType<typeof world>;

/** A real grant at the fake provider, stored as web's callback stores it. */
async function connect(
  w: World,
  organizationId: string,
  values: Partial<typeof C.$inferInsert> = {},
) {
  const verifier = randomToken();
  const back = await w.fake.approve(
    authorizationUrl(provider, {
      redirectUri: CALLBACK,
      state: randomToken(),
      codeChallenge: pkceChallenge(verifier),
    }),
  );
  const tokens = await exchangeAuthorizationCode(
    provider,
    { code: back.searchParams.get("code")!, redirectUri: CALLBACK, codeVerifier: verifier },
    w.http,
  );
  const id = crypto.randomUUID();
  const [row] = await db
    .insert(C)
    .values({
      id,
      organizationId,
      provider: "fake",
      externalAccountId: "acct-acme",
      displayName: "Acme",
      scopes: "read",
      clientId: provider.client.id,
      accessTokenCiphertext: sealToken(tokens.accessToken, id, "access", key),
      refreshTokenCiphertext: tokens.refreshToken
        ? sealToken(tokens.refreshToken, id, "refresh", key)
        : null,
      tokenKeyId: key.keyId,
      accessExpiresAt: tokens.expiresInMs === null ? null : new Date(w.now() + tokens.expiresInMs),
      refreshExpiresAt: tokens.refreshToken ? new Date(w.now() + 30 * 24 * 60 * MINUTE) : null,
      ...values,
    })
    .returning();
  return { row: row!, tokens };
}

const connectedLibrary = (
  organizationId: string,
  connectionId: string,
  name = "Acme/Engineering",
) =>
  makeLibrary(db, organizationId, {
    name,
    sourceType: "fake",
    sourceConfig: { spaceId: "sp-eng", space: "Engineering", resourceId: "sp-eng" },
    connectionId,
    connectionProvider: "fake",
    status: "ready",
  });

const connectionRow = async (id: string) => (await db.select().from(C).where(eq(C.id, id)))[0];
const libraryRow = async (id: string) => (await db.select().from(L).where(eq(L.id, id)))[0];
const tokensOf = (row: typeof C.$inferSelect) => ({
  access: openToken(row.accessTokenCiphertext!, row.id, "access", row.tokenKeyId!, [key]),
  refresh: row.refreshTokenCiphertext
    ? openToken(row.refreshTokenCiphertext, row.id, "refresh", row.tokenKeyId!, [key])
    : null,
});
const refreshes = (w: World) => w.fake.count("/oauth/token", ["grant_type", "refresh_token"]);

describe("access at the start of a slice", () => {
  it("hands the connector the stored access token while it is valid, without asking the provider", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, tokens } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    const calls = w.fake.calls.length;
    const access = await w.connections.resolveAccess(library);
    expect(access).toEqual({
      credential: tokens.accessToken,
      // The provider's own settings win over anything stored on the library.
      config: { spaceId: "sp-eng", space: "Engineering", resourceId: "sp-eng", baseUrl: ISSUER },
    });
    expect(w.fake.calls.length).toBe(calls);
    // A library that is not read through a connection is not this module's (a source that
    // still takes a pasted key; Linear's without a connection is refused: linear-connection.test.ts).
    expect(
      await w.connections.resolveAccess(await makeLibrary(db, org, { sourceType: "notion" })),
    ).toBeNull();
  });

  it("refreshes a token that expires within 5 minutes and persists the rotated refresh token", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, tokens } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    // 4 minutes before expiry: inside the margin. 6 minutes before: not yet.
    w.clock.now += 54 * MINUTE;
    expect((await w.connections.resolveAccess(library))!.credential).toBe(tokens.accessToken);
    expect(refreshes(w)).toBe(0);
    w.clock.now += 2 * MINUTE;
    const access = await w.connections.resolveAccess(library);
    expect(refreshes(w)).toBe(1);
    const after = await connectionRow(row.id);
    const stored = tokensOf(after!);
    expect(access!.credential).toBe(stored.access);
    expect(stored.access).not.toBe(tokens.accessToken);
    expect(w.fake.accepts(stored.access)).toBe(true);
    // Rotation: the new refresh token is stored; the old one is no longer in the row.
    expect(stored.refresh).not.toBe(tokens.refreshToken);
    expect(after).toMatchObject({ status: "active", refreshAttemptedAt: null, lastError: null });
    expect(after!.lastRefreshedAt!.getTime()).toBe(w.now());
    expect(after!.accessExpiresAt!.getTime()).toBe(w.now() + 60 * MINUTE);
    expect(after!.refreshExpiresAt!.getTime()).toBe(w.now() + 30 * 24 * 60 * MINUTE);
    // The next refresh uses the rotated token and works.
    w.clock.now += 58 * MINUTE;
    await w.connections.resolveAccess(library);
    expect(refreshes(w)).toBe(2);
    expect((await connectionRow(row.id))!.status).toBe("active");
  });

  it("concurrent slices of one connection refresh once", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const libraries = await Promise.all(
      [1, 2, 3, 4, 5, 6].map((n) => connectedLibrary(org, row.id, `Acme/${n}`)),
    );
    w.clock.now += 59 * MINUTE;
    const results = await Promise.all(libraries.map((l) => w.connections.resolveAccess(l)));
    expect(refreshes(w)).toBe(1);
    expect(new Set(results.map((r) => r!.credential)).size).toBe(1);
    expect(w.fake.accepts(results[0]!.credential!)).toBe(true);
    expect(tokensOf((await connectionRow(row.id))!).access).toBe(results[0]!.credential);
  });

  it("invalid_grant: the connection needs reconnecting, every library of it fails with the reconnect message, and nothing else is tried", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    const sibling = await connectedLibrary(org, row.id, "Acme/Other");
    const deleting = await makeLibrary(db, org, {
      connectionId: row.id,
      connectionProvider: "fake",
      sourceType: "fake",
      status: "deleting",
      deletionRequestedAt: new Date(),
    });
    const unrelated = await makeLibrary(db, org, { status: "ready" });
    w.fake.revokeGrants();
    w.clock.now += 59 * MINUTE;
    await expect(w.connections.resolveAccess(library)).rejects.toMatchObject({
      name: "ConnectorError",
      kind: "auth",
      message: RECONNECT,
    });
    expect(await connectionRow(row.id)).toMatchObject({
      status: "needs_reauth",
      lastError: RECONNECT,
      refreshAttemptedAt: null,
    });
    for (const id of [library.id, sibling.id]) {
      expect(await libraryRow(id)).toMatchObject({ status: "error", lastError: RECONNECT });
    }
    expect(await libraryRow(deleting.id)).toMatchObject({ status: "deleting", lastError: null });
    expect(await libraryRow(unrelated.id)).toMatchObject({ status: "ready", lastError: null });
    // From now on the provider is not asked at all.
    const calls = w.fake.calls.length;
    await expect(w.connections.resolveAccess(sibling)).rejects.toMatchObject({
      message: RECONNECT,
    });
    expect(w.fake.calls.length).toBe(calls);
  });

  it("an expired refresh token needs reconnecting; a token past its expiry without a refresh token is left to the provider's answer", async () => {
    const w = world();
    const org = await makeOrg(db);
    // The refresh token lapsed at the provider: its token endpoint says invalid_grant.
    const first = await connect(w, org);
    w.fake.expireRefreshTokens();
    w.clock.now += 59 * MINUTE;
    await expect(
      w.connections.resolveAccess(await connectedLibrary(org, first.row.id, "one")),
    ).rejects.toMatchObject({ message: RECONNECT });
    // A provider that issues no refresh token. Past the expiry Shoko recorded, the token is
    // still offered (Shoko's clock is not the provider's answer), and nothing is marked.
    const otherOrg = await makeOrg(db);
    const second = await connect(w, otherOrg, {
      refreshTokenCiphertext: null,
      refreshExpiresAt: null,
    });
    const library = await connectedLibrary(otherOrg, second.row.id, "two");
    w.clock.now += 61 * MINUTE;
    expect((await w.connections.resolveAccess(library))!.credential).toBe(
      second.tokens.accessToken,
    );
    expect((await connectionRow(second.row.id))!.status).toBe("active");
    // The provider then refuses it with a 401: that answer is what marks the connection.
    expect(await w.connections.accessRefused(library)).toMatchObject({ message: RECONNECT });
    expect((await connectionRow(second.row.id))!.status).toBe("needs_reauth");
  });

  // Reviewer L1 (PR #45): one slice per connection by a worker with a wrong
  // TOKEN_ENCRYPTION_KEY turned every tenant's connection into needs_reauth for good.
  it("a failure on Shoko's side never marks a connection: a wrong key, a moved ciphertext, a missing key", async () => {
    const w = world();
    const wrongKey = { key: Buffer.alloc(32, 7), keyId: key.keyId };
    const lines: string[] = [];
    const worker = (keys: { key: Buffer; keyId: string } | null) =>
      createConnections({
        db,
        logger: createLogger("worker", "debug", {}, (l) => lines.push(l), { redact: true }),
        providers: new Map([[provider.id, provider]]),
        encryptionKeys: keys ? [keys] : [],
        encryptionKey: keys,
        http: w.http,
        now: w.now,
      });
    const tenants = [];
    for (let i = 0; i < 3; i++) {
      const org = await makeOrg(db);
      const { row, tokens } = await connect(w, org);
      tenants.push({ row, tokens, library: await connectedLibrary(org, row.id, `lib-${i}`) });
    }
    const calls = w.fake.calls.length;
    // A deploy (or one tick) with the wrong key, with a valid token and with one due for
    // refresh, through every entry: a slice, a refused token, the tick.
    for (const clock of [0, 59 * MINUTE]) {
      w.clock.now += clock;
      for (const t of tenants) {
        await expect(worker(wrongKey).resolveAccess(t.library)).rejects.toMatchObject({
          kind: "unavailable",
          retryable: true,
          message: expect.stringMatching(/Nothing was changed/),
        });
        expect(await worker(wrongKey).accessRefused(t.library)).toMatchObject({
          kind: "unavailable",
        });
        await expect(worker(null).resolveAccess(t.library)).rejects.toMatchObject({
          kind: "unavailable",
        });
      }
      expect(await worker(wrongKey).refreshDue()).toMatchObject({ refreshed: 0, needsReauth: 0 });
    }
    // The provider was never asked, nothing was marked, and it is loud in the log.
    expect(w.fake.calls.length).toBe(calls);
    for (const t of tenants) {
      expect(await connectionRow(t.row.id)).toMatchObject({ status: "active", lastError: null });
      expect(await libraryRow(t.library.id)).toMatchObject({ status: "ready", lastError: null });
    }
    const alerts = lines.map((l) => JSON.parse(l) as { severity: string; alert?: string });
    expect(
      alerts.some((a) => a.severity === "ERROR" && a.alert === "connection-token-unreadable"),
    ).toBe(true);
    // The key is put right: everything works again without anyone reconnecting.
    for (const t of tenants) {
      expect((await w.connections.resolveAccess(t.library))!.credential).toMatch(/^fko_/);
      expect((await connectionRow(t.row.id))!.status).toBe("active");
    }
    // A ciphertext copied from another connection's row does not decrypt (AAD) either, and
    // is the same kind of failure: not usable, not a withdrawn grant.
    const [a, b] = tenants;
    await db
      .update(C)
      .set({ accessTokenCiphertext: (await connectionRow(b!.row.id))!.accessTokenCiphertext })
      .where(eq(C.id, a!.row.id));
    await expect(w.connections.resolveAccess(a!.library)).rejects.toMatchObject({
      kind: "unavailable",
    });
    expect((await connectionRow(a!.row.id))!.status).toBe("active");
  });

  it("a provider that is down does not cost the connection: the same refresh token is tried again", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, tokens } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    w.clock.now += 59 * MINUTE;
    w.fake.failNext("/oauth/token", 503, 3);
    await expect(w.connections.resolveAccess(library)).rejects.toMatchObject({
      kind: "unavailable",
      retryable: true,
    });
    const after = await connectionRow(row.id);
    expect(after!.status).toBe("active");
    expect(tokensOf(after!).refresh).toBe(tokens.refreshToken);
    expect(await libraryRow(library.id)).toMatchObject({ status: "ready", lastError: null });
    // A wrong client secret is Shoko's fault, not the grant's.
    const broken = createConnections({
      db,
      logger: silentLogger,
      providers: new Map([
        ["fake", { ...provider, client: { id: "shoko-dev", secret: "wrong-secret-wrong" } }],
      ]),
      encryptionKeys: [key],
      encryptionKey: key,
      http: w.http,
      now: w.now,
    });
    await expect(broken.resolveAccess(library)).rejects.toMatchObject({ kind: "unavailable" });
    expect((await connectionRow(row.id))!.status).toBe("active");
    // Back up: the same refresh token works.
    expect((await w.connections.resolveAccess(library))!.credential).toMatch(/^fko_/);
  });

  it("a lost refresh answer is retried by the tick with the same refresh token inside the reuse window", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, tokens } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    w.clock.now += 59 * MINUTE;
    // The provider rotates, the answer never arrives (three attempts, all lost).
    w.fake.loseNextResponse("/oauth/token", 3);
    await expect(w.connections.resolveAccess(library)).rejects.toMatchObject({
      kind: "unavailable",
    });
    const stuck = await connectionRow(row.id);
    expect(stuck!.status).toBe("active");
    expect(stuck!.refreshAttemptedAt).toBeInstanceOf(Date);
    expect(tokensOf(stuck!).refresh).toBe(tokens.refreshToken);

    // Five minutes later the tick tries again: the provider accepts the old refresh token
    // once more (10-minute window) and Shoko finally stores the rotated one.
    w.clock.now += 5 * MINUTE;
    expect(await w.connections.refreshDue()).toMatchObject({ refreshed: 1, needsReauth: 0 });
    const healed = await connectionRow(row.id);
    expect(healed).toMatchObject({ status: "active", refreshAttemptedAt: null });
    expect(tokensOf(healed!).refresh).not.toBe(tokens.refreshToken);
    expect(w.fake.accepts(tokensOf(healed!).access)).toBe(true);
    expect((await w.connections.refreshDue()).refreshed).toBe(0);
  });

  it("outside the reuse window a lost answer cannot be recovered: the connection needs reconnecting", async () => {
    const w = world({ reuseWindowMs: 10 * MINUTE });
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    w.clock.now += 59 * MINUTE;
    w.fake.loseNextResponse("/oauth/token", 3);
    await expect(w.connections.resolveAccess(library)).rejects.toMatchObject({
      kind: "unavailable",
    });
    w.clock.now += 11 * MINUTE;
    expect(await w.connections.refreshDue()).toMatchObject({ refreshed: 0, needsReauth: 1 });
    expect(await connectionRow(row.id)).toMatchObject({ status: "needs_reauth" });
    expect(await libraryRow(library.id)).toMatchObject({ status: "error", lastError: RECONNECT });
  });

  it("refuses removed and suspended connections, and a provider this server has no client for, without a request", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    const calls = w.fake.calls.length;
    await db.update(C).set({ status: "removed" }).where(eq(C.id, row.id));
    await expect(w.connections.resolveAccess(library)).rejects.toMatchObject({
      kind: "config",
      message: connectionRemovedMessage("Fake provider"),
    });
    await db.update(C).set({ status: "suspended" }).where(eq(C.id, row.id));
    await expect(w.connections.resolveAccess(library)).rejects.toMatchObject({ kind: "forbidden" });
    await db.update(C).set({ status: "active" }).where(eq(C.id, row.id));
    const unconfigured = createConnections({
      db,
      logger: silentLogger,
      providers: new Map(),
      encryptionKeys: [key],
      encryptionKey: key,
    });
    await expect(unconfigured.resolveAccess(library)).rejects.toMatchObject({
      kind: "unavailable",
      message: expect.stringMatching(/not set up for fake/),
    });
    expect(w.fake.calls.length).toBe(calls);
    expect((await connectionRow(row.id))!.status).toBe("active");
  });
});

describe("a token the provider refuses although it has not expired", () => {
  it("revoked at the provider: one refresh attempt, then needs reconnecting", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    w.fake.revokeGrants();
    const failure = await w.connections.accessRefused(library);
    expect(failure).toMatchObject({ kind: "auth", message: RECONNECT });
    expect((await connectionRow(row.id))!.status).toBe("needs_reauth");
    expect(await libraryRow(library.id)).toMatchObject({ status: "error", lastError: RECONNECT });
    // Asked again (another slice of the same connection): no request, the same answer.
    const calls = w.fake.calls.length;
    expect(await w.connections.accessRefused(library)).toMatchObject({ message: RECONNECT });
    expect(w.fake.calls.length).toBe(calls);
  });

  it("only the access token ended early: it is renewed, checked, and the sync is retried", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, tokens } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    w.fake.expireAccessTokens();
    // Not a failure: the engine carries on with the renewed token.
    expect(await w.connections.accessRefused(library)).toBe("renewed");
    const after = await connectionRow(row.id);
    expect(after!.status).toBe("active");
    expect(tokensOf(after!).access).not.toBe(tokens.accessToken);
    expect(w.fake.accepts(tokensOf(after!).access)).toBe(true);
    expect(w.fake.count("/api/me")).toBe(1);
  });

  it("without a refresh token the stored token is checked against the provider", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org, { refreshTokenCiphertext: null, refreshExpiresAt: null });
    const library = await connectedLibrary(org, row.id);
    // Still accepted: the 401 was about something else. The sync carries on once.
    expect(await w.connections.accessRefused(library)).toBe("renewed");
    expect((await connectionRow(row.id))!.status).toBe("active");
    // The provider is down, limits, or forbids (a 403 is a permission or a rate limit at
    // real providers): nothing is concluded about the grant.
    for (const status of [503, 429, 403]) {
      // 503 and 429 are retried twice by the client; a 403 is answered once.
      w.fake.failNext("/api/me", status, status === 403 ? 1 : 3);
      expect(await w.connections.accessRefused(library)).toMatchObject({ kind: "unavailable" });
      expect((await connectionRow(row.id))!.status).toBe("active");
      expect(await libraryRow(library.id)).toMatchObject({ status: "ready", lastError: null });
    }
    // Revoked: the check says so.
    w.fake.revokeGrants();
    expect(await w.connections.accessRefused(library)).toMatchObject({
      kind: "auth",
      message: RECONNECT,
    });
    expect((await connectionRow(row.id))!.status).toBe("needs_reauth");
    expect(await w.connections.accessRefused(await makeLibrary(db, org))).toBeNull();
  });
});

describe("syncing through a connection", () => {
  function slice(w: World, organizationId: string, libraryId: string, index: MemoryLibraryIndex) {
    return runSyncSlice(
      engineDeps(db, new FakeSource(), {
        index,
        connectorFor: (type) => createConnector(type, w.http),
        resolveAccess: w.connections.resolveAccess,
        accessRefused: w.connections.accessRefused,
        now: w.now,
      }),
      { organizationId, libraryId, trigger: "manual" },
    );
  }

  it("indexes the space, refreshes on its own, fails with the reconnect message when the grant is withdrawn, and resumes after a reconnect", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    const index = new MemoryLibraryIndex();

    expect(await slice(w, org, library.id, index)).toMatchObject({ outcome: "succeeded" });
    expect(index.documents(library.id).map((d) => d.path)).toEqual(["a.md", "b.md", "c.md"]);

    // A day later the access token has long expired: the slice refreshes and syncs.
    w.clock.now += 24 * 60 * MINUTE;
    expect(await slice(w, org, library.id, index)).toMatchObject({ outcome: "succeeded" });
    expect(refreshes(w)).toBe(1);

    // The person withdraws the authorization at the provider.
    w.fake.revokeGrants();
    const refused = await slice(w, org, library.id, index);
    expect(refused).toMatchObject({ outcome: "failed", error: RECONNECT });
    expect(await libraryRow(library.id)).toMatchObject({ status: "error", lastError: RECONNECT });
    expect((await connectionRow(row.id))!.status).toBe("needs_reauth");
    // What was indexed stays searchable, and later syncs read nothing.
    expect(index.documents(library.id)).toHaveLength(3);
    const calls = w.fake.calls.length;
    expect(await slice(w, org, library.id, index)).toMatchObject({ error: RECONNECT });
    expect(w.fake.calls.length).toBe(calls);

    // Reconnect: web stores a fresh authorization on the same row.
    const again = await connect(w, await makeOrg(db));
    const fresh = tokensOf(again.row);
    await db
      .update(C)
      .set({
        status: "active",
        lastError: null,
        accessTokenCiphertext: sealToken(fresh.access, row.id, "access", key),
        refreshTokenCiphertext: sealToken(fresh.refresh!, row.id, "refresh", key),
        accessExpiresAt: new Date(w.now() + 60 * MINUTE),
      })
      .where(eq(C.id, row.id));
    expect(await slice(w, org, library.id, index)).toMatchObject({ outcome: "succeeded" });
    expect(await libraryRow(library.id)).toMatchObject({ status: "ready", lastError: null });
  });

  // Issue #52 (journey A on PR #45): the person did nothing, so they see nothing.
  it("an access token the provider ended early is renewed and the same sync carries on: the library never shows an error", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    const index = new MemoryLibraryIndex();
    const deps = engineDeps(db, new FakeSource(), {
      index,
      connectorFor: (type) => createConnector(type, w.http),
      resolveAccess: w.connections.resolveAccess,
      accessRefused: w.connections.accessRefused,
      now: w.now,
    });
    const request = { organizationId: org, libraryId: library.id, trigger: "manual" as const };
    // No expiry Shoko could see: the stored token looks valid, the provider answers 401.
    w.fake.expireAccessTokens();
    const first = await runSyncSlice(deps, request);
    expect(first).toMatchObject({ outcome: "continued", nextSlice: 2 });
    expect(await libraryRow(library.id)).toMatchObject({ status: "syncing", lastError: null });
    expect((await connectionRow(row.id))!.status).toBe("active");
    expect(refreshes(w)).toBe(1);
    // The same run, queued at once, with the renewed token.
    expect(deps.jobs).toHaveLength(1);
    expect(deps.jobs[0]).toMatchObject({ syncRunId: (first as { runId: string }).runId, slice: 2 });
    expect(deps.jobs[0]!.notBefore).toBeUndefined();
    expect(await runSyncSlice(deps, { ...request, ...deps.jobs[0]! })).toMatchObject({
      outcome: "succeeded",
      runId: (first as { runId: string }).runId,
    });
    expect(index.documents(library.id).map((d) => d.path)).toEqual(["a.md", "b.md", "c.md"]);
    const runs = await db.select().from(schema.syncRuns);
    expect(runs.map((r) => [r.status, r.error])).toEqual([["succeeded", null]]);
    expect(await libraryRow(library.id)).toMatchObject({ status: "ready", lastError: null });
  });

  it("a renewed run whose next slice cannot be queued is left running for the tick to resume", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    const deps = engineDeps(db, new FakeSource(), {
      connectorFor: (type) => createConnector(type, w.http),
      resolveAccess: w.connections.resolveAccess,
      accessRefused: w.connections.accessRefused,
      enqueue: async () => {
        throw new Error("queue unavailable");
      },
      now: w.now,
    });
    w.fake.expireAccessTokens();
    expect(
      await runSyncSlice(deps, { organizationId: org, libraryId: library.id, trigger: "manual" }),
    ).toMatchObject({ outcome: "continued", nextSlice: 2 });
    expect((await db.select().from(schema.syncRuns)).map((r) => r.status)).toEqual(["running"]);
    expect(await libraryRow(library.id)).toMatchObject({
      status: "syncing",
      lastError: null,
      lockedUntil: null,
    });
  });

  it("a source that keeps refusing a token the provider vouches for fails the sync after two renewals in a row, as try again later", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    const source = new FakeSource();
    source.put("a", "text");
    // The API answers 401 whatever the token; the identity check keeps accepting it.
    source.listError = new ConnectorError("auth", "401 from the source");
    const deps = engineDeps(db, source, {
      resolveAccess: w.connections.resolveAccess,
      accessRefused: w.connections.accessRefused,
      now: w.now,
    });
    const request = { organizationId: org, libraryId: library.id, trigger: "manual" as const };
    expect(await runSyncSlice(deps, request)).toMatchObject({ outcome: "continued" });
    expect(await runSyncSlice(deps, { ...request, ...deps.jobs[0]! })).toMatchObject({
      outcome: "continued",
    });
    const last = await runSyncSlice(deps, { ...request, ...deps.jobs[1]! });
    expect(last).toMatchObject({ outcome: "failed", error: expect.stringMatching(/try again/) });
    expect(deps.jobs).toHaveLength(2);
    expect((await connectionRow(row.id))!.status).toBe("active");
    // Once the source answers again the next sync is an ordinary one.
    source.listError = null;
    expect(await runSyncSlice(deps, request)).toMatchObject({ outcome: "succeeded" });
  });

  // Issue #29: the same through the fake provider's own switch (the stack has it too), so
  // the whole path is exercised: the connector's 401, the refresh, the identity check.
  it("a provider that keeps refusing documents while its tokens verify: two renewals, then try again later, and the connection stays", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    const index = new MemoryLibraryIndex();
    const deps = engineDeps(db, new FakeSource(), {
      index,
      connectorFor: (type) => createConnector(type, w.http),
      resolveAccess: w.connections.resolveAccess,
      accessRefused: w.connections.accessRefused,
      now: w.now,
    });
    const request = { organizationId: org, libraryId: library.id, trigger: "manual" as const };
    w.fake.refuseDocuments = true;
    const outcomes: string[] = [];
    let job: object = {};
    for (let i = 0; i < 5 && outcomes.at(-1) !== "failed"; i++) {
      outcomes.push((await runSyncSlice(deps, { ...request, ...job })).outcome);
      job = deps.jobs.at(-1) ?? {};
    }
    expect(outcomes).toEqual(["continued", "continued", "failed"]);
    expect(refreshes(w)).toBe(3);
    expect(w.fake.count("/api/me")).toBe(3);
    expect((await connectionRow(row.id))!.status).toBe("active");
    expect(await libraryRow(library.id)).toMatchObject({
      status: "error",
      lastError: expect.stringMatching(/kept refusing Shoko's access.*try again on the next sync/),
    });
    // The provider serves again: the next sync is an ordinary one.
    w.fake.refuseDocuments = false;
    expect(await runSyncSlice(deps, request)).toMatchObject({ outcome: "succeeded" });
    expect(index.documents(library.id)).toHaveLength(3);
    expect(await libraryRow(library.id)).toMatchObject({ status: "ready", lastError: null });
  });

  it("a page that went through resets the count: a long sync whose token ends every slice still finishes", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    const index = new MemoryLibraryIndex();
    const deps = engineDeps(db, new FakeSource(), {
      index,
      connectorFor: (type) => createConnector(type, w.http),
      resolveAccess: w.connections.resolveAccess,
      accessRefused: w.connections.accessRefused,
      now: w.now,
    });
    const request = { organizationId: org, libraryId: library.id, trigger: "manual" as const };
    // Three early endings in one run, never more than two without a finished page between
    // them: before the first page, before the second, and before the second page's document.
    w.fake.expireAccessTokens();
    const once = new Set(["/documents?cursor=2", "/api/documents/c"]);
    const http: HttpDeps = {
      ...w.http,
      fetch: async (input, init) => {
        const hit = [...once].find((part) => String(input).includes(part));
        if (hit) {
          once.delete(hit);
          w.fake.expireAccessTokens();
        }
        return w.fake.fetch(input, init);
      },
    };
    deps.connectorFor = (type) => createConnector(type, http);
    const outcomes: string[] = [];
    let job: object = {};
    for (let i = 0; i < 6 && outcomes.at(-1) !== "succeeded"; i++) {
      const out = await runSyncSlice(deps, { ...request, ...job });
      outcomes.push(out.outcome);
      job = deps.jobs.at(-1) ?? {};
    }
    expect(outcomes).toEqual(["continued", "continued", "continued", "succeeded"]);
    expect(once.size).toBe(0);
    expect(refreshes(w)).toBe(3);
    expect(index.documents(library.id)).toHaveLength(3);
    expect((await db.select().from(schema.syncRuns)).map((r) => r.status)).toEqual(["succeeded"]);
  });

  it("never falls back to a stored token, and a library cannot be read through another organization's connection", async () => {
    const w = world();
    const org = await makeOrg(db);
    const other = await makeOrg(db);
    const { row } = await connect(w, org);
    // The schema refuses the cross-organization reference outright.
    await expect(
      makeLibrary(db, other, {
        sourceType: "fake",
        connectionId: row.id,
        connectionProvider: "fake",
      }),
    ).rejects.toThrow();
    // And a connection library with a pasted token cannot exist.
    await expect(
      makeLibrary(db, org, {
        sourceType: "fake",
        connectionId: row.id,
        connectionProvider: "fake",
        credentialCiphertext: Buffer.from("x"),
        credentialKeyId: "k1",
      }),
    ).rejects.toThrow();
  });
});

describe("removing a connection", () => {
  const removed = (id: string, at: number) =>
    db
      .update(C)
      .set({ status: "removed", removedAt: new Date(at) })
      .where(eq(C.id, id));

  it("revokes at the provider, deletes the ciphertexts, and deletes the row nothing references", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, tokens } = await connect(w, org);
    // Not removed: the worker refuses to revoke a live connection, whoever asks.
    expect(await w.connections.revoke({ organizationId: org, connectionId: row.id })).toBe(
      "not_marked",
    );
    expect(w.fake.accepts(tokens.accessToken)).toBe(true);
    await removed(row.id, w.now());
    // Another organization's id in the job changes nothing either.
    expect(
      await w.connections.revoke({ organizationId: await makeOrg(db), connectionId: row.id }),
    ).toBe("not_marked");
    expect(await w.connections.revoke({ organizationId: org, connectionId: row.id })).toBe(
      "revoked",
    );
    expect(w.fake.activeGrants()).toEqual([]);
    expect(w.fake.accepts(tokens.accessToken)).toBe(false);
    expect(w.fake.count("/oauth/revoke", ["token", tokens.refreshToken!])).toBe(1);
    expect(await connectionRow(row.id)).toBeUndefined();
    expect(await w.connections.revoke({ organizationId: org, connectionId: row.id })).toBe("gone");
  });

  it("keeps the row (without tokens) while kept libraries still point at it", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    await removed(row.id, w.now());
    expect(await w.connections.revoke({ organizationId: org, connectionId: row.id })).toBe(
      "revoked",
    );
    expect(await connectionRow(row.id)).toMatchObject({
      status: "removed",
      accessTokenCiphertext: null,
      refreshTokenCiphertext: null,
      tokenKeyId: null,
      accessExpiresAt: null,
      refreshExpiresAt: null,
    });
    // A second delivery of the job has nothing left to do.
    const calls = w.fake.calls.length;
    expect(await w.connections.revoke({ organizationId: org, connectionId: row.id })).toBe(
      "nothing_to_do",
    );
    expect(w.fake.calls.length).toBe(calls);
    // Once the library is gone the tick deletes the row.
    await db.delete(L).where(eq(L.id, library.id));
    const tick = await runTick({
      db,
      logger: silentLogger,
      enqueue: async () => undefined,
      sliceBudgetMs: 60_000,
      connections: w.connections,
      now: w.now,
    });
    expect(tick.connectionsDeleted).toBe(1);
    expect(await connectionRow(row.id)).toBeUndefined();
  });

  it("deletes the ciphertexts even when the revocation fails: after bounded retries, and at once when the provider refuses", async () => {
    const w = world();
    const org = await makeOrg(db);
    const job = (connectionId: string) => ({ organizationId: org, connectionId });
    const keep = async (id: string, providerId = "fake") => {
      if (providerId === "fake") await connectedLibrary(org, id, `lib-${id}`);
      else {
        // A library of a provider this worker has no client for (the schema keeps `fake`
        // for the fake provider's connections, and `linear` for Linear's).
        await makeLibrary(db, org, {
          sourceType: "notion",
          connectionId: id,
          connectionProvider: providerId,
        });
      }
      await removed(id, w.now());
    };

    // The provider is down: two attempts keep the tokens for a retry, the third gives up.
    const down = await connect(w, org);
    await keep(down.row.id);
    w.fake.failNext("/oauth/revoke", 503, 100);
    expect(await w.connections.revoke(job(down.row.id))).toBe("retry");
    expect((await connectionRow(down.row.id))!.refreshTokenCiphertext).not.toBeNull();
    expect(await w.connections.revoke(job(down.row.id))).toBe("retry");
    expect(await w.connections.revoke(job(down.row.id))).toBe("deleted_unrevoked");
    expect(await connectionRow(down.row.id)).toMatchObject({
      accessTokenCiphertext: null,
      refreshTokenCiphertext: null,
      revokeAttempts: 3,
    });

    // An hour after the removal nothing waits for the provider any longer.
    const late = await connect(w, org, { externalAccountId: "acct-late" });
    await connectedLibrary(org, late.row.id, "late");
    await removed(late.row.id, w.now() - 61 * MINUTE);
    expect(await w.connections.revoke(job(late.row.id))).toBe("deleted_unrevoked");

    // The provider refuses the client: retrying would not help.
    const refusedWorld = world();
    const refused = await connect(refusedWorld, org, { externalAccountId: "acct-refused" });
    await keep(refused.row.id);
    const wrongSecret = createConnections({
      db,
      logger: silentLogger,
      providers: new Map([
        ["fake", { ...provider, client: { id: "shoko-dev", secret: "wrong-secret-wrong" } }],
      ]),
      encryptionKeys: [key],
      encryptionKey: key,
      http: refusedWorld.http,
    });
    expect(await wrongSecret.revoke(job(refused.row.id))).toBe("deleted_unrevoked");
    expect((await connectionRow(refused.row.id))!.accessTokenCiphertext).toBeNull();

    // No client for the provider on this worker, or a ciphertext its key does not open:
    // failures on Shoko's side, retried within the same bounds, then deleted all the same.
    const unknown = await connect(w, org, { externalAccountId: "acct-unknown", provider: "gone" });
    await keep(unknown.row.id, "gone");
    const garbled = await connect(refusedWorld, org, { externalAccountId: "acct-garbled" });
    await keep(garbled.row.id);
    await db
      .update(C)
      .set({ refreshTokenCiphertext: Buffer.alloc(40, 1) })
      .where(eq(C.id, garbled.row.id));
    for (const [connections, id] of [
      [w.connections, unknown.row.id],
      [refusedWorld.connections, garbled.row.id],
    ] as const) {
      expect(await connections.revoke(job(id))).toBe("retry");
      expect((await connectionRow(id))!.accessTokenCiphertext).not.toBeNull();
      expect(await connections.revoke(job(id))).toBe("retry");
      expect(await connections.revoke(job(id))).toBe("deleted_unrevoked");
    }
    const left = await db.select().from(C).where(eq(C.organizationId, org));
    expect(left.every((c) => c.accessTokenCiphertext === null && c.tokenKeyId === null)).toBe(true);
  });

  it("a provider without a revoke endpoint: the ciphertexts are deleted, nothing is called", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    await removed(row.id, w.now());
    const noRevoke = createConnections({
      db,
      logger: silentLogger,
      providers: new Map([["fake", { ...provider, revokeUrl: null }]]),
      encryptionKeys: [key],
      encryptionKey: key,
      http: w.http,
    });
    const calls = w.fake.calls.length;
    expect(await noRevoke.revoke({ organizationId: org, connectionId: row.id })).toBe(
      "not_supported",
    );
    expect(w.fake.calls.length).toBe(calls);
    expect(await connectionRow(row.id)).toBeUndefined();
  });
});

describe("deleting an organization", () => {
  it("removes its connections and revokes them before the organization row goes", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, tokens } = await connect(w, org);
    await db
      .insert(schema.organizationStates)
      .values({ organizationId: org, deletionRequestedAt: new Date(w.now()) });
    // No library left, but the tokens are still held: the organization stays.
    expect(await finishOrganizationDeletion(db, org)).toBe(false);
    const revocations: Array<{ organizationId: string; connectionId: string }> = [];
    const tick = () =>
      runTick({
        db,
        logger: silentLogger,
        enqueue: async () => undefined,
        enqueueRevocation: async (job) => void revocations.push(job),
        sliceBudgetMs: 60_000,
        connections: w.connections,
        now: w.now,
      });
    // The tick marks the organization's connections removed and asks for their revocation.
    expect(await tick()).toMatchObject({ organizationsDeleted: 0, connectionRevocationsSent: 1 });
    expect(await connectionRow(row.id)).toMatchObject({ status: "removed" });
    expect(revocations).toEqual([{ organizationId: org, connectionId: row.id }]);
    expect(await w.connections.revoke(revocations[0]!)).toBe("revoked");
    expect(w.fake.accepts(tokens.accessToken)).toBe(false);
    // The revocation finished the organization's deletion itself.
    expect(
      await db.select().from(schema.organizations).where(eq(schema.organizations.id, org)),
    ).toEqual([]);
  });
});

describe("the tick", () => {
  const tick = (w: World, extra: Partial<Parameters<typeof runTick>[0]> = {}) =>
    runTick({
      db,
      logger: silentLogger,
      enqueue: async () => undefined,
      sliceBudgetMs: 60_000,
      connections: w.connections,
      now: w.now,
      ...extra,
    });

  it("refreshes a connection whose refresh token would otherwise expire unused", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, tokens } = await connect(w, org);
    // 22 days in: 8 days of the refresh token's 30 left. Not yet.
    w.clock.now += 22 * 24 * 60 * MINUTE;
    expect((await tick(w)).connectionsRefreshed).toBe(0);
    // 24 days in: inside the last 7 days. Refreshed, with 30 new days.
    w.clock.now += 2 * 24 * 60 * MINUTE;
    expect((await tick(w)).connectionsRefreshed).toBe(1);
    const after = await connectionRow(row.id);
    expect(tokensOf(after!).refresh).not.toBe(tokens.refreshToken);
    expect(after!.refreshExpiresAt!.getTime()).toBe(w.now() + 30 * 24 * 60 * MINUTE);
    expect((await tick(w)).connectionsRefreshed).toBe(0);
    // Connections that need reconnecting or were removed are left alone.
    await db
      .update(C)
      .set({ status: "needs_reauth", refreshExpiresAt: new Date(w.now()) })
      .where(eq(C.id, row.id));
    expect((await tick(w)).connectionsRefreshed).toBe(0);
  });

  it("a keep-alive the provider cannot answer costs nothing and is tried again by the next tick", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    w.clock.now += 25 * 24 * 60 * MINUTE;
    w.fake.failNext("/oauth/token", 503, 3);
    expect(await w.connections.refreshDue()).toMatchObject({ refreshed: 0, failed: 1 });
    expect((await connectionRow(row.id))!.status).toBe("active");
    // The attempt is on record, so the next tick retries it (as an interrupted refresh).
    w.clock.now += 5 * MINUTE;
    expect(await w.connections.refreshDue()).toMatchObject({ refreshed: 1 });
  });

  it("deletes expired flows, re-sends revocations that did not finish, and survives a failing step", async () => {
    const w = world();
    const org = await makeOrg(db);
    const [user] = await db
      .insert(schema.users)
      .values({
        id: crypto.randomUUID(),
        name: "U",
        email: `u-${crypto.randomUUID()}@example.test`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    const flow = (minutes: number) => ({
      organizationId: org,
      userId: user!.id,
      sessionId: "s",
      provider: "fake",
      stateHash: crypto.randomUUID(),
      expiresAt: new Date(w.now() + minutes * MINUTE),
    });
    await db.insert(schema.connectionFlows).values([flow(-1), flow(20)]);
    const stuck = await connect(w, org);
    await db
      .update(C)
      .set({ status: "removed", removedAt: new Date(w.now() - 3 * MINUTE) })
      .where(eq(C.id, stuck.row.id));
    const fresh = await connect(w, org, { externalAccountId: "acct-fresh" });
    await db
      .update(C)
      .set({ status: "removed", removedAt: new Date(w.now()) })
      .where(eq(C.id, fresh.row.id));
    const sent: string[] = [];
    const result = await tick(w, {
      enqueueRevocation: async (job) => void sent.push(job.connectionId),
    });
    expect(result).toMatchObject({ connectionFlowsDeleted: 1, connectionRevocationsSent: 1 });
    expect(sent).toEqual([stuck.row.id]);
    expect(await db.select().from(schema.connectionFlows)).toHaveLength(1);
    // A queue that is down is logged and the tick goes on.
    const failing = await tick(w, {
      enqueueRevocation: async () => {
        throw new Error("queue down");
      },
    });
    expect(failing.connectionRevocationsSent).toBe(0);
    // Without the connections module (unit tests of other steps) the step is skipped.
    const { connections: _c, ...without } = { connections: w.connections };
    expect(
      (
        await runTick({
          db,
          logger: silentLogger,
          enqueue: async () => undefined,
          sliceBudgetMs: 60_000,
          ...without,
        })
      ).connectionsRefreshed,
    ).toBe(0);
  });
});

describe("the worker's routes", () => {
  it("POST /internal/revoke-connection revokes for an authorized caller only, and logs no token", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, tokens } = await connect(w, org);
    await db.update(C).set({ status: "removed", removedAt: new Date() }).where(eq(C.id, row.id));
    const lines: string[] = [];
    const app = createWorkerApp({
      config,
      db,
      logger: createLogger("worker", "debug", {}, (l) => lines.push(l), { redact: true }),
      index: new MemoryLibraryIndex(),
      connectionsHttp: w.http,
    });
    const post = (body: unknown, authorization = `Bearer ${SECRET}`) =>
      app.request("/internal/revoke-connection", {
        method: "POST",
        headers: { authorization, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await post({ organizationId: org, connectionId: row.id }, "Bearer nope")).status).toBe(
      401,
    );
    expect((await post({ organizationId: org })).status).toBe(400);
    const res = await post({ organizationId: org, connectionId: row.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ outcome: "revoked" });
    expect(w.fake.activeGrants()).toEqual([]);
    const out = lines.join("\n");
    expect(out).toContain("connection revocation");
    for (const secret of [tokens.accessToken, tokens.refreshToken!, "fake-client-secret-0001"]) {
      expect(out).not.toContain(secret);
    }
    // A revocation the provider could not confirm asks the queue to try again.
    const second = await connect(w, org, { externalAccountId: "acct-2" });
    await makeLibrary(db, org, {
      sourceType: "fake",
      connectionId: second.row.id,
      connectionProvider: "fake",
    });
    await db
      .update(C)
      .set({ status: "removed", removedAt: new Date() })
      .where(and(eq(C.id, second.row.id)));
    w.fake.failNext("/oauth/revoke", 503, 100);
    expect((await post({ organizationId: org, connectionId: second.row.id })).status).toBe(503);
  });

  it("a worker without the fake provider's configuration (production) never runs the fake connector", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    // Even with a base URL planted in the library's own settings.
    const library = await makeLibrary(db, org, {
      sourceType: "fake",
      connectionId: row.id,
      connectionProvider: "fake",
      sourceConfig: { spaceId: "sp-eng", baseUrl: "https://evil.example" },
    });
    // The schema refuses a `fake` library that has no connection at all.
    await expect(
      makeLibrary(db, org, {
        sourceType: "fake",
        sourceConfig: { spaceId: "sp-eng", baseUrl: "https://evil.example" },
        credentialCiphertext: Buffer.from("x"),
        credentialKeyId: "k1",
      }),
    ).rejects.toThrow();
    const requests: string[] = [];
    const http = {
      fetch: async (input: string | URL) => {
        requests.push(String(input));
        return new Response("{}", { status: 500 });
      },
    };
    const {
      FAKE_OAUTH_URL: _u,
      FAKE_OAUTH_CLIENT_ID: _i,
      FAKE_OAUTH_CLIENT_SECRET: _s,
      ...env
    } = ENV;
    const app = createWorkerApp({
      config: parseConfig(env),
      db,
      logger: silentLogger,
      index: new MemoryLibraryIndex(),
      connectorFor: (type) => createConnector(type, http),
      connectionsHttp: http,
      enqueue: async () => undefined,
    });
    const res = await app.request("/sync", {
      method: "POST",
      headers: { authorization: `Bearer ${SECRET}`, "content-type": "application/json" },
      body: JSON.stringify({ organizationId: org, libraryId: library.id, trigger: "manual" }),
    });
    expect(await res.json()).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(/not set up for fake/),
    });
    expect(requests).toEqual([]);
    expect((await connectionRow(row.id))!.status).toBe("active");
  });

  it("POST /sync reads a connection library through the worker's own providers", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    const index = new MemoryLibraryIndex();
    const app = createWorkerApp({
      config,
      db,
      logger: silentLogger,
      index,
      connectorFor: (type) => createConnector(type, w.http),
      connectionsHttp: w.http,
      enqueue: async () => undefined,
    });
    const res = await app.request("/sync", {
      method: "POST",
      headers: { authorization: `Bearer ${SECRET}`, "content-type": "application/json" },
      body: JSON.stringify({ organizationId: org, libraryId: library.id, trigger: "manual" }),
    });
    expect(await res.json()).toMatchObject({ outcome: "succeeded" });
    expect(index.documents(library.id)).toHaveLength(3);
  });
});

// Issue #52 (reviewer L4 on PR #45). The class: no configuration mistake on Shoko's side
// may be read as a withdrawn grant. A wrong key is covered above; here the worker holds
// another valid client of the same provider (staging's pair deployed to production).
describe("a worker configured with another valid client of the provider", () => {
  const state = async (connectionId: string, libraryId: string) =>
    `${(await connectionRow(connectionId))!.status}/${(await libraryRow(libraryId))!.status}`;

  it("presents no grant it was not issued: nothing is sent, nothing changes, and the right client reads on", async () => {
    const w = world();
    const tenant = async (i: number) => {
      const org = await makeOrg(db);
      const { row } = await connect(w, org);
      return { row, library: await connectedLibrary(org, row.id, `lib-${i}`) };
    };
    const tenants = [await tenant(0), await tenant(1), await tenant(2)];
    const lines: Array<Record<string, unknown>> = [];
    const misdeployed = w.workerWith(otherClient, lines);
    const calls = w.fake.calls.length;
    const check = async () => {
      for (const t of tenants) {
        // The plain path (or, once due, the refresh), then the forced one.
        await expect(misdeployed.resolveAccess(t.library)).rejects.toMatchObject({
          kind: "unavailable",
          message: expect.stringMatching(/Nothing was changed; Shoko will try again/),
        });
        expect(await misdeployed.accessRefused(t.library)).toMatchObject({ kind: "unavailable" });
        expect(await state(t.row.id, t.library.id)).toBe("active/ready");
      }
    };
    await check();
    w.clock.now += 58 * MINUTE; // the tokens are due for a refresh
    await check();
    // Weeks later the refresh tokens are close to expiring unused: the tick's keep-alive.
    w.clock.now += 25 * 24 * 60 * MINUTE;
    expect(await misdeployed.refreshDue()).toEqual({ refreshed: 0, failed: 3, needsReauth: 0 });
    expect(w.fake.calls.length).toBe(calls);
    for (const t of tenants) expect(await state(t.row.id, t.library.id)).toBe("active/ready");
    // Loud, and it names both clients (ids, never a secret).
    const alerts = lines.filter((l) => l.alert === "connection-client-mismatch");
    expect(alerts.length).toBeGreaterThanOrEqual(3);
    expect(alerts[0]).toMatchObject({
      severity: "ERROR",
      connectionId: tenants[0]!.row.id,
      issuedTo: "shoko-dev",
      configured: "shoko-staging",
    });
    expect(JSON.stringify(lines)).not.toContain(OTHER_CLIENT.secret);

    // The right pair back: every connection refreshes with the refresh token it had.
    for (const t of tenants) {
      const access = await w.connections.resolveAccess(t.library);
      expect(w.fake.accepts(access!.credential!)).toBe(true);
      expect(await state(t.row.id, t.library.id)).toBe("active/ready");
    }
    expect(w.fake.count("/oauth/token", ["grant_type", "refresh_token"])).toBe(3);
  });

  it("a removal is not answered with a revocation the provider would ignore: no attempt is used up, and the tokens wait for the right client", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    await db
      .update(C)
      .set({ status: "removed", removedAt: new Date(w.now()) })
      .where(eq(C.id, row.id));
    const calls = w.fake.calls.length;
    const misdeployed = w.workerWith(otherClient);
    // More often than the bound on a provider that cannot be reached (three attempts).
    for (let i = 0; i < 5; i++) {
      w.clock.now += 20 * MINUTE;
      expect(await misdeployed.revoke({ organizationId: org, connectionId: row.id })).toBe("retry");
    }
    expect(w.fake.calls.length).toBe(calls);
    expect(await connectionRow(row.id)).toMatchObject({ revokeAttempts: 0 });
    expect((await connectionRow(row.id))!.accessTokenCiphertext).not.toBeNull();
    expect(w.fake.activeGrants()).toHaveLength(1);
    // The right client is back: revoked at the provider, for real.
    expect(await w.connections.revoke({ organizationId: org, connectionId: row.id })).toBe(
      "revoked",
    );
    expect(w.fake.activeGrants()).toEqual([]);
  });

  it("a client changed for good does not keep a removed connection's tokens for ever: after a week they are deleted, unrevoked, with a warning", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    await connectedLibrary(org, row.id);
    await db
      .update(C)
      .set({ status: "removed", removedAt: new Date(w.now()) })
      .where(eq(C.id, row.id));
    const lines: Array<Record<string, unknown>> = [];
    const changed = w.workerWith(otherClient, lines);
    w.clock.now += REVOKE_FOREIGN_CLIENT_WINDOW_MS - MINUTE;
    expect(await changed.revoke({ organizationId: org, connectionId: row.id })).toBe("retry");
    w.clock.now += 2 * MINUTE;
    expect(await changed.revoke({ organizationId: org, connectionId: row.id })).toBe(
      "deleted_unrevoked",
    );
    expect(await connectionRow(row.id)).toMatchObject({
      accessTokenCiphertext: null,
      refreshTokenCiphertext: null,
    });
    expect(lines.some((l) => l.alert === "connection-revoke-unconfirmed")).toBe(true);
    expect(w.fake.count("/oauth/revoke")).toBe(0);
  });

  it("a reconnect through another client while a refresh waits for the lock: the refresh presents nothing", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org);
    const library = await connectedLibrary(org, row.id);
    w.clock.now += 58 * MINUTE; // due: the slice goes for the lock
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let held!: () => void;
    const holding = new Promise<void>((resolve) => (held = resolve));
    // Web's callback, as `storeConnection` does it: lock, then the other client's tokens.
    const callback = db.transaction(async (tx) => {
      await lockConnection(tx, row.id);
      held();
      await gate;
      await tx.update(C).set({ clientId: OTHER_CLIENT.id }).where(eq(C.id, row.id));
    });
    await holding;
    const calls = w.fake.calls.length;
    const refresh = w.connections.resolveAccess(library).then(
      () => "read",
      (error: ConnectorError) => error.kind,
    );
    // Released only once the refresh is waiting for the connection's lock.
    for (;;) {
      const { rows } = await db.execute<{ waiting: number }>(
        sql`SELECT count(*)::int AS waiting FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`,
      );
      if (rows[0]!.waiting > 0) break;
    }
    release();
    await callback;
    expect(await refresh).toBe("unavailable");
    expect(w.fake.calls.length).toBe(calls);
    expect(await state(row.id, library.id)).toBe("active/ready");
  });

  // Issue #29 (from the review of PR #54): migration 0017 leaves such a row as "needs
  // reconnecting" with a client that is nobody's, so Reconnect is offered and records it.
  it("a connection from before the client was recorded asks to be reconnected, presents nothing meanwhile, and works once reconnected", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row } = await connect(w, org, {
      clientId: schema.UNRECORDED_CLIENT,
      status: "needs_reauth",
    });
    const library = await connectedLibrary(org, row.id);
    const calls = w.fake.calls.length;
    await expect(w.connections.resolveAccess(library)).rejects.toMatchObject({
      kind: "auth",
      message: RECONNECT,
    });
    expect(await w.connections.accessRefused(library)).toMatchObject({ message: RECONNECT });
    // Even if something made it active again without an authorization: no client is
    // "unrecorded", so nothing of it is presented.
    await db.update(C).set({ status: "active" }).where(eq(C.id, row.id));
    await expect(w.connections.resolveAccess(library)).rejects.toMatchObject({
      kind: "unavailable",
    });
    expect(w.fake.calls.length).toBe(calls);
    // Web's reconnect stores the client with the new tokens (apps/web/test).
    await db.update(C).set({ clientId: provider.client.id }).where(eq(C.id, row.id));
    expect(await w.connections.resolveAccess(library)).toMatchObject({
      credential: expect.any(String),
    });
  });
});
