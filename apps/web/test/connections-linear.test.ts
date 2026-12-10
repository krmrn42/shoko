/**
 * Issue #35: Linear through the generic connection flow, against a real database and
 * Better Auth, with a fake Linear that answers at Linear's own URLs (`fakeLinear`). The
 * journeys: connect a workspace from the tile, consent, tick teams, libraries are added;
 * two workspaces side by side in one organization; a second person of a workspace connects
 * their own authorization and cannot replace the first's; one workspace connected by two
 * Shoko organizations; a grant that is not exactly `read` refused and withdrawn; Linear's
 * signed "OAuthApp revoked" notice makes every connection to that workspace ask Linear
 * again, an unsigned one changes nothing; the pasted-key form only while Linear has no
 * client here.
 */
import { createHmac } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { readableLibraryIds } from "@shoko/access";
import { parseConfig } from "@shoko/config";
import { connectionProviders, openToken } from "@shoko/connectors";
import { fakeLinear, type FakeLinearWorkspace } from "@shoko/connectors/testing";
import { schema } from "@shoko/db";
import {
  completeConnection,
  connectionCallbackUrl,
  connectionErrorMessage,
  connectionChoices,
  createConnectionLibraries,
  finishConnection,
  startConnection,
} from "../lib/connections/flow";
import { listSourceConnections } from "../lib/connections/manage";
import { handleConnectionWebhook } from "../lib/connections/webhook";
import type { DashboardContext } from "../lib/dashboard/context";
import { createLibrary, replaceCredential, takesPastedKey } from "../lib/dashboard/libraries";
import { describeSourceConfig } from "../lib/dashboard/sources";
import { setupDashboardTest } from "./helpers";

const h = await setupDashboardTest();
afterAll(() => h.t.close());

const CLIENT = { id: "lin-client-0001", secret: "lin-client-secret-0001" };
const WEBHOOK_SECRET = "lin_wh_signing_secret_0001";
const CALLBACK = "http://web.test/api/connections/linear/callback";

const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
  WORKER_SHARED_SECRET: "test-worker-secret-0001",
  WEB_PUBLIC_URL: "http://web.test",
  MCP_PUBLIC_URL: "http://localhost:3998",
  TOKEN_ENCRYPTION_KEY: h.config.tokenEncryption!.key.toString("base64"),
  LINEAR_OAUTH_CLIENT_ID: CLIENT.id,
  LINEAR_OAUTH_CLIENT_SECRET: CLIENT.secret,
  LINEAR_WEBHOOK_SIGNING_SECRET: WEBHOOK_SECRET,
});
const linear = connectionProviders(config).get("linear")!;

const workspaces = (): FakeLinearWorkspace[] => [
  {
    id: "org-acme",
    name: "Acme",
    urlKey: "acme",
    user: { id: "user-alice", name: "Alice Example" },
    members: [{ id: "user-carol", name: "Carol Example" }],
    teams: [
      { id: "team-eng", key: "ENG", name: "Engineering", issues: [] },
      { id: "team-ops", key: "OPS", name: "Operations", issues: [] },
      // Two teams of one name: told apart by their keys.
      { id: "team-web-a", key: "WEB", name: "Web", issues: [] },
      { id: "team-web-b", key: "WEB2", name: "Web", issues: [] },
    ],
  },
  {
    id: "org-beta",
    name: "Beta Labs",
    urlKey: "beta",
    user: { id: "user-alice-beta", name: "Alice Example" },
    teams: [{ id: "team-beta", key: "BET", name: "Engineering", issues: [] }],
  },
];

function linearFake() {
  return fakeLinear({
    clients: [{ ...CLIENT, redirectUris: [CALLBACK] }],
    workspaces: workspaces(),
    teamPageSize: 2,
  });
}
type Fake = ReturnType<typeof linearFake>;

async function person(name: string) {
  const p = await h.signUp(name);
  const session = await h.auth.api.getSession({ headers: p.headers });
  return { ...p, sessionId: session!.session.id };
}
type Person = Awaited<ReturnType<typeof person>>;

