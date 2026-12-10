/**
 * Issue #35: a Linear library synced by the worker through its connection, against real
 * Postgres and a fake Linear at Linear's own URLs (`fakeLinear`). The connector reads with
 * the connection's access token as Bearer and only the library's team; the token is
 * refreshed with rotation when due (the client in the form body), a lost refresh answer is
 * retried with the same refresh token inside Linear's 30 minutes, a grant withdrawn at
 * Linear turns into "needs reconnecting", a removal revokes at Linear, and a library added
 * with a pasted key before fails with its message without a request to Linear.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseConfig } from "@shoko/config";
import {
  authorizationUrl,
  connectionProviders,
  createConnector,
  exchangeAuthorizationCode,
  openToken,
  pkceChallenge,
  randomToken,
  reconnectMessage,
  sealToken,
  type HttpDeps,
} from "@shoko/connectors";
import { fakeLinear } from "@shoko/connectors/testing";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { createWorkerApp } from "../src/app";
import { createConnections } from "../src/connections";
import { MemoryLibraryIndex } from "../src/memory-index";
import { makeLibrary, makeOrg, silentLogger } from "./support";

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

const SECRET = "s".repeat(24);
const CLIENT = { id: "lin-client-0001", secret: "lin-client-secret-0001" };
const CALLBACK = "https://stillshoko.com/api/connections/linear/callback";
const config = parseConfig({
  DATABASE_URL: "postgres://x@localhost/x",
  BETTER_AUTH_SECRET: "x".repeat(40),
  WORKER_SHARED_SECRET: SECRET,
  WORKER_URL: "https://worker.example.run.app",
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
  LINEAR_OAUTH_CLIENT_ID: CLIENT.id,
  LINEAR_OAUTH_CLIENT_SECRET: CLIENT.secret,
});
const key = config.tokenEncryption!;
const linear = connectionProviders(config).get("linear")!;
const RECONNECT = reconnectMessage("Linear");
const MINUTE = 60_000;
const C = schema.connections;
const L = schema.libraries;

function world() {
  const clock = { now: Date.now() };
  const now = () => clock.now;
  const fake = fakeLinear({
    clients: [{ ...CLIENT, redirectUris: [CALLBACK] }],
    workspaces: [
      {
        id: "org-acme",
        name: "Acme",
        urlKey: "acme",
        user: { id: "user-alice", name: "Alice Example" },
        teams: [
          {
            id: "team-eng",
            key: "ENG",
            name: "Engineering",
            issues: [
              { id: "i1", identifier: "ENG-1", title: "Heron rollout", description: "heron plan" },
              { id: "i2", identifier: "ENG-2", title: "Login fails" },
            ],
          },
          {
            id: "team-ops",
            key: "OPS",
            name: "Operations",
            issues: [{ id: "i3", identifier: "OPS-1", title: "Pager rota" }],
          },
        ],
      },
    ],
    now,
  });
  const http: HttpDeps = { fetch: fake.fetch, sleep: async () => undefined, now };
  const index = new MemoryLibraryIndex();
  const app = createWorkerApp({
    config,
    db,
    logger: silentLogger,
    index,
    connectorFor: (type) => createConnector(type, http),
    connectionsHttp: http,
    enqueue: async () => undefined,
    now,
  });
  const sync = async (organizationId: string, libraryId: string) => {
    const res = await app.request("/sync", {
      method: "POST",
      headers: { authorization: `Bearer ${SECRET}`, "content-type": "application/json" },
      body: JSON.stringify({ organizationId, libraryId, trigger: "manual" }),
    });
    return (await res.json()) as { outcome: string; error?: string };
  };
  const connections = createConnections({
    db,
    logger: silentLogger,
    providers: new Map([[linear.id, linear]]),
    encryptionKeys: [key],
    encryptionKey: key,
    http,
    now,
  });
  return { clock, now, fake, http, index, sync, app, connections };
}
type World = ReturnType<typeof world>;

/** A real grant at the fake Linear, stored as web's callback stores it. */
async function connect(w: World, organizationId: string) {
  const verifier = randomToken();
  const back = await w.fake.approve(
    authorizationUrl(linear, {
      redirectUri: CALLBACK,
      state: randomToken(),
      codeChallenge: pkceChallenge(verifier),
    }),
  );
  const tokens = await exchangeAuthorizationCode(
    linear,
    { code: back.searchParams.get("code")!, redirectUri: CALLBACK, codeVerifier: verifier },
    w.http,
  );
  const id = crypto.randomUUID();
  const [row] = await db
    .insert(C)
    .values({
      id,
      organizationId,
      provider: "linear",
      externalAccountId: "org-acme/user-alice",
      displayName: "Acme",
      scopes: "read",
      clientId: CLIENT.id,
      accessTokenCiphertext: sealToken(tokens.accessToken, id, "access", key),
      refreshTokenCiphertext: sealToken(tokens.refreshToken!, id, "refresh", key),
      tokenKeyId: key.keyId,
      accessExpiresAt: new Date(w.now() + tokens.expiresInMs!),
      refreshExpiresAt: new Date(w.now() + 30 * 24 * 60 * MINUTE),
    })
    .returning();
  const library = await makeLibrary(db, organizationId, {
    name: "Acme/Engineering",
    sourceType: "linear",
    sourceConfig: {
      teamId: "team-eng",
      team: "Engineering",
      teamKey: "ENG",
      resourceId: "team-eng",
    },
    connectionId: id,
    connectionProvider: "linear",
    status: "pending",
  });
  return { row: row!, tokens, library };
}

