/**
 * D25, issue #30: the generic connection flow against a real database and Better Auth,
 * with a fake OAuth provider that behaves like the real ones (`FakeOAuthProvider`). The
 * security cases come first: a replayed, expired, foreign-session, foreign-user,
 * foreign-organization or wrong-provider `state` is refused before the provider is asked
 * anything; a grant with more than the read scope is refused and revoked; members can do
 * nothing; tokens exist only as ciphertext bound to their connection.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { ForbiddenError, readableLibraryIds } from "@shoko/access";
import { parseConfig } from "@shoko/config";
import {
  connectionRemovedMessage,
  fakeProvider,
  openToken,
  pkceChallenge,
  reconnectMessage,
  sha256Hex,
} from "@shoko/connectors";
import { FakeOAuthProvider } from "@shoko/connectors/testing";
import { schema } from "@shoko/db";
import {
  cancelConnection,
  completeConnection,
  CONNECTION_MESSAGES,
  connectionCallbackUrl,
  connectionChoices,
  connectionErrorMessage,
  connectionErrorTarget,
  connectionPickerTarget,
  createConnectionLibraries,
  refreshExpiry,
  startConnection,
  startedFromShoko,
} from "../lib/connections/flow";
import {
  libraryConnection,
  listSourceConnections,
  removeConnection,
} from "../lib/connections/manage";
import type { DashboardContext } from "../lib/dashboard/context";
import { deleteOrganization } from "../lib/dashboard/organization";
import { VERIFY_EMAIL_FIRST } from "../lib/dashboard/roles";
import { setupDashboardTest } from "./helpers";

const h = await setupDashboardTest();
afterAll(() => h.t.close());

const ISSUER = "http://localhost:4010";
const CLIENT = { id: "shoko-dev", secret: "fake-client-secret-0001" };
const CALLBACK = "http://web.test/api/connections/fake/callback";

const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
  WORKER_SHARED_SECRET: "test-worker-secret-0001",
  WEB_PUBLIC_URL: "http://web.test",
  MCP_PUBLIC_URL: "http://localhost:3998",
  TOKEN_ENCRYPTION_KEY: h.config.tokenEncryption!.key.toString("base64"),
  FAKE_OAUTH_URL: ISSUER,
  FAKE_OAUTH_CLIENT_ID: CLIENT.id,
  FAKE_OAUTH_CLIENT_SECRET: CLIENT.secret,
});
const keys = [config.tokenEncryption!];

const doc = (id: string) => ({ id, path: `${id}.md`, title: id, content: `text of ${id}` });
const accounts = () => [
  {
    id: "acct-acme",
    name: "Acme",
    login: "alice@acme",
    spaces: [
      { id: "sp-eng", name: "Engineering", documents: [doc("e1"), doc("e2"), doc("e3")] },
      { id: "sp-ops", name: "Operations", documents: [doc("o1")] },
    ],
  },
  {
    id: "acct-beta",
    name: "Beta",
    login: "alice@beta",
    spaces: [{ id: "sp-b", name: "Notes", documents: [doc("b1")] }],
  },
];

function provider() {
  return new FakeOAuthProvider({
    issuer: ISSUER,
    clients: [{ ...CLIENT, redirectUris: [CALLBACK] }],
    accounts: accounts(),
  });
}

async function person(name: string) {
  const p = await h.signUp(name);
  const session = await h.auth.api.getSession({ headers: p.headers });
  return { ...p, sessionId: session!.session.id };
}
type Person = Awaited<ReturnType<typeof person>>;

function ctxOf(
  p: Person,
  fake: FakeOAuthProvider,
  organizationId = p.organizationId,
): DashboardContext {
  return {
    ...h.ctxFor(p, organizationId),
    config,
    actor: { userId: p.userId, organizationId, sessionId: p.sessionId },
    providerHttp: { fetch: fake.fetch, sleep: async () => undefined },
  };
}

/** Start, and return the authorization URL with the state the provider will hand back. */
async function start(ctx: DashboardContext, connectionId?: string) {
  const url = new URL(await startConnection(ctx, "fake", { connectionId }));
  return { url, state: url.searchParams.get("state")! };
}

/** The whole authorization as the person does it: start, allow at the provider, come back. */
async function connect(
  ctx: DashboardContext,
  fake: FakeOAuthProvider,
  options: { accountId?: string; connectionId?: string } = {},
) {
  const { url } = await start(ctx, options.connectionId);
  const back = await fake.approve(url.href, { accountId: options.accountId });
  return completeConnection(ctx, "fake", {
    code: back.searchParams.get("code")!,
    state: back.searchParams.get("state")!,
    iss: back.searchParams.get("iss"),
  });
}

