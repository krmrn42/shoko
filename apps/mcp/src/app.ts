import { Hono, type Context } from "hono";
import type { Config } from "@shoko/config";
import { canonicalRedirectTarget } from "@shoko/config/canonical-host";
import type { Logger } from "@shoko/config/logger";
import type { Database } from "@shoko/db";
import { LIBRARIES_READ_SCOPE } from "@shoko/auth/constants";
import {
  InsufficientScopeError,
  InvalidTokenError,
  bearerFromHeader,
  createTokenVerifier,
  type TokenVerifier,
} from "@shoko/auth/verify";
import {
  CALLER_KEY,
  createQueryEmbeddingLimiter,
  createShokoMcpHandler,
  createThroughputLimiter,
  methodNotAllowed,
  type RateLimiter,
} from "@shoko/mcp-tools";
import { createSearchServiceFromConfig, type SearchService } from "@shoko/search";

export interface McpAppDeps {
  config: Config;
  db: Database;
  logger: Logger;
  verifier?: TokenVerifier;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  /** Defaults to turbopuffer from config (null when TURBOPUFFER_API_KEY is unset). */
  search?: SearchService | null;
  /** Defaults to an in-memory token bucket per principal; null disables limiting. */
  rateLimiter?: RateLimiter | null;
}

/**
 * The MCP resource server (D11, research 1.2-1.4 and 3.2).
 *
 *   POST /mcp                                      stateless Streamable HTTP, JSON
 *   GET|DELETE /mcp                                405, Allow: POST (no stream, no sessions)
 *   GET  /.well-known/oauth-protected-resource[/mcp] RFC 9728 metadata
 *   GET  /.well-known/oauth-authorization-server   compat mirror for 2025-03-26 clients
 *   GET  /                                         markdown pointer to connect.md
 *   GET  /health
 */
