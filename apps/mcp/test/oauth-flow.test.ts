/**
 * Regression test for the whole connect path, in-process against a real Postgres:
 * Better Auth (as apps/web mounts it) + the MCP service, wired through one fetch router.
 * No ports are opened. Later phases rely on this staying green.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { parseConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  authServerMetadata,
  createAgentApiKey,
  createAuth,
  openIdConfigMetadata,
} from "@shoko/auth";
import {
  createFakeEmbedder,
  createLibraryIndex,
  createSearchService,
  embedderResolver,
} from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import { createMcpApp } from "../src/app";
// The dashboard's disconnect, exactly as the Connect page runs it.
import { listConnections, revokeConnection } from "../../web/lib/dashboard/connections";
import type { DashboardContext } from "../../web/lib/dashboard/context";
import {
  callTool,
  legacyCallTool,
  parseChallenge,
  emailSink,
  runOAuthFlow,
  type Http,
} from "./flow";

const WEB = "http://web.test";
const MCP = "http://localhost:3999";

const t = await setupTestDatabase();
// Better Auth seeds the MCP resource row once per instance, so clear tables first.
await t.truncateAll();
const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
  WORKER_SHARED_SECRET: "test-worker-secret-0001",
  WEB_PUBLIC_URL: WEB,
  MCP_PUBLIC_URL: MCP,
});
const email = emailSink();
const auth = createAuth({ config, db: t.db, nextjs: false, sendEmail: email.sendEmail });
// The web app's discovery routes (apps/web/app/.well-known/*).
const asMetadata = authServerMetadata(auth);
const oidcMetadata = openIdConfigMetadata(auth);

// Route requests the way production hosts do: stillshoko.com -> web, mcp.* -> mcp.
const http: Http = async (url, init) => {
  const request = new Request(url, init);
  const { origin, pathname } = new URL(request.url);
  if (origin === WEB) {
    if (pathname === "/.well-known/oauth-authorization-server") return asMetadata(request);
    if (pathname === "/.well-known/openid-configuration") return oidcMetadata(request);
    if (pathname.startsWith("/api/auth/")) return auth.handler(request);
    return new Response("not found", { status: 404 });
  }
  if (origin === MCP) return mcpApp.fetch(request);
  throw new Error(`unrouted request to ${url}`);
};
// Search backend: the in-memory turbopuffer and the fake embedder (the live suite in
// packages/search covers the real services).
const tpuf = createMemoryTurbopuffer();
const mcpApp = createMcpApp({
  config,
  db: t.db,
  logger: createLogger("mcp", "error"),
  fetchImpl: http,
  search: createSearchService({
    client: tpuf,
    embedderFor: embedderResolver({ provider: "fake", model: "fake", dimensions: 512 }),
  }),
});
const f = fixtures(t.db);

/**
 * The consent row Better Auth writes when a user approves a client in an organization.
 * The MCP verifier refuses OAuth tokens without one (a disconnected connection).
 * `createdAt` defaults to a minute ago so tokens signed now postdate it.
 */
async function consentFor(
  userId: string,
  clientId: string,
  organizationId: string,
  createdAt = new Date(Date.now() - 60_000),
) {
  // Better Auth stores whole seconds.
  const at = new Date(Math.floor(createdAt.getTime() / 1000) * 1000);
  await t.db.insert(schema.oauthConsents).values({
    id: crypto.randomUUID(),
    clientId,
    userId,
    referenceId: organizationId,
    scopes: ["libraries:read"],
    createdAt: at,
    updatedAt: at,
  });
}

let flow: Awaited<ReturnType<typeof runOAuthFlow>>;
let libraryId: string;

beforeAll(async () => {
  flow = await runOAuthFlow({ http, webUrl: WEB, mcpUrl: MCP, verifyEmail: email.verifier(http) });
  libraryId = (await f.library(flow.organizationId, "handbook")).id;
  await createLibraryIndex({ client: tpuf, embedder: createFakeEmbedder() }).upsertDocuments(
    libraryId,
    [
      {
        sourceId: "setup",
        path: "docs/setup.md",
        title: "Setup guide",
        content: "# Setup\n\nInstall with pnpm.\nRun the server on port 3000.\n",
      },
      {
        sourceId: "server",
        path: "src/server.ts",
        content: "export function startServer(port: number) {\n  // TODO: graceful shutdown\n}\n",
      },
    ],
  );
}, 60_000);