const connectionsOf = (organizationId: string) =>
  h.db
    .select()
    .from(schema.connections)
    .where(eq(schema.connections.organizationId, organizationId));

const tokenCalls = (fake: FakeOAuthProvider) => fake.count("/oauth/token");

beforeEach(() => {
  for (const job of Object.values(h.jobs)) job.mockClear();
  return h.t.truncateAll();
});

describe("connecting", () => {
  it("authorizes with PKCE and a hashed state, reads the account with the new token, and stores only ciphertext", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    const { url, state } = await start(ctx);
    expect(url.origin + url.pathname).toBe(`${ISSUER}/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: "code",
      client_id: CLIENT.id,
      redirect_uri: CALLBACK,
      scope: "read",
      code_challenge_method: "S256",
    });
    expect(state).toHaveLength(43);
    const [started] = await h.db.select().from(schema.connectionFlows);
    expect(started).toMatchObject({
      provider: "fake",
      stateHash: sha256Hex(state),
      userId: alice.userId,
      organizationId: alice.organizationId,
      sessionId: alice.sessionId,
      connectionId: null,
    });
    expect(JSON.stringify(started)).not.toContain(state);

    const back = await fake.approve(url.href);
    const code = back.searchParams.get("code")!;
    const flowId = await completeConnection(ctx, "fake", {
      code,
      state,
      iss: back.searchParams.get("iss"),
    });

    // PKCE: the verifier sent matches the challenge in the authorization request.
    const exchange = fake.calls.find((c) => c.path === "/oauth/token")!;
    expect(pkceChallenge(exchange.params.code_verifier!)).toBe(
      url.searchParams.get("code_challenge"),
    );
    expect(exchange.params.redirect_uri).toBe(CALLBACK);

    const [connection] = await connectionsOf(alice.organizationId);
    expect(connection).toMatchObject({
      provider: "fake",
      externalAccountId: "acct-acme",
      displayName: "Acme",
      status: "active",
      scopes: "read",
      tokenKeyId: "k1",
      connectedByUserId: alice.userId,
      connectedByExternalLogin: "alice@acme",
      lastError: null,
    });
    // The tokens the provider issued are in the row only as ciphertext bound to it.
    const access = openToken(
      connection!.accessTokenCiphertext!,
      connection!.id,
      "access",
      "k1",
      keys,
    );
    const refresh = openToken(
      connection!.refreshTokenCiphertext!,
      connection!.id,
      "refresh",
      "k1",
      keys,
    );
    expect(fake.accepts(access)).toBe(true);
    expect(refresh).toMatch(/^fkr_/);
    expect(connection!.accessExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
    expect(connection!.refreshExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    // Nowhere in the database in the clear: not the tokens, the code, the state or the verifier.
    const [flow] = await h.db.select().from(schema.connectionFlows);
    expect(flow).toMatchObject({ id: flowId, codeVerifier: null, connectionId: connection!.id });
    const dump = JSON.stringify([
      await h.db.select().from(schema.connections),
      await h.db.select().from(schema.connectionFlows),
      await h.db.select().from(schema.auditLog),
    ]);
    for (const secret of [access, refresh, code, state, exchange.params.code_verifier!]) {
      expect(dump).not.toContain(secret);
    }
    const audit = await h.db.select().from(schema.auditLog);
    expect(audit).toEqual([
      expect.objectContaining({
        action: "connection.connect",
        targetType: "connection",
        targetId: connection!.id,
        metadata: { provider: "fake", account: "Acme", externalLogin: "alice@acme" },
      }),
    ]);

    expect(await connectionChoices(ctx, flowId)).toEqual({
      provider: { id: "fake", label: "Fake provider" },
      connection: { id: connection!.id, displayName: "Acme" },
      resources: [
        { id: "sp-eng", name: "Engineering", library: "Acme/Engineering", added: false },
        { id: "sp-ops", name: "Operations", library: "Acme/Operations", added: false },
      ],
    });
  });

  it("refuses a replayed, expired, forged, foreign-session, foreign-user and foreign-organization state before asking the provider", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    const approved = async (from: DashboardContext = ctx) => {
      const { url } = await start(from);
      const back = await fake.approve(url.href);
      return { code: back.searchParams.get("code")!, state: back.searchParams.get("state")! };
    };
    const refused = { code: "start_again" };

    // Replay: single use. The second callback does not reach the provider.
    const first = await approved();
    await completeConnection(ctx, "fake", first);
    expect(tokenCalls(fake)).toBe(1);
    await expect(completeConnection(ctx, "fake", first)).rejects.toMatchObject(refused);

    // Never issued.
    await expect(
      completeConnection(ctx, "fake", {
        code: "c",
        state: "forged-state-forged-state-forged-state-xx",
      }),
    ).rejects.toMatchObject(refused);

    // Expired (10 minutes).
    const late = await approved();
    await expect(
      completeConnection(ctx, "fake", { ...late, now: new Date(Date.now() + 11 * 60_000) }),
    ).rejects.toMatchObject(refused);

    // Another person's browser presents Alice's state, even an admin of the same organization.
    const mallory = await person("Mallory");
    await h.join(mallory, alice.organizationId, "admin");
    const stolen = await approved();
    await expect(
      completeConnection(ctxOf(mallory, fake, alice.organizationId), "fake", stolen),
    ).rejects.toMatchObject(refused);
    // The state is bound to the person as well as to the session (defence in depth).
    await expect(
      completeConnection(
        {
          ...ctxOf(mallory, fake, alice.organizationId),
          actor: { ...ctx.actor, userId: mallory.userId },
        },
        "fake",
        stolen,
      ),
    ).rejects.toMatchObject(refused);
    // That attempt did not use the state up for Alice: only its owner can consume it.
    await completeConnection(ctx, "fake", stolen);
    expect(tokenCalls(fake)).toBe(2);

    // Alice's own state in another of her sessions.
    const second = await approved();
    const otherSession = { ...ctx, actor: { ...ctx.actor, sessionId: "another-session" } };
    await expect(completeConnection(otherSession, "fake", second)).rejects.toMatchObject(refused);

    // A state started in one organization cannot complete in another.
    const otherOrg = (await h.auth.api.createOrganization({
      headers: alice.headers,
      body: { name: "Alice Two", slug: `alice-two-${Date.now()}` },
    }))!;
    const third = await approved();
    await expect(
      completeConnection(ctxOf(alice, fake, otherOrg.id), "fake", third),
    ).rejects.toMatchObject(refused);

    // Oversized input is refused without a query or a request.
    await expect(
      completeConnection(ctx, "fake", { code: "c".repeat(3000), state: third.state }),
    ).rejects.toMatchObject(refused);

    expect(tokenCalls(fake)).toBe(2);
    expect(await connectionsOf(otherOrg.id)).toEqual([]);
  });

  it("refuses a state issued for another provider, and a redirect from another issuer (mix-up)", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const other = { ...fakeProvider(config.connections.fake!), id: "other", label: "Other" };
    const ctx: DashboardContext = {
      ...ctxOf(alice, fake),
      connectionProviders: new Map([
        ["fake", fakeProvider(config.connections.fake!)],
        ["other", other],
      ]),
    };
    const { url, state } = await start(ctx);
    const back = await fake.approve(url.href);
    const code = back.searchParams.get("code")!;
    await expect(completeConnection(ctx, "other", { code, state })).rejects.toMatchObject({
      code: "start_again",
    });
    await expect(
      completeConnection(ctx, "fake", { code, state, iss: "https://evil.example" }),
    ).rejects.toMatchObject({ code: "start_again" });
    expect(tokenCalls(fake)).toBe(0);
    // The issuer mismatch consumed the state: it cannot be tried again with the right one.
    await expect(
      completeConnection(ctx, "fake", { code, state, iss: ISSUER }),
    ).rejects.toMatchObject({ code: "start_again" });
    await expect(startConnection(ctx, "unknown")).rejects.toMatchObject({ code: "not_configured" });
    expect(await connectionsOf(alice.organizationId)).toEqual([]);
  });

  it("a provider without PKCE: the state alone is single use, and the request carries no challenge", async () => {
    const alice = await person("Alice");
    const fake = new FakeOAuthProvider({
      issuer: ISSUER,
      clients: [{ ...CLIENT, redirectUris: [CALLBACK], pkceRequired: false }],
      accounts: accounts(),
    });
    const plain = {
      ...fakeProvider(config.connections.fake!),
      pkce: false,
      clientAuth: "body" as const,
    };
    const ctx: DashboardContext = {
      ...ctxOf(alice, fake),
      connectionProviders: new Map([["fake", plain]]),
    };
    const { url, state } = await start(ctx);
    expect(url.searchParams.has("code_challenge")).toBe(false);
    const [flow] = await h.db.select().from(schema.connectionFlows);
    expect(flow!.codeVerifier).toBeNull();
    const back = await fake.approve(url.href);
    const code = back.searchParams.get("code")!;
    await completeConnection(ctx, "fake", { code, state });
    const exchange = fake.calls.find((c) => c.path === "/oauth/token")!;
    expect(exchange.params).toMatchObject({ client_id: CLIENT.id, client_secret: CLIENT.secret });
    expect(exchange.params).not.toHaveProperty("code_verifier");
    expect(exchange.authorization).toBeNull();
    await expect(completeConnection(ctx, "fake", { code, state })).rejects.toMatchObject({
      code: "start_again",
    });
    expect(tokenCalls(fake)).toBe(1);
    expect(await connectionsOf(alice.organizationId)).toHaveLength(1);
  });

  it("a cancelled authorization uses the state up and connects nothing", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    const { url, state } = await start(ctx);
    const back = await fake.approve(url.href, { deny: true });
    expect(back.searchParams.get("error")).toBe("access_denied");
    await cancelConnection(ctx, "fake", back.searchParams.get("state")!);
    await expect(completeConnection(ctx, "fake", { code: "c", state })).rejects.toMatchObject({
      code: "start_again",
    });
    expect(await connectionsOf(alice.organizationId)).toEqual([]);
    expect(tokenCalls(fake)).toBe(0);
  });

  it("refuses and revokes a grant that holds more than the read scope", async () => {
    const alice = await person("Alice");
    const fake = provider();
    fake.grantScope = "read write";
    const ctx = ctxOf(alice, fake);
    await expect(connect(ctx, fake)).rejects.toMatchObject({ code: "scope_mismatch" });
    expect(await connectionsOf(alice.organizationId)).toEqual([]);
    expect(fake.activeGrants()).toEqual([]);
    // The state is spent and the verifier is gone.
    const [flow] = await h.db.select().from(schema.connectionFlows);
    expect(flow).toMatchObject({ codeVerifier: null, result: null });
  });

  it("maps provider failures to fixed codes and stores nothing", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    // A wrong code (or one the provider already used).
    const { state } = await start(ctx);
    await expect(
      completeConnection(ctx, "fake", { code: "fkc_wrong", state }),
    ).rejects.toMatchObject({ code: "exchange_failed" });
    // The provider is down while exchanging.
    fake.failNext("/oauth/token", 503, 3);
    await expect(connect(ctx, fake)).rejects.toMatchObject({ code: "unavailable" });
    // The provider refuses the token it just issued.
    fake.failNext("/api/me", 401);
    await expect(connect(ctx, fake)).rejects.toMatchObject({ code: "token_refused" });
    expect(await connectionsOf(alice.organizationId)).toEqual([]);
    // What the provider issued and Shoko did not keep was revoked there.
    expect(fake.activeGrants()).toEqual([]);
  });

  it("only owners and admins with a verified address can start, finish, list, add or remove", async () => {
    const alice = await person("Alice");
    const member = await person("Member");
    await h.join(member, alice.organizationId, "member");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    const asMember = ctxOf(member, fake, alice.organizationId);

    await expect(startConnection(asMember, "fake")).rejects.toBeInstanceOf(ForbiddenError);
    const flowId = await connect(ctx, fake);
    const [connection] = await connectionsOf(alice.organizationId);
    // A member's browser with a state Alice started, and every later step.
    const { url } = await start(ctx);
    const back = await fake.approve(url.href);
    await expect(
      completeConnection(asMember, "fake", {
        code: back.searchParams.get("code")!,
        state: back.searchParams.get("state")!,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(cancelConnection(asMember, "fake", "x")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(connectionChoices(asMember, flowId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      createConnectionLibraries(asMember, { flowId, resourceIds: ["sp-eng"] }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listSourceConnections(asMember)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(libraryConnection(asMember, connection!.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      removeConnection(asMember, connection!.id, { libraries: "keep" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await connectionsOf(alice.organizationId))[0]!.status).toBe("active");

    // An admin whose address is not verified (a second line behind sign-in, H2).
    await h.db
      .update(schema.users)
      .set({ emailVerified: false })
      .where(eq(schema.users.id, alice.userId));
    await expect(startConnection(ctx, "fake")).rejects.toThrow(VERIFY_EMAIL_FIRST);
    await expect(
      createConnectionLibraries(ctx, { flowId, resourceIds: ["sp-eng"] }),
    ).rejects.toThrow(VERIFY_EMAIL_FIRST);
  });

  it("limits how often one person and one organization may start", async () => {
    const alice = await person("Alice");
    const ctx = ctxOf(alice, provider());
    for (let i = 0; i < 10; i++) await startConnection(ctx, "fake");
    await expect(startConnection(ctx, "fake")).rejects.toMatchObject({ code: "too_many" });
    // The window passes.
    await startConnection(ctx, "fake", { now: new Date(Date.now() + 11 * 60_000) });
  });
});

describe("connections of an organization", () => {
  it("keeps one row per external account: a second authorization of the same account replaces its tokens", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    await connect(ctx, fake);
    const [before] = await connectionsOf(alice.organizationId);
    await connect(ctx, fake);
    const rows = await connectionsOf(alice.organizationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(before!.id);
    expect(rows[0]!.accessTokenCiphertext!.equals(before!.accessTokenCiphertext!)).toBe(false);
    // A second account of the same provider is a second connection.
    await connect(ctx, fake, { accountId: "acct-beta" });
    const listed = await listSourceConnections(ctx);
    expect(listed.map((c) => c.displayName).sort()).toEqual(["Acme", "Beta"]);
    // What web reads back never includes a token column.
    for (const row of listed) {
      expect(Object.keys(row).join(" ")).not.toMatch(/ciphertext|token/i);
    }
    expect(listed[0]).toMatchObject({
      provider: "fake",
      providerLabel: "Fake provider",
      status: "active",
      connectedByName: "Alice",
      connectedByStillMember: true,
      libraries: 0,
    });
  });

  it("two organizations connect the same external account and neither sees the other's row", async () => {
    const alice = await person("Alice");
    const bob = await person("Bob");
    const fake = provider();
    await connect(ctxOf(alice, fake), fake);
    await connect(ctxOf(bob, fake), fake);
    const [a] = await connectionsOf(alice.organizationId);
    const [b] = await connectionsOf(bob.organizationId);
    expect(a!.externalAccountId).toBe(b!.externalAccountId);
    expect(a!.id).not.toBe(b!.id);
    expect((await listSourceConnections(ctxOf(alice, fake))).map((c) => c.id)).toEqual([a!.id]);
    expect(await libraryConnection(ctxOf(bob, fake), a!.id)).toBeNull();
    // Bob cannot reconnect, or remove, Alice's connection.
    await expect(
      startConnection(ctxOf(bob, fake), "fake", { connectionId: a!.id }),
    ).rejects.toMatchObject({ code: "start_again" });
    await expect(removeConnection(ctxOf(bob, fake), a!.id, { libraries: "keep" })).rejects.toThrow(
      /not found/,
    );
    expect((await connectionsOf(alice.organizationId))[0]!.status).toBe("active");
  });

  it("stays with the organization when the person who connected it leaves", async () => {
    const alice = await person("Alice");
    const carol = await person("Carol");
    await h.join(carol, alice.organizationId, "admin");
    const fake = provider();
    await connect(ctxOf(carol, fake, alice.organizationId), fake);
    await h.db
      .delete(schema.members)
      .where(
        and(
          eq(schema.members.userId, carol.userId),
          eq(schema.members.organizationId, alice.organizationId),
        ),
      );
    const [listed] = await listSourceConnections(ctxOf(alice, fake));
    expect(listed).toMatchObject({
      status: "active",
      connectedByName: "Carol",
      connectedByStillMember: false,
    });
  });
});

describe("adding libraries from a connection", () => {
  it("adds one library per ticked resource, read through the connection, granted to Everyone", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    const flowId = await connect(ctx, fake);
    const [connection] = await connectionsOf(alice.organizationId);
    const created = await createConnectionLibraries(ctx, {
      flowId,
      resourceIds: ["sp-eng", "sp-ops", "sp-eng"],
    });
    expect(created.map((c) => c.name).sort()).toEqual(["Acme/Engineering", "Acme/Operations"]);
    const libraries = await h.db.select().from(schema.libraries);
    expect(libraries).toHaveLength(2);
    for (const library of libraries) {
      expect(library).toMatchObject({
        organizationId: alice.organizationId,
        sourceType: "fake",
        connectionId: connection!.id,
        credentialCiphertext: null,
        status: "pending",
      });
    }
    expect(libraries.map((l) => l.sourceConfig.spaceId).sort()).toEqual(["sp-eng", "sp-ops"]);
    expect(h.jobs.enqueueSync).toHaveBeenCalledTimes(2);
    expect(
      await readableLibraryIds(h.db, {
        type: "user",
        id: alice.userId,
        organizationId: alice.organizationId,
      }),
    ).toHaveLength(2);
    expect((await listSourceConnections(ctx))[0]!.libraries).toBe(2);
    // The checklist marks them as added, and adding one again is refused whole.
    expect((await connectionChoices(ctx, flowId))!.resources).toEqual([
      expect.objectContaining({ id: "sp-eng", added: true }),
      expect.objectContaining({ id: "sp-ops", added: true }),
    ]);
    await expect(
      createConnectionLibraries(ctx, { flowId, resourceIds: ["sp-ops"] }),
    ).rejects.toMatchObject({ fieldErrors: { resources: expect.stringMatching(/Already added/) } });
  });

  it("refuses what the authorization did not show, an empty selection, and another person's flow", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    const flowId = await connect(ctx, fake);
    await expect(
      createConnectionLibraries(ctx, { flowId, resourceIds: ["sp-b"] }),
    ).rejects.toMatchObject({ fieldErrors: { resources: expect.any(String) } });
    await expect(createConnectionLibraries(ctx, { flowId, resourceIds: [] })).rejects.toMatchObject(
      {
        fieldErrors: { resources: "Tick at least one." },
      },
    );
    const mallory = await person("Mallory");
    await h.join(mallory, alice.organizationId, "admin");
    const asMallory = ctxOf(mallory, fake, alice.organizationId);
    expect(await connectionChoices(asMallory, flowId)).toBeNull();
    await expect(
      createConnectionLibraries(asMallory, { flowId, resourceIds: ["sp-eng"] }),
    ).rejects.toMatchObject({ code: "start_again" });
    // After 30 minutes the list is gone.
    expect(await connectionChoices(ctx, flowId, new Date(Date.now() + 31 * 60_000))).toBeNull();
    expect(await connectionChoices(ctx, "not-a-flow-id")).toBeNull();
    expect(await h.db.select().from(schema.libraries)).toEqual([]);
  });

  it("does not bypass the free plan: a selection that does not fit adds nothing", async () => {
    const alice = await person("Alice");
    const fake = new FakeOAuthProvider({
      issuer: ISSUER,
      clients: [{ ...CLIENT, redirectUris: [CALLBACK] }],
      accounts: [
        {
          id: "acct-big",
          name: "Big",
          login: "a@big",
          spaces: ["a", "b", "c", "d"].map((id) => ({ id, name: id.toUpperCase(), documents: [] })),
        },
      ],
    });
    const ctx = ctxOf(alice, fake);
    const flowId = await connect(ctx, fake);
    await expect(
      createConnectionLibraries(ctx, { flowId, resourceIds: ["a", "b", "c", "d"] }),
    ).rejects.toThrow(/free plan/i);
    expect(await h.db.select().from(schema.libraries)).toEqual([]);
    expect(h.jobs.enqueueSync).not.toHaveBeenCalled();
  });
});

describe("reconnecting", () => {
  /** A connection the worker marked as needing a reconnect, with one failed library. */
  async function lapsed(ctx: DashboardContext, fake: FakeOAuthProvider) {
    const flowId = await connect(ctx, fake);
    const [library] = await createConnectionLibraries(ctx, { flowId, resourceIds: ["sp-eng"] });
    const [connection] = await connectionsOf(ctx.actor.organizationId);
    const message = reconnectMessage("Fake provider");
    await h.db
      .update(schema.connections)
      .set({ status: "needs_reauth", lastError: message })
      .where(eq(schema.connections.id, connection!.id));
    await h.db
      .update(schema.libraries)
      .set({ status: "error", lastError: message, lastSyncedAt: new Date(), nextSyncAt: null })
      .where(eq(schema.libraries.id, library!.id));
    h.jobs.enqueueSync.mockClear();
    return { connection: connection!, libraryId: library!.id };
  }

  it("repairs the same connection and lets its libraries sync again", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    const { connection, libraryId } = await lapsed(ctx, fake);
    expect((await libraryConnection(ctx, connection.id))!.status).toBe("needs_reauth");

    const { url } = await start(ctx, connection.id);
    const [flow] = await h.db
      .select()
      .from(schema.connectionFlows)
      .where(eq(schema.connectionFlows.stateHash, sha256Hex(url.searchParams.get("state")!)));
    expect(flow!.connectionId).toBe(connection.id);
    const back = await fake.approve(url.href);
    await completeConnection(ctx, "fake", {
      code: back.searchParams.get("code")!,
      state: back.searchParams.get("state")!,
    });

    const rows = await connectionsOf(alice.organizationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: connection.id, status: "active", lastError: null });
    expect(rows[0]!.accessTokenCiphertext!.equals(connection.accessTokenCiphertext!)).toBe(false);
    const [library] = await h.db
      .select()
      .from(schema.libraries)
      .where(eq(schema.libraries.id, libraryId));
    expect(library).toMatchObject({ status: "ready", lastError: null });
    expect(library!.nextSyncAt!.getTime()).toBeLessThanOrEqual(Date.now());
    expect(h.jobs.enqueueSync).toHaveBeenCalledWith(
      expect.objectContaining({ libraryId, trigger: "scheduled" }),
    );
    const actions = (await h.db.select().from(schema.auditLog)).map((a) => a.action);
    expect(actions).toContain("connection.reconnect");
  });

  it("refuses a different external account, changes nothing and revokes the stray grant", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    const { connection, libraryId } = await lapsed(ctx, fake);
    const grants = fake.activeGrants().length;
    await expect(
      connect(ctx, fake, { connectionId: connection.id, accountId: "acct-beta" }),
    ).rejects.toMatchObject({ code: "different_account" });
    const rows = await connectionsOf(alice.organizationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "needs_reauth", externalAccountId: "acct-acme" });
    expect(rows[0]!.accessTokenCiphertext!.equals(connection.accessTokenCiphertext!)).toBe(true);
    const [library] = await h.db
      .select()
      .from(schema.libraries)
      .where(eq(schema.libraries.id, libraryId));
    expect(library!.status).toBe("error");
    expect(fake.activeGrants()).toHaveLength(grants);
    expect(fake.activeGrants().some((g) => g.accountId === "acct-beta")).toBe(false);
  });

  it("an ordinary new authorization of the same account repairs it too", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    const { connection, libraryId } = await lapsed(ctx, fake);
    await connect(ctx, fake);
    const [row] = await connectionsOf(alice.organizationId);
    expect(row).toMatchObject({ id: connection.id, status: "active" });
    const [library] = await h.db
      .select()
      .from(schema.libraries)
      .where(eq(schema.libraries.id, libraryId));
    expect(library).toMatchObject({ status: "ready", lastError: null });
  });
});

describe("removing a connection", () => {
  async function connected(libraries: "keep" | "delete") {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    const flowId = await connect(ctx, fake);
    const created = await createConnectionLibraries(ctx, {
      flowId,
      resourceIds: ["sp-eng", "sp-ops"],
    });
    const [connection] = await connectionsOf(alice.organizationId);
    await removeConnection(ctx, connection!.id, { libraries });
    return { alice, ctx, fake, connection: connection!, created };
  }

  it("keeping the libraries: they stop syncing with a message, and the worker is asked to revoke", async () => {
    const { alice, ctx, connection } = await connected("keep");
    const [row] = await connectionsOf(alice.organizationId);
    expect(row).toMatchObject({ status: "removed" });
    expect(row!.removedAt).toBeInstanceOf(Date);
    const libraries = await h.db.select().from(schema.libraries);
    expect(libraries).toHaveLength(2);
    for (const library of libraries) {
      expect(library).toMatchObject({
        status: "error",
        lastError: connectionRemovedMessage("Fake provider"),
        deletionRequestedAt: null,
      });
    }
    expect(h.jobs.enqueueConnectionRevocation).toHaveBeenCalledWith({
      organizationId: alice.organizationId,
      connectionId: connection.id,
    });
    expect(h.jobs.enqueueLibraryDeletion).not.toHaveBeenCalled();
    const audit = (await h.db.select().from(schema.auditLog)).find(
      (a) => a.action === "connection.remove",
    );
    expect(audit).toMatchObject({
      targetId: connection.id,
      metadata: { provider: "fake", account: "Acme", libraries: "keep", libraryCount: 2 },
    });
    // It is no longer listed, and removing it twice is "not found".
    expect(await listSourceConnections(ctx)).toEqual([]);
    await expect(removeConnection(ctx, connection.id, { libraries: "keep" })).rejects.toThrow(
      /not found/,
    );
  });

  it("deleting the libraries: each is marked for deletion and handed to the worker", async () => {
    const { created } = await connected("delete");
    const libraries = await h.db.select().from(schema.libraries);
    expect(libraries.every((l) => l.deletionRequestedAt !== null)).toBe(true);
    expect(h.jobs.enqueueLibraryDeletion).toHaveBeenCalledTimes(created.length);
    expect(h.jobs.enqueueConnectionRevocation).toHaveBeenCalledTimes(1);
  });

  it("a revocation job that cannot be queued does not undo the removal (the tick retries)", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    await connect(ctx, fake);
    const [connection] = await connectionsOf(alice.organizationId);
    h.jobs.enqueueConnectionRevocation.mockRejectedValueOnce(new Error("queue down"));
    await removeConnection(ctx, connection!.id, { libraries: "keep" });
    expect((await connectionsOf(alice.organizationId))[0]!.status).toBe("removed");
    await expect(
      removeConnection(ctx, connection!.id, { libraries: "sideways" as "keep" }),
    ).rejects.toThrow();
  });

  it("connecting the same account again revives the removed connection and its kept libraries", async () => {
    const { alice, ctx, fake, connection } = await connected("keep");
    await connect(ctx, fake);
    const rows = await connectionsOf(alice.organizationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: connection.id, status: "active", removedAt: null });
    const libraries = await h.db.select().from(schema.libraries);
    expect(libraries.map((l) => l.lastError)).toEqual([null, null]);
  });
});

describe("what the routes rely on", () => {
  it("redirect targets are fixed paths with a message code, and only known codes become text", () => {
    expect(connectionErrorTarget("denied")).toBe("/app/libraries/new?connection_error=denied");
    expect(connectionPickerTarget("f-1")).toBe("/app/libraries/new/connection?flow=f-1");
    expect(connectionErrorMessage("denied")).toBe(CONNECTION_MESSAGES.denied);
    // Nothing from the URL is ever shown: an unknown code, a prototype key, HTML.
    for (const code of [undefined, "", "nope", "constructor", "__proto__", "<b>x</b>"]) {
      expect(connectionErrorMessage(code)).toBeNull();
    }
  });

  it("the redirect URI is the canonical host and a fixed path per provider", async () => {
    const alice = await person("Alice");
    expect(connectionCallbackUrl(ctxOf(alice, provider()), "fake")).toBe(CALLBACK);
  });

  it("a start that another site triggered is refused; one from Shoko, typed, or from an old browser is not", () => {
    const from = (site?: string) =>
      startedFromShoko(new Headers(site ? { "sec-fetch-site": site } : {}));
    expect(from("same-origin")).toBe(true);
    expect(from("none")).toBe(true);
    expect(from()).toBe(true);
    expect(from("cross-site")).toBe(false);
    // A sibling host (another *.stillshoko.com or *.run.app service) is not Shoko's web app.
    expect(from("same-site")).toBe(false);
  });

  it("a refresh token's deadline comes from the provider's answer, else its descriptor, else is unknown", () => {
    const now = new Date("2026-11-22T00:00:00Z");
    const day = 86_400_000;
    expect(
      refreshExpiry(
        { refreshTokenTtlMs: 30 * day },
        { refreshToken: null, refreshExpiresInMs: null },
        now,
      ),
    ).toBeNull();
    expect(
      refreshExpiry(
        { refreshTokenTtlMs: 30 * day },
        { refreshToken: "r", refreshExpiresInMs: null },
        now,
      ),
    ).toEqual(new Date(now.getTime() + 30 * day));
    expect(
      refreshExpiry(
        { refreshTokenTtlMs: 30 * day },
        { refreshToken: "r", refreshExpiresInMs: 90 * day },
        now,
      ),
    ).toEqual(new Date(now.getTime() + 90 * day));
    expect(
      refreshExpiry(
        { refreshTokenTtlMs: null },
        { refreshToken: "r", refreshExpiresInMs: null },
        now,
      ),
    ).toBeNull();
  });

  it("without an encryption key nothing can be connected", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = { ...ctxOf(alice, fake), config: { ...config, tokenEncryption: null } };
    await expect(startConnection(ctx, "fake")).rejects.toMatchObject({ code: "not_configured" });
    await expect(completeConnection(ctx, "fake", { code: "c", state: "s" })).rejects.toMatchObject({
      code: "not_configured",
    });
    expect(fake.calls).toEqual([]);
  });
});

describe("deleting the organization", () => {
  it("removes its connections at once and asks the worker to revoke them", async () => {
    const alice = await person("Alice");
    const fake = provider();
    const ctx = ctxOf(alice, fake);
    await connect(ctx, fake);
    await connect(ctx, fake, { accountId: "acct-beta" });
    await start(ctx);
    const before = await connectionsOf(alice.organizationId);
    const [org] = await h.db
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, alice.organizationId));
    await deleteOrganization(ctx, org!.name);
    // The tokens are still held, so the organization row waits for the worker.
    const after = await connectionsOf(alice.organizationId);
    expect(after.map((c) => c.status)).toEqual(["removed", "removed"]);
    expect(after.every((c) => c.removedAt !== null)).toBe(true);
    expect(await h.db.select().from(schema.connectionFlows)).toEqual([]);
    expect(
      h.jobs.enqueueConnectionRevocation.mock.calls
        .map((c) => (c as unknown as [{ connectionId: string }])[0].connectionId)
        .sort(),
    ).toEqual(before.map((c) => c.id).sort());
    expect(
      await h.db
        .select()
        .from(schema.organizations)
        .where(eq(schema.organizations.id, alice.organizationId)),
    ).toHaveLength(1);
  });
});