export function createMcpApp({
  config,
  db,
  logger,
  verifier,
  fetchImpl = fetch,
  search,
  rateLimiter,
}: McpAppDeps) {
  const resource = config.mcp.resource;
  const prmUrl = `${config.mcp.publicUrl}/.well-known/oauth-protected-resource/mcp`;
  const allowedOrigins = new Set([config.mcp.publicUrl, ...config.mcp.allowedOrigins]);
  const verify =
    verifier ??
    createTokenVerifier({
      db,
      issuer: config.auth.issuer,
      resource,
      apiKeyPepper: config.auth.apiKeyPepper,
    });
  const mcpHandler = createShokoMcpHandler({
    db,
    search: search === undefined ? createSearchServiceFromConfig(config) : search,
    ...(rateLimiter !== undefined ? { rateLimiter } : {}),
    // Issue #354: refused query embeddings, counted by reason, at most one line a minute.
    queryEmbeddings: createQueryEmbeddingLimiter({
      onRefused: (refused) => logger.warn("query embeddings refused", { refused }),
    }),
    // Issue #376: paced calls, counted by outcome, at most one line a minute (no organization).
    throughput: createThroughputLimiter({
      onPaced: (paced) => logger.warn("tool calls paced", { paced }),
      onError: (error) => logger.warn("throughput counter failed", { error }),
    }),
    onerror: (error) => logger.warn("mcp handler error", { error }),
    // Never log arguments: they carry query text (dev-guide: no query text in logs).
    // Activity counter write failed: never affects the call; logged through the sanitiser.
    onActivityError: (error) => logger.warn("activity counter write failed", { error }),
    onToolError: (error, context) => logger.error("tool error", { error, ...context }),
  });

  const app = new Hono();

  app.use("*", async (c, next) => {
    const started = performance.now();
    await next();
    logger.info("request", {
      // The JSON-RPC method a 2026-07-28 client mirrors into a header (never arguments).
      ...(c.req.header("mcp-method") ? { mcpMethod: c.req.header("mcp-method") } : {}),
      httpRequest: {
        requestMethod: c.req.method,
        requestUrl: c.req.path,
        status: c.res.status,
        latency: `${((performance.now() - started) / 1000).toFixed(3)}s`,
        userAgent: c.req.header("user-agent"),
      },
    });
  });

  // Security review L2: the MCP service serves JSON and markdown, never a page to render.
  const https = config.mcp.publicUrl.startsWith("https://");
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "DENY");
    c.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    if (https) c.header("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  });

  // One public host (D19): on any other host (the run.app URLs) every path but /health
  // answers 308 to the same path on MCP_PUBLIC_URL, so the run.app URL never accepts a
  // token for the public resource and serves no metadata of its own. https only.
  app.use("*", async (c, next) => {
    const url = new URL(c.req.url);
    const target = canonicalRedirectTarget(
      c.req.header("host"),
      url.pathname + url.search,
      config.mcp.publicUrl,
      { exemptPaths: ["/health"] },
    );
    if (target) return c.redirect(target, 308);
    await next();
  });

  // Origin lock for Cloudflare in front of Cloud Run (hosting doc 4.4), when configured.
  if (config.edgeSecret) {
    app.use("*", async (c, next) => {
      if (c.req.path !== "/health" && c.req.header("x-edge-secret") !== config.edgeSecret) {
        return c.text("Not found", 404);
      }
      await next();
    });
  }

  app.get("/health", (c) => c.json({ status: "ok", service: "mcp" }));

  app.get("/", (c) =>
    c.body(
      [
        "# Shoko MCP server",
        "",
        `MCP endpoint: ${resource}`,
        "",
        `Setup instructions for agents and humans: ${config.web.publicUrl}/connect.md`,
        "",
      ].join("\n"),
      200,
      { "Content-Type": "text/markdown; charset=utf-8" },
    ),
  );

  const protectedResourceMetadata = {
    resource,
    authorization_servers: [config.auth.issuer],
    scopes_supported: [LIBRARIES_READ_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Shoko",
    resource_documentation: `${config.web.publicUrl}/connect.md`,
  };
  const servePrm = (c: Context) =>
    c.json(protectedResourceMetadata, 200, {
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    });
  app.get("/.well-known/oauth-protected-resource", servePrm);
  app.get("/.well-known/oauth-protected-resource/mcp", servePrm);

  // 2025-03-26 clients look for AS metadata on the MCP origin. Mirror the web app's
  // document, cached so most requests do not wake the web service.
  let asMetadata: { body: string; at: number } | undefined;
  app.get("/.well-known/oauth-authorization-server", async (c) => {
    if (!asMetadata || Date.now() - asMetadata.at > 5 * 60_000) {
      const res = await fetchImpl(`${config.web.publicUrl}/.well-known/oauth-authorization-server`);
      if (!res.ok) return c.json({ error: "temporarily_unavailable" }, 503);
      asMetadata = { body: await res.text(), at: Date.now() };
    }
    return c.body(asMetadata.body, 200, {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300",
    });
  });

  // DNS-rebinding rule, for every method on the MCP endpoint (Streamable HTTP: "validate
  // the Origin header on all incoming connections"): a present Origin must be allowlisted.
  app.use("/mcp", async (c, next) => {
    const origin = c.req.header("origin");
    if (origin && !allowedOrigins.has(origin.replace(/\/+$/, ""))) {
      return c.json(
        { jsonrpc: "2.0", error: { code: -32000, message: "Origin not allowed" }, id: null },
        403,
      );
    }
    await next();
  });

  app.post("/mcp", async (c) => {
    const token = bearerFromHeader(c.req.header("authorization"));
    if (!token) return unauthorized(c, prmUrl, false);

    let caller;
    try {
      caller = await verify.verifyBearer(token);
    } catch (error) {
      if (error instanceof InsufficientScopeError)
        return insufficientScope(c, prmUrl, error.requiredScopes);
      if (error instanceof InvalidTokenError) return unauthorized(c, prmUrl, true, error.message);
      throw error;
    }

    return mcpHandler.fetch(c.req.raw, {
      authInfo: {
        token,
        clientId: caller.clientId,
        scopes: caller.scopes,
        resource: new URL(resource),
        resourceMetadataUrl: prmUrl,
        extra: {
          [CALLER_KEY]: { principal: caller.principal, via: caller.via, clientId: caller.clientId },
        },
      },
    });
  });

  // Stateless server: no standalone SSE stream (GET) and no sessions (DELETE). Answered
  // before authentication so a client's GET probe (2025-era SDKs open one right after
  // `initialize`, with the same credential) costs no token lookup and never holds a
  // request open; a method the endpoint never serves has nothing to protect.
  app.all("/mcp", () => methodNotAllowed());

  app.onError((error, c) => {
    logger.error("unhandled error", { error, path: c.req.path });
    return c.json({ error: "internal_error" }, 500);
  });

  return app;
}

function unauthorized(c: Context, prmUrl: string, tokenPresented: boolean, description?: string) {
  const params = [`resource_metadata="${prmUrl}"`, `scope="${LIBRARIES_READ_SCOPE}"`];
  if (tokenPresented) {
    params.unshift(`error="invalid_token"`);
    if (description) params.push(`error_description="${description.replace(/"/g, "'")}"`);
  }
  c.header("WWW-Authenticate", `Bearer ${params.join(", ")}`);
  return c.json(
    {
      jsonrpc: "2.0",
      error: { code: -32001, message: description ?? "Authentication required" },
      id: null,
    },
    401,
  );
}

function insufficientScope(c: Context, prmUrl: string, scopes: string[]) {
  c.header(
    "WWW-Authenticate",
    `Bearer error="insufficient_scope", scope="${scopes.join(" ")}", resource_metadata="${prmUrl}"`,
  );
  return c.json(
    { jsonrpc: "2.0", error: { code: -32003, message: "Insufficient scope" }, id: null },
    403,
  );
}
