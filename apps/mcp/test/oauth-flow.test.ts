/**
 * Regression test for the whole connect path, in-process against a real Postgres:
 * Better Auth (as apps/web mounts it) + the MCP service, wired through one fetch router.
 * No ports are opened. Later phases rely on this staying green.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { parseConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { createAgentApiKey, createAuth } from "@shoko/auth";
import {
  createFakeEmbedder,
  createLibraryIndex,
  createSearchService,
  embedderResolver,
} from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import { createMcpApp } from "../src/app";
import { callTool, legacyCallTool, parseChallenge, runOAuthFlow, type Http } from "./flow";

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
const auth = createAuth({ config, db: t.db, nextjs: false });
const asMetadata = oauthProviderAuthServerMetadata(auth);
const oidcMetadata = oauthProviderOpenIdConfigMetadata(auth);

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

let flow: Awaited<ReturnType<typeof runOAuthFlow>>;
let libraryId: string;

beforeAll(async () => {
  flow = await runOAuthFlow({ http, webUrl: WEB, mcpUrl: MCP });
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
    return (result.content as Array<{ text: string }>).map((c) => c.text).join("\n");
  };
  expect(await text("glob", { pattern: "docs/**" })).toBe(
    [
      '1 path in 1 library matching "docs/**":',
      "handbook:docs/setup.md (4 lines)  Setup guide",
    ].join("\n"),
  );
  expect(await text("grep", { pattern: "^Install", library: "handbook" })).toBe(
    ["1 matching line in 1 document:", "handbook:docs/setup.md:3:Install with pnpm."].join("\n"),
  );
  expect(await text("search", { query: "graceful shutdown", mode: "keyword" })).toMatch(
    /^1\. handbook:src\/server\.ts:1-3\n/,
  );
  expect(await text("search", { query: "pnpm", library: libraryId })).toContain(
    "handbook:docs/setup.md:1-4",
  );
  expect(await text("read", { library: "handbook", path: "docs/setup.md", start_line: 3 })).toBe(
    [
      "handbook:docs/setup.md  Setup guide (lines 3-4 of 4)",
      "",
      "3\tInstall with pnpm.",
      "4\tRun the server on port 3000.",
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
    const token = await auth.api.signJWT({
      body: {
        payload: {
          iss: WEB,
          sub: other.id,
          aud: `${MCP}/mcp`,
          azp: flow.clientId,
          scope: "libraries:read",
          org: flow.organizationId,
          exp: Math.floor(Date.now() / 1000) + 600,
        },
      },
    });
    const ok = await callTool(http, MCP, token.token, "list_libraries");
    expect(ok.result.structuredContent).toEqual({ libraries: [] });
    await t.db.delete(schema.members).where(eq(schema.members.userId, other.id));
    await expect(callTool(http, MCP, token.token, "list_libraries")).rejects.toThrow();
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
