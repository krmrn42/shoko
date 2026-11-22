/**
 * The Streamable HTTP surface of the stateless MCP server (D11): POST only, plain JSON
 * responses for both protocol eras, 405 for GET and DELETE, no long-lived streams.
 * In-process against a real Postgres (agent API key), no ports opened.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createAgentApiKey } from "@shoko/auth";
import { parseConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { createMcpApp } from "../src/app";
import { parseChallenge } from "./flow";

const MCP = "http://localhost:3996";
const t = await setupTestDatabase();
await t.truncateAll();
afterAll(() => t.close());
const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
  WORKER_SHARED_SECRET: "test-worker-secret-0001",
  WEB_PUBLIC_URL: "http://web.test",
  MCP_PUBLIC_URL: MCP,
});
const app = createMcpApp({
  config,
  db: t.db,
  logger: createLogger("mcp", "error"),
  search: null,
  rateLimiter: null,
});
const f = fixtures(t.db);

let key: string;
let libraryId: string;
beforeAll(async () => {
  const org = await f.organization("Transport Org");
  const agent = await f.agent(org.id, "transport-bot");
  const library = await f.library(org.id, "handbook");
  const group = await f.group(org.id, "bots");
  await f.addToGroup(org.id, group.id, "agent", agent.id);
  await f.grant(org.id, group.id, library.id);
  libraryId = library.id;
  ({ key } = await createAgentApiKey(t.db, config.auth.apiKeyPepper, {
    organizationId: org.id,
    agentIdentityId: agent.id,
  }));
});

const mcp = (init: RequestInit = {}) => app.request(`${MCP}/mcp`, init);
const bearer = () => ({ Authorization: `Bearer ${key}` });
const LEGACY_ACCEPT = "application/json, text/event-stream";

/** Read a response body to the end, failing if that takes longer than `ms` (a held stream). */
async function drain(res: Response, ms = 2_000): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`response body still open after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([res.text(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** A modern (2026-07-28) request: the per-request `_meta` envelope plus mirrored headers. */
function modernRequest(method: string, params: Record<string, unknown> = {}, id = 1) {
  return {
    method: "POST",
    headers: {
      ...bearer(),
      "Content-Type": "application/json",
      Accept: LEGACY_ACCEPT,
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": method,
      ...(typeof params.name === "string" ? { "Mcp-Name": params.name } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "transport-test", version: "0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  };
}

const legacyInitialize = (accept: string) => ({
  method: "POST",
  headers: { ...bearer(), "Content-Type": "application/json", Accept: accept },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "legacy", version: "0" },
    },
  }),
});

describe("GET and DELETE /mcp", () => {
  for (const method of ["GET", "DELETE"]) {
    it(`${method} answers 405 with Allow: POST, without and with a credential`, async () => {
      const variants: Record<string, string>[] = [
        { Accept: "text/event-stream" },
        { Accept: "text/event-stream", ...bearer() },
        { Accept: "text/event-stream", Authorization: "Bearer shk_not_a_real_key" },
      ];
      for (const headers of variants) {
        const res = await mcp({ method, headers });
        expect(res.status).toBe(405);
        expect(res.headers.get("allow")).toBe("POST");
        // Not an auth challenge, not a stream: a JSON-RPC error body that ends at once.
        expect(res.headers.get("www-authenticate")).toBeNull();
        expect(res.headers.get("content-type")).toContain("application/json");
        expect(JSON.parse(await drain(res))).toMatchObject({ error: { code: -32000 } });
        // The security headers still apply.
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      }
    });
  }

  it("checks Origin before the method", async () => {
    const res = await mcp({ method: "GET", headers: { Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
  });
});

describe("POST /mcp", () => {
  it("still answers an unauthenticated POST with the 401 challenge", async () => {
    const res = await mcp({
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: LEGACY_ACCEPT },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    const challenge = parseChallenge(res.headers.get("www-authenticate"));
    expect(challenge.resource_metadata).toBe(`${MCP}/.well-known/oauth-protected-resource/mcp`);
    expect(challenge.scope).toBe("libraries:read");
  });

  it("answers 2026-07-28 requests with application/json", async () => {
    const res = await mcp(modernRequest("tools/call", { name: "list_libraries", arguments: {} }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = JSON.parse(await drain(res));
    expect(body.result.structuredContent).toMatchObject({ libraries: [{ id: libraryId }] });
  });

  it("answers 2025-era requests (initialize, tools/call) with application/json, not SSE", async () => {
    const init = await mcp(legacyInitialize(LEGACY_ACCEPT));
    expect(init.status).toBe(200);
    expect(init.headers.get("content-type")).toContain("application/json");
    expect(JSON.parse(await drain(init)).result.protocolVersion).toBe("2025-06-18");

    const call = await mcp({
      method: "POST",
      headers: {
        ...bearer(),
        "Content-Type": "application/json",
        Accept: LEGACY_ACCEPT,
        "MCP-Protocol-Version": "2025-06-18",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "list_libraries", arguments: {} },
      }),
    });
    expect(call.status).toBe(200);
    expect(call.headers.get("content-type")).toContain("application/json");
    expect(JSON.parse(await drain(call)).result.structuredContent).toMatchObject({
      libraries: [{ id: libraryId }],
    });
  });

  it("refuses 2025-era requests that do not accept both media types (406, as the SDK does)", async () => {
    for (const accept of ["application/json", "text/event-stream"]) {
      const res = await mcp(legacyInitialize(accept));
      expect(res.status).toBe(406);
    }
  });

  it("does not advertise tools.listChanged, and a listen request completes at once", async () => {
    const discover = await mcp(modernRequest("server/discover"));
    const capabilities = JSON.parse(await drain(discover)).result.capabilities;
    expect(capabilities.tools?.listChanged).not.toBe(true);

    const listen = await mcp(
      modernRequest("subscriptions/listen", { notifications: { toolsListChanged: true } }, 7),
    );
    expect(listen.status).toBe(200);
    // The SDK always frames listen as SSE, but with nothing honored it acknowledges an empty
    // filter and sends the completion result, then closes: no stream is held.
    const events = (await drain(listen))
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => JSON.parse(line.slice(5)));
    expect(events[0]).toMatchObject({
      method: "notifications/subscriptions/acknowledged",
      params: { notifications: {} },
    });
    expect(events.at(-1)).toMatchObject({ id: 7, result: { resultType: "complete" } });
  });
});

describe("MCP TypeScript SDK client with an agent API key", () => {
  for (const era of ["modern", "legacy"] as const) {
    it(`lists tools and calls list_libraries (${era} era), holding no stream`, async () => {
      const seen: Array<{ method: string; rpc?: string; status: number; type: string | null }> = [];
      const errors: Error[] = [];
      const transport = new StreamableHTTPClientTransport(new URL(`${MCP}/mcp`), {
        fetch: async (url, init) => {
          const res = await app.request(String(url), init);
          const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
          // Every response must end promptly; read a copy to prove it.
          await drain(res.clone());
          seen.push({
            method: init?.method ?? "GET",
            rpc: body?.method,
            status: res.status,
            type: res.headers.get("content-type"),
          });
          return res;
        },
        requestInit: { headers: bearer() },
      });
      transport.onerror = (error) => errors.push(error);
      const client = new Client(
        { name: "shoko-transport-test", version: "0.0.0" },
        era === "modern"
          ? {
              versionNegotiation: { mode: { pin: "2026-07-28" } },
              // Ask for tool list changes the way Claude Code does; the server declines.
              listChanged: { tools: { onChanged: () => undefined } },
            }
          : { listChanged: { tools: { onChanged: () => undefined } } },
      );
      await client.connect(transport);
      const tools = await client.listTools();
      const result = await client.callTool({ name: "list_libraries", arguments: {} });
      // Let the 2025 client's background GET (started after `initialized`) settle.
      await new Promise((resolve) => setTimeout(resolve, 50));
      await client.close();

      expect(tools.tools.map((tool) => tool.name)).toContain("list_libraries");
      expect(result.structuredContent).toMatchObject({ libraries: [{ id: libraryId }] });
      expect(errors).toEqual([]);
      expect(seen.some((r) => r.rpc === "subscriptions/listen")).toBe(false);
      for (const r of seen.filter((r) => r.method === "POST" && r.status === 200)) {
        expect(r.type).toContain("application/json");
      }
      const gets = seen.filter((r) => r.method === "GET");
      if (era === "legacy") {
        // The 2025 client opens its standalone stream with GET and accepts the 405.
        expect(gets).toEqual([
          { method: "GET", rpc: undefined, status: 405, type: expect.stringContaining("json") },
        ]);
      } else {
        expect(gets).toEqual([]);
      }
    });
  }
});