/** Every D3 tool, called the way an agent would, with the expected first output line. */
async function callEveryTool(bearer: string) {
  const text = async (name: string, args: Record<string, unknown>) => {
    const { result } = await callTool(http, MCP, bearer, name, args);
    expect(result.isError, `${name} ${JSON.stringify(result.content)}`).toBeFalsy();
    // The document block's id is random per call (I4); pin it for comparisons.
    return (result.content as Array<{ text: string }>)
      .map((c) => c.text)
      .join("\n")
      .replace(/(<\/?document-text) id="[A-Za-z0-9_-]{8}">/g, '$1 id="ID">');
  };
  const OPEN = '<document-text id="ID">';
  const CLOSE = '</document-text id="ID">';
  expect(await text("glob", { pattern: "docs/**" })).toBe(
    [
      '1 path in 1 library matching "docs/**":',
      OPEN,
      "handbook:docs/setup.md (4 lines)  Setup guide",
      CLOSE,
    ].join("\n"),
  );
  expect(await text("grep", { pattern: "^Install", library: "handbook" })).toBe(
    [
      "1 matching line in 1 document:",
      OPEN,
      "handbook:docs/setup.md:3:Install with pnpm.",
      CLOSE,
    ].join("\n"),
  );
  expect(await text("search", { query: "graceful shutdown", mode: "keyword" })).toMatch(
    /^<document-text id="ID">\n1\. handbook:src\/server\.ts:1-3\n/,
  );
  expect(await text("search", { query: "pnpm", library: libraryId })).toContain(
    "handbook:docs/setup.md:1-4",
  );
  expect(await text("read", { library: "handbook", path: "docs/setup.md", start_line: 3 })).toBe(
    [
      OPEN,
      "handbook:docs/setup.md  Setup guide (lines 3-4 of 4)",
      "",
      "3\tInstall with pnpm.",
      "4\tRun the server on port 3000.",
      CLOSE,
    ].join("\n"),
  );
}

afterAll(() => t.close());

