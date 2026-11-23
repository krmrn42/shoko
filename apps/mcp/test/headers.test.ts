/** Security review L2: headers on MCP service responses. */
import { describe, expect, it } from "vitest";
import { parseConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import type { Database } from "@shoko/db";
import { createMcpApp } from "../src/app";

const app = (mcpUrl: string) =>
  createMcpApp({
    config: parseConfig({
      DATABASE_URL: "postgres://unused/unused",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
      WORKER_SHARED_SECRET: "test-worker-secret-0001",
      WEB_PUBLIC_URL: "https://web.example",
      MCP_PUBLIC_URL: mcpUrl,
    }),
    db: {} as Database,
    logger: createLogger("test", "error"),
    search: null,
    rateLimiter: null,
  });

describe("MCP response headers", () => {
  it("sets restrictive headers on every response, HSTS on https", async () => {
    const mcp = app("https://mcp.example");
    for (const res of [
      await mcp.request("/health"),
      await mcp.request("/.well-known/oauth-protected-resource/mcp"),
      await mcp.request("/mcp", { method: "POST", body: "{}" }),
    ]) {
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("content-security-policy")).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
      expect(res.headers.get("strict-transport-security")).toContain("max-age=");
    }
    const local = await app("http://localhost:3101").request("/health");
    expect(local.headers.get("strict-transport-security")).toBeNull();
  });
});

describe("MCP public host (D19)", () => {
  const runApp = "mcp-671821410117.us-central1.run.app";

  it("redirects every path on another host to MCP_PUBLIC_URL, except /health", async () => {
    const mcp = app("https://mcp.example");
    const post = await mcp.request("/mcp", {
      method: "POST",
      headers: { host: runApp, authorization: "Bearer not-checked-here" },
      body: "{}",
    });
    expect(post.status).toBe(308);
    expect(post.headers.get("location")).toBe("https://mcp.example/mcp");
    expect(post.headers.get("www-authenticate")).toBeNull();
    expect(post.headers.get("x-content-type-options")).toBe("nosniff");

    const prm = await mcp.request("/.well-known/oauth-protected-resource/mcp?x=1", {
      headers: { host: runApp },
    });
    expect(prm.status).toBe(308);
    expect(prm.headers.get("location")).toBe(
      "https://mcp.example/.well-known/oauth-protected-resource/mcp?x=1",
    );

    const health = await mcp.request("/health", { headers: { host: runApp } });
    expect(health.status).toBe(200);
  });

  it("serves the public host, and never redirects on plain http", async () => {
    const onHost = await app("https://mcp.example").request(
      "/.well-known/oauth-protected-resource/mcp",
      {
        headers: { host: "mcp.example" },
      },
    );
    expect(onHost.status).toBe(200);
    const local = await app("http://localhost:3101").request(
      "/.well-known/oauth-protected-resource/mcp",
      {
        headers: { host: runApp },
      },
    );
    expect(local.status).toBe(200);
  });
});