const ctxOf = (p: Person, fake: Fake): DashboardContext => ({
  ...h.ctxFor(p, p.organizationId),
  config,
  actor: { userId: p.userId, organizationId: p.organizationId, sessionId: p.sessionId },
  providerHttp: { fetch: fake.fetch, sleep: async () => undefined },
});

/** The tile, Linear's consent page (choosing the workspace), and the way back. */
async function connect(
  ctx: DashboardContext,
  fake: Fake,
  options: { workspace?: string; connectionId?: string } = {},
) {
  const url = new URL(await startConnection(ctx, "linear", { connectionId: options.connectionId }));
  const back = await fake.approve(url.href, { accountId: options.workspace });
  return { url, back };
}
async function connected(ctx: DashboardContext, fake: Fake, workspace?: string) {
  const { back } = await connect(ctx, fake, { workspace });
  return completeConnection(ctx, "linear", {
    code: back.searchParams.get("code")!,
    state: back.searchParams.get("state")!,
  });
}

const connectionsOf = (organizationId: string) =>
  h.db
    .select()
    .from(schema.connections)
    .where(eq(schema.connections.organizationId, organizationId));
const librariesOf = (organizationId: string) =>
  h.db.select().from(schema.libraries).where(eq(schema.libraries.organizationId, organizationId));

beforeEach(() => {
  for (const job of Object.values(h.jobs)) job.mockClear();
  return h.t.truncateAll();
});