const connectionRow = async (id: string) => (await db.select().from(C).where(eq(C.id, id)))[0];
const libraryRow = async (id: string) => (await db.select().from(L).where(eq(L.id, id)))[0];
const graphqlCalls = (w: World) => w.fake.calls.filter((c) => c.path === "/graphql");

describe("a Linear library", () => {
  it("syncs its team only, reading with the connection's access token as Bearer", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { library, tokens } = await connect(w, org);
    expect(await w.sync(org, library.id)).toMatchObject({ outcome: "succeeded" });
    expect(
      w.index
        .documents(library.id)
        .map((d) => d.path)
        .sort(),
    ).toEqual(["ENG/ENG-1.md", "ENG/ENG-2.md"]);
    // What an agent's search then reads.
    const heron = w.index.documents(library.id).find((d) => d.path === "ENG/ENG-1.md")!;
    expect(heron.content).toContain("heron plan");
    expect(new Set(graphqlCalls(w).map((c) => c.authorization))).toEqual(
      new Set([`Bearer ${tokens.accessToken}`]),
    );
    expect(await libraryRow(library.id)).toMatchObject({ status: "ready", lastError: null });
  });

  it("refreshes a day later with rotation, and retries a lost answer with the same refresh token within Linear's 30 minutes", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, library, tokens } = await connect(w, org);
    expect(await w.sync(org, library.id)).toMatchObject({ outcome: "succeeded" });

    // A day later the access token has expired. Linear rotates, and every answer is lost.
    w.clock.now += 24 * 60 * MINUTE;
    w.fake.loseNextResponse("/oauth/token", 2);
    expect(await w.sync(org, library.id)).toMatchObject({ outcome: "failed" });
    const stuck = (await connectionRow(row.id))!;
    expect(stuck).toMatchObject({ status: "active" });
    expect(stuck.refreshAttemptedAt).toBeInstanceOf(Date);
    // 25 minutes later the tick's keep-alive tries the same refresh token again: Linear
    // gives the rotated pair once more, and Shoko stores it.
    w.clock.now += 25 * MINUTE;
    expect(await w.connections.refreshDue()).toMatchObject({ refreshed: 1, needsReauth: 0 });
    expect(await w.sync(org, library.id)).toMatchObject({ outcome: "succeeded" });

    const refreshes = w.fake.calls.filter(
      (c) => c.path === "/oauth/token" && c.params.grant_type === "refresh_token",
    );
    expect(new Set(refreshes.map((c) => c.params.refresh_token))).toEqual(
      new Set([tokens.refreshToken]),
    );
    expect(
      refreshes.every((c) => c.params.client_id === CLIENT.id && c.authorization === null),
    ).toBe(true);
    const after = (await connectionRow(row.id))!;
    const stored = openToken(after.refreshTokenCiphertext!, row.id, "refresh", after.tokenKeyId!, [
      key,
    ]);
    expect(stored).not.toBe(tokens.refreshToken);
    expect(after).toMatchObject({ status: "active", refreshAttemptedAt: null, lastError: null });
    // A new refresh token lives 30 days from its issue.
    expect(after.refreshExpiresAt!.getTime() - after.lastRefreshedAt!.getTime()).toBe(
      30 * 24 * 60 * MINUTE,
    );
  });

  it("a lost refresh answer is not recoverable after Linear's 30 minutes: the connection needs reconnecting", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, library } = await connect(w, org);
    w.clock.now += 24 * 60 * MINUTE;
    w.fake.loseNextResponse("/oauth/token", 2);
    expect(await w.sync(org, library.id)).toMatchObject({ outcome: "failed" });
    w.clock.now += 31 * MINUTE;
    expect(await w.connections.refreshDue()).toMatchObject({ refreshed: 0, needsReauth: 1 });
    expect((await connectionRow(row.id))!.status).toBe("needs_reauth");
    expect(await libraryRow(library.id)).toMatchObject({ status: "error", lastError: RECONNECT });
  });

  it("withdrawn at Linear: the next sync marks the connection needing reconnecting, and later syncs ask Linear nothing", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, library } = await connect(w, org);
    expect(await w.sync(org, library.id)).toMatchObject({ outcome: "succeeded" });
    // The person removes Shoko in Linear (Settings, Security & access): Linear answers the
    // token with AUTHENTICATION_ERROR and the refresh token with invalid_grant.
    w.fake.revokeGrants();
    expect(await w.sync(org, library.id)).toMatchObject({ outcome: "failed", error: RECONNECT });
    expect((await connectionRow(row.id))!.status).toBe("needs_reauth");
    expect(await libraryRow(library.id)).toMatchObject({ status: "error", lastError: RECONNECT });
    // What was indexed stays searchable.
    expect(w.index.documents(library.id)).toHaveLength(2);
    const calls = w.fake.calls.length;
    expect(await w.sync(org, library.id)).toMatchObject({ error: RECONNECT });
    expect(w.fake.calls.length).toBe(calls);
  });

  it("only the access token ended early: it is renewed and the sync carries on without an error", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { library } = await connect(w, org);
    w.fake.expireAccessTokens();
    const first = await w.sync(org, library.id);
    // Renewed and handed on to the next slice (or finished in this one).
    expect(["succeeded", "continued"]).toContain(first.outcome);
    if (first.outcome !== "succeeded") {
      expect(await w.sync(org, library.id)).toMatchObject({ outcome: "succeeded" });
    }
    expect(await libraryRow(library.id)).toMatchObject({ lastError: null });
  });

  it("a removal revokes at Linear, with the token in the form, and deletes the ciphertexts", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, tokens } = await connect(w, org);
    await db
      .update(C)
      .set({ status: "removed", removedAt: new Date(w.now()) })
      .where(eq(C.id, row.id));
    expect(await w.connections.revoke({ organizationId: org, connectionId: row.id })).toBe(
      "revoked",
    );
    expect(w.fake.activeGrants()).toEqual([]);
    const revokes = w.fake.calls.filter((c) => c.path === "/oauth/revoke");
    expect(revokes.map((c) => [c.params.token_type_hint, c.authorization])).toEqual([
      ["refresh_token", null],
      ["access_token", null],
    ]);
    expect(revokes[0]!.params.token).toBe(tokens.refreshToken);
    // Kept library: the row stays, without tokens.
    expect(await connectionRow(row.id)).toMatchObject({
      accessTokenCiphertext: null,
      refreshTokenCiphertext: null,
    });
  });

  it("after Linear's revocation notice (web makes the tokens due), the tick asks Linear and only its refusal stops the connection", async () => {
    const w = world();
    const org = await makeOrg(db);
    const { row, library } = await connect(w, org);
    // What web's webhook does with a signed notice (apps/web/lib/connections/webhook.ts).
    const madeDue = () =>
      db
        .update(C)
        .set({ accessExpiresAt: new Date(w.now()), refreshExpiresAt: new Date(w.now()) })
        .where(eq(C.id, row.id));

    // The grant still stands (another person removed Shoko, or the notice was about
    // someone else's grant): Linear renews it, nothing stops.
    await madeDue();
    expect(await w.connections.refreshDue()).toMatchObject({ refreshed: 1, needsReauth: 0 });
    expect(await connectionRow(row.id)).toMatchObject({ status: "active", lastError: null });
    expect((await connectionRow(row.id))!.refreshExpiresAt!.getTime()).toBeGreaterThan(
      w.now() + 29 * 24 * 60 * MINUTE,
    );
    expect(await w.sync(org, library.id)).toMatchObject({ outcome: "succeeded" });

    // The grant is gone at Linear: invalid_grant, and the connection and its library stop.
    w.fake.revokeGrants();
    await madeDue();
    expect(await w.connections.refreshDue()).toMatchObject({ refreshed: 0, needsReauth: 1 });
    expect((await connectionRow(row.id))!.status).toBe("needs_reauth");
    expect(await libraryRow(library.id)).toMatchObject({ status: "error", lastError: RECONNECT });
  });
});