describe("OAuth connect flow", () => {
  it("signs up into a personal organization owned by the user", async () => {
    const rows = await t.db
      .select()
      .from(schema.members)
      .where(eq(schema.members.userId, flow.userId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ organizationId: flow.organizationId, role: "owner" });
  });

  it("issues a token that lists the organization's libraries over MCP (modern client)", async () => {
    const seen: Array<{ method: string | null; version: string | null }> = [];
    const recording: Http = (url, init) => {
      const h = new Headers(init?.headers);
      seen.push({ method: h.get("mcp-method"), version: h.get("mcp-protocol-version") });
      return http(url, init);
    };
    const { tools, result } = await callTool(recording, MCP, flow.accessToken, "list_libraries");
    // The v2 client speaks 2026-07-28: per-request Mcp-Method headers, no initialize.
    expect(seen.map((s) => s.method)).toContain("tools/call");
    expect(seen.every((s) => s.method !== "initialize")).toBe(true);
    expect(seen.find((s) => s.method === "tools/call")?.version).toBe("2026-07-28");
    expect(tools.map((x) => x.name)).toEqual(["list_libraries", "search", "grep", "glob", "read"]);
    expect(tools.every((x) => x.annotations?.readOnlyHint === true)).toBe(true);
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      libraries: [{ id: libraryId, name: "handbook" }],
    });
  });

  it("runs every search tool for the OAuth-connected user", async () => {
    await callEveryTool(flow.accessToken);
  });

  it("answers a library outside the caller's organization with the not-accessible tool error", async () => {
    const elsewhere = await f.library((await f.organization("Elsewhere")).id, "elsewhere");
    const { result } = await callTool(http, MCP, flow.accessToken, "read", {
      library: elsewhere.id,
      path: "docs/setup.md",
    });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "Library not found or not accessible" }]);
  });

  it("serves the v2 client in its default 2025-11-25 mode", async () => {
    const { result } = await callTool(http, MCP, flow.accessToken, "list_libraries", {}, "legacy");
    expect(result.structuredContent).toMatchObject({ libraries: [{ id: libraryId }] });
  });

  it("serves 2025-06-18 clients that send a raw initialize (stateless legacy)", async () => {
    const legacy = await legacyCallTool(http, MCP, flow.refreshedAccessToken, "list_libraries");
    expect(legacy.initStatus).toBe(200);
    expect(legacy.callStatus).toBe(200);
    const structured = (
      legacy.call.result as { structuredContent: { libraries: Array<{ id: string }> } }
    ).structuredContent;
    expect(structured.libraries.map((l) => l.id)).toEqual([libraryId]);
  });

  it("rejects a correctly signed token whose audience is another resource", async () => {
    const forged = await auth.api.signJWT({
      body: {
        payload: {
          iss: WEB,
          sub: flow.userId,
          aud: "http://localhost:3999/other",
          azp: flow.clientId,
          scope: "libraries:read",
          org: flow.organizationId,
          exp: Math.floor(Date.now() / 1000) + 600,
        },
      },
    });
    const res = await http(`${MCP}/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${forged.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    expect(parseChallenge(res.headers.get("www-authenticate")).error).toBe("invalid_token");
  });

  it("answers 403 insufficient_scope for a valid token without libraries:read", async () => {
    const token = await auth.api.signJWT({
      body: {
        payload: {
          iss: WEB,
          sub: flow.userId,
          aud: `${MCP}/mcp`,
          azp: flow.clientId,
          scope: "openid",
          iat: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 600,
        },
      },
    });
    const res = await http(`${MCP}/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(403);
    expect(parseChallenge(res.headers.get("www-authenticate"))).toMatchObject({
      error: "insufficient_scope",
      scope: "libraries:read",
    });
  });

  it("rejects the token once the user leaves the organization", async () => {
    const other = await f.user("leaver");
    await f.member(flow.organizationId, other.id, "member");
    await consentFor(other.id, flow.clientId, flow.organizationId);
    const token = await auth.api.signJWT({
      body: {
        payload: {
          iss: WEB,
          sub: other.id,
          aud: `${MCP}/mcp`,
          azp: flow.clientId,
          scope: "libraries:read",
          org: flow.organizationId,
          iat: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 600,
        },
      },
    });
    const ok = await callTool(http, MCP, token.token, "list_libraries");
    expect(ok.result.structuredContent).toEqual({ libraries: [] });
    await t.db.delete(schema.members).where(eq(schema.members.userId, other.id));
    await expect(callTool(http, MCP, token.token, "list_libraries")).rejects.toThrow();
  });

  it("stops a connection's access tokens as soon as the dashboard disconnects it", async () => {
    // A connection of its own (new user, client and consent), so the shared flow stays.
    const own = await runOAuthFlow({
      http,
      webUrl: WEB,
      mcpUrl: MCP,
      verifyEmail: email.verifier(http),
    });
    const status = async (bearer: string) =>
      (
        await http(`${MCP}/mcp`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${bearer}`,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        })
      ).status;
    const ok = await callTool(http, MCP, own.accessToken, "list_libraries");
    expect(ok.result.isError).toBeFalsy();
    expect(await status(own.refreshedAccessToken)).toBe(200);

    // Disconnect with the dashboard's own code (Connect page -> revokeConnection).
    const ctx: DashboardContext = {
      db: t.db,
      config,
      auth,
      headers: new Headers({ cookie: own.cookie, origin: WEB }),
      actor: { userId: own.userId, organizationId: own.organizationId },
      jobs: {
        enqueueSync: async () => undefined,
        enqueueLibraryDeletion: async () => undefined,
        enqueueConnectionRevocation: async () => undefined,
      },
    };
    const connections = await listConnections(ctx);
    expect(connections.map((c) => c.clientId)).toEqual([own.clientId]);
    await revokeConnection(ctx, connections[0]!.id);

    // Both unexpired access tokens are refused on the very next call.
    for (const token of [own.accessToken, own.refreshedAccessToken]) {
      const res = await http(`${MCP}/mcp`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(res.status).toBe(401);
      expect(parseChallenge(res.headers.get("www-authenticate")).error).toBe("invalid_token");
    }

    // Reconnecting the same client makes a new consent; tokens from before the
    // disconnect stay dead, tokens minted for the new consent work.
    await consentFor(own.userId, own.clientId, own.organizationId, new Date());
    const now = Math.floor(Date.now() / 1000);
    const sign = async (iat: number) =>
      (
        await auth.api.signJWT({
          body: {
            payload: {
              iss: WEB,
              sub: own.userId,
              aud: `${MCP}/mcp`,
              azp: own.clientId,
              scope: "libraries:read",
              org: own.organizationId,
              iat,
              exp: now + 600,
            },
          },
        })
      ).token;
    expect(await status(await sign(now - 120))).toBe(401);
    expect(await status(await sign(now))).toBe(200);
  });

  it("rejects requests from a browser origin that is not allowlisted", async () => {
    const res = await http(`${MCP}/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${flow.accessToken}`, Origin: "https://evil.example" },
      body: "{}",
    });
    expect(res.status).toBe(403);
  });
});

describe("agent API keys", () => {
  it("lists exactly the libraries granted to the agent's groups, and stops on revoke", async () => {
    const agent = await f.agent(flow.organizationId, "ci-bot");
    const { key, record } = await createAgentApiKey(t.db, config.auth.apiKeyPepper, {
      organizationId: flow.organizationId,
      agentIdentityId: agent.id,
    });
    expect(key).toMatch(/^shk_[0-9A-Za-z]{32}$/);

    const before = await callTool(http, MCP, key, "list_libraries");
    expect(before.result.structuredContent).toEqual({ libraries: [] });

    const group = await f.group(flow.organizationId, "bots");
    await f.addToGroup(flow.organizationId, group.id, "agent", agent.id);
    await f.grant(flow.organizationId, group.id, libraryId);
    const granted = await callTool(http, MCP, key, "list_libraries");
    expect(granted.result.structuredContent).toMatchObject({ libraries: [{ id: libraryId }] });

    await t.db
      .update(schema.agentApiKeys)
      .set({ revokedAt: new Date() })
      .where(eq(schema.agentApiKeys.id, record.id));
    const revoked = await http(`${MCP}/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(revoked.status).toBe(401);
  });

  it("runs every search tool with an agent API key granted the library", async () => {
    const agent = await f.agent(flow.organizationId, "search-bot");
    const { key } = await createAgentApiKey(t.db, config.auth.apiKeyPepper, {
      organizationId: flow.organizationId,
      agentIdentityId: agent.id,
    });
    const denied = await callTool(http, MCP, key, "grep", { pattern: "x", library: "handbook" });
    expect(denied.result).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "Library not found or not accessible" }],
    });
    const group = await f.group(flow.organizationId, "search-bots");
    await f.addToGroup(flow.organizationId, group.id, "agent", agent.id);
    await f.grant(flow.organizationId, group.id, libraryId);
    await callEveryTool(key);
  });

  it("rejects a well-formed key that does not exist", async () => {
    const res = await http(`${MCP}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer shk_${"A".repeat(32)}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(res.status).toBe(401);
  });
});

/**
 * Token revocation (RFC 7009) exactly as Claude Code sends it: a public client (CIMD or
 * DCR, no secret), form-encoded `token`, `token_type_hint` and `client_id`. Claude Code
 * revokes the replaced refresh and access tokens after every refresh, and on
 * `claude mcp logout` revokes the refresh token, then the access token.
 */
describe("token revocation from a public client", () => {
  const revoke = (
    endpoint: string,
    fields: { token: string; token_type_hint?: string; client_id?: string },
  ) =>
    http(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields as Record<string, string>),
    });
  const mcpStatus = async (bearer: string) =>
    (
      await http(`${MCP}/mcp`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${bearer}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    ).status;
  const refresh = (c: Awaited<ReturnType<typeof runOAuthFlow>>, token: string) =>
    http(c.tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: token,
        client_id: c.clientId,
        resource: `${MCP}/mcp`,
      }),
    });
  const liveRefreshTokens = async (c: Awaited<ReturnType<typeof runOAuthFlow>>) =>
    (
      await t.db
        .select()
        .from(schema.oauthRefreshTokens)
        .where(eq(schema.oauthRefreshTokens.clientId, c.clientId))
    ).filter((r) => r.userId === c.userId);

  it("advertises a revocation endpoint that accepts public clients", async () => {
    const as = (await (await http(`${WEB}/.well-known/oauth-authorization-server`)).json()) as {
      revocation_endpoint: string;
      revocation_endpoint_auth_methods_supported: string[];
    };
    expect(as.revocation_endpoint).toBe(`${WEB}/api/auth/oauth2/revoke`);
    expect(as.revocation_endpoint_auth_methods_supported).toContain("none");
  });

  it("revoking the replaced tokens after a refresh keeps the new ones working", async () => {
    const c = await runOAuthFlow({
      http,
      webUrl: WEB,
      mcpUrl: MCP,
      verifyEmail: email.verifier(http),
    });
    const old = await revoke(c.revocationEndpoint!, {
      token: c.rotatedRefreshToken,
      token_type_hint: "refresh_token",
      client_id: c.clientId,
    });
    expect(old.status).toBe(200);
    const oldAccess = await revoke(c.revocationEndpoint!, {
      token: c.accessToken,
      token_type_hint: "access_token",
      client_id: c.clientId,
    });
    expect(oldAccess.status).toBe(200);
    // The replaced access token is dead, the current one still works...
    expect(await mcpStatus(c.accessToken)).toBe(401);
    expect(await mcpStatus(c.refreshedAccessToken)).toBe(200);
    // ...and the current refresh token still refreshes (no family invalidation).
    const next = await refresh(c, c.refreshToken);
    expect(next.status).toBe(200);
  });

  it("logout ends the grant: 200 for both tokens, refresh token gone, access refused", async () => {
    const c = await runOAuthFlow({
      http,
      webUrl: WEB,
      mcpUrl: MCP,
      verifyEmail: email.verifier(http),
    });
    expect(await mcpStatus(c.refreshedAccessToken)).toBe(200);
    const r1 = await revoke(c.revocationEndpoint!, {
      token: c.refreshToken,
      token_type_hint: "refresh_token",
      client_id: c.clientId,
    });
    expect(r1.status).toBe(200);
    // RFC 7009 2.1: revoking the refresh token invalidates the access tokens of its grant.
    expect(await mcpStatus(c.refreshedAccessToken)).toBe(401);
    const r2 = await revoke(c.revocationEndpoint!, {
      token: c.refreshedAccessToken,
      token_type_hint: "access_token",
      client_id: c.clientId,
    });
    expect(r2.status).toBe(200);
    expect(await liveRefreshTokens(c)).toEqual([]);
    expect((await refresh(c, c.refreshToken)).status).toBe(400);
    const consents = await t.db
      .select()
      .from(schema.oauthConsents)
      .where(eq(schema.oauthConsents.clientId, c.clientId));
    expect(consents).toEqual([]);
  });

  it("answers 200 for unknown or foreign tokens, and 401 without a client id", async () => {
    const c = await runOAuthFlow({
      http,
      webUrl: WEB,
      mcpUrl: MCP,
      verifyEmail: email.verifier(http),
    });
    for (const hint of ["refresh_token", "access_token", undefined]) {
      const res = await revoke(c.revocationEndpoint!, {
        token: "not-a-token-this-server-issued",
        ...(hint ? { token_type_hint: hint } : {}),
        client_id: c.clientId,
      });
      expect(res.status, `hint ${hint}`).toBe(200);
    }
    // Another client cannot revoke this client's tokens (and learns nothing).
    const other = await runOAuthFlow({
      http,
      webUrl: WEB,
      mcpUrl: MCP,
      verifyEmail: email.verifier(http),
    });
    const foreign = await revoke(c.revocationEndpoint!, {
      token: c.refreshToken,
      token_type_hint: "refresh_token",
      client_id: other.clientId,
    });
    expect(foreign.status).toBe(200);
    expect((await refresh(c, c.refreshToken)).status).toBe(200);
    const anonymous = await revoke(c.revocationEndpoint!, { token: c.refreshToken });
    expect(anonymous.status).toBe(401);
  });
});