describe("connecting Linear", () => {
  it("goes to Linear's consent with PKCE and read only, comes back to the team checklist, and adds one library per team", async () => {
    const alice = await person("Alice");
    const fake = linearFake();
    const ctx = ctxOf(alice, fake);
    const { url, back } = await connect(ctx, fake);
    expect(url.origin + url.pathname).toBe("https://linear.app/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT.id,
      redirect_uri: connectionCallbackUrl(ctx, "linear"),
      scope: "read",
      prompt: "consent",
      code_challenge_method: "S256",
    });
    const flowId = await completeConnection(ctx, "linear", {
      code: back.searchParams.get("code")!,
      state: back.searchParams.get("state")!,
    });

    // The code was exchanged with the verifier and the client in the body, at Linear.
    const exchange = fake.calls.find((c) => c.path === "/oauth/token")!;
    expect(exchange.params).toMatchObject({
      grant_type: "authorization_code",
      client_id: CLIENT.id,
      code_verifier: expect.any(String),
    });
    expect(exchange.authorization).toBeNull();

    // The connection is Alice's authorization in the workspace; the tokens are only
    // ciphertext bound to the row.
    const [connection] = await connectionsOf(alice.organizationId);
    expect(connection).toMatchObject({
      provider: "linear",
      externalAccountId: "org-acme/user-alice",
      displayName: "Acme",
      connectedByExternalLogin: "Alice Example",
      status: "active",
      scopes: "read",
      clientId: CLIENT.id,
      providerMetadata: { workspaceId: "org-acme", userId: "user-alice", urlKey: "acme" },
    });
    const access = openToken(
      connection!.accessTokenCiphertext!,
      connection!.id,
      "access",
      connection!.tokenKeyId!,
      [config.tokenEncryption!],
    );
    expect(fake.accepts(access)).toBe(true);
    // 24 hours, as Linear issues them; the refresh token lives 30 days from issue.
    expect(connection!.accessExpiresAt!.getTime() - Date.now()).toBeGreaterThan(23 * 3600_000);
    expect(connection!.refreshExpiresAt!.getTime() - Date.now()).toBeGreaterThan(29 * 86400_000);

    // The checklist: every team (two pages of teams), in Linear's words, named
    // <workspace>/<team>, two teams of one name told apart by their keys.
    const choices = (await connectionChoices(ctx, flowId))!;
    expect(choices.provider).toEqual({
      id: "linear",
      label: "Linear",
      noun: { one: "team", many: "teams" },
    });
    expect(choices.resources.map((r) => [r.id, r.library])).toEqual([
      ["team-eng", "Acme/Engineering"],
      ["team-ops", "Acme/Operations"],
      ["team-web-a", "Acme/Web [WEB]"],
      ["team-web-b", "Acme/Web [WEB2]"],
    ]);

    const created = await createConnectionLibraries(ctx, {
      flowId,
      resourceIds: ["team-eng", "team-web-b"],
    });
    expect(created.map((c) => c.name).sort()).toEqual(["Acme/Engineering", "Acme/Web [WEB2]"]);
    const libraries = await librariesOf(alice.organizationId);
    expect(libraries.map((l) => [l.sourceType, l.connectionProvider, l.sourceConfig])).toEqual(
      expect.arrayContaining([
        [
          "linear",
          "linear",
          { teamId: "team-eng", team: "Engineering", teamKey: "ENG", resourceId: "team-eng" },
        ],
        [
          "linear",
          "linear",
          { teamId: "team-web-b", team: "Web", teamKey: "WEB2", resourceId: "team-web-b" },
        ],
      ]),
    );
    for (const library of libraries) {
      expect(library).toMatchObject({ credentialCiphertext: null, connectionId: connection!.id });
    }
    expect(h.jobs.enqueueSync).toHaveBeenCalledTimes(2);
    expect(
      await readableLibraryIds(h.db, {
        type: "user",
        id: alice.userId,
        organizationId: alice.organizationId,
      }),
    ).toHaveLength(2);
    // The library page names the team, never a key.
    expect(describeSourceConfig("linear", libraries[0]!.sourceConfig)).toEqual([
      { label: "Team", value: expect.stringMatching(/^(Engineering \(ENG\)|Web \(WEB2\))$/) },
    ]);
  });

  it("keeps two workspaces side by side in one organization", async () => {
    const alice = await person("Alice");
    const fake = linearFake();
    const ctx = ctxOf(alice, fake);
    const acme = await connected(ctx, fake, "org-acme");
    const beta = await connected(ctx, fake, "org-beta");
    await createConnectionLibraries(ctx, { flowId: acme, resourceIds: ["team-eng"] });
    await createConnectionLibraries(ctx, { flowId: beta, resourceIds: ["team-beta"] });

    const rows = await connectionsOf(alice.organizationId);
    expect(rows.map((r) => [r.externalAccountId, r.displayName]).sort()).toEqual([
      ["org-acme/user-alice", "Acme"],
      ["org-beta/user-alice-beta", "Beta Labs"],
    ]);
    // Two teams called Engineering in two workspaces: the workspace tells them apart.
    expect((await librariesOf(alice.organizationId)).map((l) => l.name).sort()).toEqual([
      "Acme/Engineering",
      "Beta Labs/Engineering",
    ]);
    const listed = await listSourceConnections(ctx);
    expect(listed.map((c) => [c.title, c.displayName, c.libraries]).sort()).toEqual([
      ["Linear: Acme", "Acme", 1],
      ["Linear: Beta Labs", "Beta Labs", 1],
    ]);
    // Authorizing Acme again replaces that row's tokens; it adds no third connection.
    await connected(ctx, fake, "org-acme");
    expect(await connectionsOf(alice.organizationId)).toHaveLength(2);
  });

  it("a second person of a workspace connects their own authorization, and cannot replace the first's (review of #540, R1)", async () => {
    const alice = await person("Alice");
    const fake = linearFake();
    const ctx = ctxOf(alice, fake);
    const flowId = await connected(ctx, fake);
    await createConnectionLibraries(ctx, { flowId, resourceIds: ["team-eng"] });
    const [mine] = await connectionsOf(alice.organizationId);
    const grants = fake.activeGrants().length;

    // Carol, another member of Acme in Linear, presses Reconnect (or Add libraries) on
    // Alice's connection: her grant could read other teams, so nothing changes, and her
    // grant is withdrawn at Linear.
    const { back } = await connect(ctx, fake, {
      workspace: "org-acme#user-carol",
      connectionId: mine!.id,
    });
    await expect(
      finishConnection(ctx, "linear", {
        code: back.searchParams.get("code")!,
        state: back.searchParams.get("state")!,
      }),
    ).rejects.toMatchObject({ code: "different_account" });
    // What she reads says who can, and what she can do instead (journey of #540, F1).
    expect(connectionErrorMessage("different_account")).toMatch(
      /Only the account it was connected with .* connect it from its tile as a new connection/,
    );
    expect(await connectionsOf(alice.organizationId)).toEqual([mine]);
    expect(fake.activeGrants()).toHaveLength(grants);

    // From the tile, her authorization is a connection of its own, beside Alice's.
    await connected(ctx, fake, "org-acme#user-carol");
    const rows = await connectionsOf(alice.organizationId);
    expect(rows.map((r) => [r.externalAccountId, r.connectedByExternalLogin]).sort()).toEqual([
      ["org-acme/user-alice", "Alice Example"],
      ["org-acme/user-carol", "Carol Example"],
    ]);
    expect(rows.find((r) => r.id === mine!.id)).toEqual(mine);
    // Two rows of one workspace: each title names the person (journey of #540, F2).
    expect((await listSourceConnections(ctx)).map((c) => c.title).sort()).toEqual([
      "Linear: Acme (Alice Example)",
      "Linear: Acme (Carol Example)",
    ]);
  });

  // What the fake does: each authorization is its own grant. Whether Linear itself keeps a
  // second grant of one person to one application, or replaces the first, is not verified
  // (issue #47, item 1, needs the real application).
  it("lets two Shoko organizations connect the same workspace (two grants at the fake)", async () => {
    const alice = await person("Alice");
    const bob = await person("Bob");
    const fake = linearFake();
    await connected(ctxOf(alice, fake), fake);
    await connected(ctxOf(bob, fake), fake);
    const [a] = await connectionsOf(alice.organizationId);
    const [b] = await connectionsOf(bob.organizationId);
    expect(a!.externalAccountId).toBe(b!.externalAccountId);
    expect(a!.id).not.toBe(b!.id);
    expect(fake.activeGrants()).toHaveLength(2);
    expect((await listSourceConnections(ctxOf(alice, fake))).map((c) => c.id)).toEqual([a!.id]);
  });

  it("refuses and withdraws a grant that is not exactly read, whatever shape Linear sends", async () => {
    const alice = await person("Alice");
    const fake = linearFake();
    const ctx = ctxOf(alice, fake);
    fake.grantScope = "read write";
    await expect(connected(ctx, fake)).rejects.toMatchObject({ code: "scope_mismatch" });
    fake.scopeAsList = true;
    await expect(connected(ctx, fake)).rejects.toMatchObject({ code: "scope_mismatch" });
    expect(await connectionsOf(alice.organizationId)).toEqual([]);
    // Shoko kept nothing, so it revoked both at Linear, with the token in the form.
    expect(fake.activeGrants()).toEqual([]);
    const revokes = fake.calls.filter((c) => c.path === "/oauth/revoke");
    expect(revokes.map((c) => c.params.token_type_hint)).toEqual([
      "refresh_token",
      "access_token",
      "refresh_token",
      "access_token",
    ]);
    expect(revokes.every((c) => c.authorization === null)).toBe(true);
    // A list holding exactly `read` (Linear's older applications) is accepted.
    fake.grantScope = null;
    await connected(ctx, fake);
    expect(await connectionsOf(alice.organizationId)).toHaveLength(1);
  });

  it("a token Linear refuses right after issuing it connects nothing", async () => {
    const alice = await person("Alice");
    const fake = linearFake();
    const ctx = ctxOf(alice, fake);
    fake.failNext("/graphql", 401);
    await expect(connected(ctx, fake)).rejects.toMatchObject({ code: "token_refused" });
    fake.failNext("/graphql", 503, 2);
    await expect(connected(ctx, fake)).rejects.toMatchObject({ code: "unavailable" });
    expect(await connectionsOf(alice.organizationId)).toEqual([]);
    expect(fake.activeGrants()).toEqual([]);
  });

  it("takes no pasted key once Linear has a client here, and a connection's library has no token", async () => {
    const alice = await person("Alice");
    const fake = linearFake();
    const ctx = ctxOf(alice, fake);
    expect(takesPastedKey(ctx, "linear")).toBe(false);
    await expect(
      createLibrary(ctx, {
        sourceType: "linear",
        values: { teamKeys: "ENG" },
        credential: "lin_api_0123456789abcdefghij",
        name: "Linear",
      }),
    ).rejects.toMatchObject({
      fieldErrors: { sourceType: expect.stringMatching(/connecting it from Add library, Linear/) },
    });
    expect(await librariesOf(alice.organizationId)).toEqual([]);
    // A library read through the connection has no token to replace.
    const flowId = await connected(ctx, fake);
    const [library] = await createConnectionLibraries(ctx, { flowId, resourceIds: ["team-eng"] });
    await expect(
      replaceCredential(ctx, library!.id, "lin_api_0123456789abcdefghij"),
    ).rejects.toThrow(/reads through a connection/);
    const [stored] = await librariesOf(alice.organizationId);
    expect(describeSourceConfig("linear", stored!.sourceConfig)).toEqual([
      { label: "Team", value: "Engineering (ENG)" },
    ]);

    // A library added with a key before takes no new one either (review of #540, round 2);
    // it keeps its key and syncs with it until it is moved.
    const [keyed] = await h.db
      .insert(schema.libraries)
      .values({
        organizationId: alice.organizationId,
        name: "Linear",
        sourceType: "linear",
        sourceConfig: { teamKeys: ["ENG"] },
        embeddingProvider: "fake",
        embeddingModel: "fake",
        credentialCiphertext: Buffer.from([1, 2, 3]),
        credentialKeyId: config.tokenEncryption!.keyId,
      })
      .returning();
    await expect(replaceCredential(ctx, keyed!.id, "lin_api_0123456789abcdefghij")).rejects.toThrow(
      /takes no new key/,
    );
    expect(
      (await h.db.select().from(schema.libraries).where(eq(schema.libraries.id, keyed!.id)))[0],
    ).toMatchObject({ credentialCiphertext: Buffer.from([1, 2, 3]) });
    expect(fake.calls.filter((c) => c.authorization?.startsWith("lin_api"))).toEqual([]);
  });

  it("without a Linear client (production until it is switched on), the pasted-key form as before", async () => {
    const alice = await person("Alice");
    const ctx = { ...ctxOf(alice, linearFake()), config: h.config };
    expect(takesPastedKey(ctx, "linear")).toBe(true);
    expect(takesPastedKey(ctx, "notion")).toBe(true);
    expect(takesPastedKey(ctx, "github")).toBe(false);
    // The library page shows that form's fields.
    expect(describeSourceConfig("linear", { teamKeys: ["ENG", "OPS"] })).toEqual([
      { label: "Teams", value: "ENG, OPS" },
    ]);
  });
});

describe("Linear's OAuthApp revoked webhook", () => {
  const NOW = Date.UTC(2026, 11, 10, 12);
  const notice = (fields: Record<string, unknown> = {}) =>
    JSON.stringify({
      type: "OAuthApp",
      action: "revoked",
      oauthClientId: CLIENT.id,
      organizationId: "org-acme",
      webhookTimestamp: NOW,
      ...fields,
    });
  const signed = (body: string, secret = WEBHOOK_SECRET) =>
    new Headers({ "linear-signature": createHmac("sha256", secret).update(body).digest("hex") });
  const deliver = (body: string, headers: Headers, now = NOW) =>
    handleConnectionWebhook(h.db, linear, { body, headers }, undefined, now);

  /** Alice's organization reads Acme and Beta; Bob's reads Acme. */
  async function world() {
    const alice = await person("Alice");
    const bob = await person("Bob");
    const fake = linearFake();
    const ctx = ctxOf(alice, fake);
    const acme = await connected(ctx, fake, "org-acme");
    const beta = await connected(ctx, fake, "org-beta");
    await createConnectionLibraries(ctx, { flowId: acme, resourceIds: ["team-eng"] });
    await createConnectionLibraries(ctx, { flowId: beta, resourceIds: ["team-beta"] });
    const bobsFlow = await connected(ctxOf(bob, fake), fake, "org-acme");
    await createConnectionLibraries(ctxOf(bob, fake), {
      flowId: bobsFlow,
      resourceIds: ["team-ops"],
    });
    const state = async () => {
      const connections = await h.db.select().from(schema.connections);
      const libraries = await h.db.select().from(schema.libraries);
      return {
        connections: Object.fromEntries(
          connections.map((c) => [
            `${c.organizationId === alice.organizationId ? "alice" : "bob"}:${c.externalAccountId}`,
            c.status,
          ]),
        ),
        libraries: Object.fromEntries(libraries.map((l) => [l.name, [l.status, l.lastError]])),
      };
    };
    return { alice, bob, fake, ctx, state };
  }

  it("a signed notice has every connection to that workspace, in every organization, ask Linear again; it stops nothing itself (R3)", async () => {
    const w = await world();
    const before = await w.state();
    const body = notice();
    expect(await deliver(body, signed(body))).toEqual({
      status: 200,
      result: "checking",
      connections: 2,
    });
    // Nothing is stopped on the notice's word: the worker renews each grant now and
    // Linear's answer decides (apps/worker/test/linear-connection.test.ts).
    expect(await w.state()).toEqual(before);
    const due = (await h.db.select().from(schema.connections)).map((c) => [
      c.externalAccountId,
      c.accessExpiresAt!.getTime() <= NOW && c.refreshExpiresAt!.getTime() <= NOW,
    ]);
    expect(due.sort()).toEqual([
      ["org-acme/user-alice", true],
      ["org-acme/user-alice", true],
      ["org-beta/user-alice-beta", false],
    ]);
    // A redelivery finds nothing left to make due.
    expect(await deliver(body, signed(body))).toMatchObject({ result: "checking", connections: 0 });
  });

  it("a workspace id is matched whole, never as a pattern", async () => {
    await world();
    for (const organizationId of ["org-%", "org_acme", "org-ac", "user-alice"]) {
      const body = notice({ organizationId });
      expect(await deliver(body, signed(body)), organizationId).toMatchObject({ connections: 0 });
    }
  });

  it("an unsigned, wrongly signed or altered notice is refused; a signed late one is acknowledged and ignored (R4)", async () => {
    const w = await world();
    const before = await w.state();
    const body = notice();
    expect(await deliver(body, new Headers())).toEqual({ status: 401, result: "refused" });
    expect(await deliver(body, signed(body, "someone-elses-secret-01"))).toMatchObject({
      status: 401,
    });
    expect(await deliver(notice({ organizationId: "org-beta" }), signed(body))).toMatchObject({
      status: 401,
    });
    // Linear retries a delivery it saw fail (a cold start): a late one gets its 200.
    expect(await deliver(body, signed(body), NOW + 5 * 60_000)).toEqual({
      status: 200,
      result: "ignored",
    });
    expect(await w.state()).toEqual(before);
  });

  it("acknowledges and ignores another application's notice, another event, an unknown workspace", async () => {
    const w = await world();
    const before = await w.state();
    for (const fields of [
      { oauthClientId: "another-app" },
      { type: "Issue", action: "update" },
      { organizationId: "org-nobody" },
    ]) {
      const body = notice(fields);
      const outcome = await deliver(body, signed(body));
      expect(outcome.status, JSON.stringify(fields)).toBe(200);
      expect(outcome).not.toMatchObject({ connections: 1 });
    }
    expect(await w.state()).toEqual(before);
  });

  it("leaves a connection removed in Shoko, or held through another client, as it is", async () => {
    const w = await world();
    await h.db
      .update(schema.connections)
      .set({ status: "removed", removedAt: new Date() })
      .where(eq(schema.connections.organizationId, w.bob.organizationId));
    await h.db
      .update(schema.connections)
      .set({ clientId: "linear-staging-client" })
      .where(eq(schema.connections.organizationId, w.alice.organizationId));
    const body = notice();
    expect(await deliver(body, signed(body))).toMatchObject({ connections: 0 });
    expect((await w.state()).connections).toEqual({
      "alice:org-acme/user-alice": "active",
      "alice:org-beta/user-alice-beta": "active",
      "bob:org-acme/user-alice": "removed",
    });
  });

  it("has no webhook for a provider without one", async () => {
    const { revocationWebhook: _none, ...withoutWebhook } = linear;
    const body = notice();
    expect(
      await handleConnectionWebhook(h.db, withoutWebhook, { body, headers: signed(body) }),
    ).toEqual({ status: 200, result: "ignored" });
  });
});
