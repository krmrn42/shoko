/**
 * Hazard 4 of the launch merge: Shoko's own revocation (release), signing-key rotation and
 * organization deletion state (security review I2, H1) working together.
 *
 * - A token signed with a rotated-away key can still be revoked, and stays refused.
 * - A token (or API key) of an organization being deleted is refused.
 * - Revoked-token rows are removed once the token they list has expired.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { createAgentApiKey, createAuth } from "@shoko/auth";
import { createTokenVerifier } from "@shoko/auth/verify";
import { parseConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { runTick } from "../../worker/src/tick";
import { createMcpApp } from "../src/app";
import { decodeJwt, emailSink, runOAuthFlow, type Http } from "./flow";

const WEB = "http://web.test";
const MCP = "http://localhost:3996";
const t = await setupTestDatabase();
afterAll(() => t.close());
// Better Auth seeds the MCP resource row once per instance: truncate before createAuth().
await t.truncateAll();
const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0002",
  WORKER_SHARED_SECRET: "test-worker-secret-0002",
  WEB_PUBLIC_URL: WEB,
  MCP_PUBLIC_URL: MCP,
});
const email = emailSink();
const auth = createAuth({ config, db: t.db, nextjs: false, sendEmail: email.sendEmail });
const asMetadata = oauthProviderAuthServerMetadata(auth);
const oidcMetadata = oauthProviderOpenIdConfigMetadata(auth);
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
const mcpApp = createMcpApp({
  config,
  db: t.db,
  logger: createLogger("mcp", "error"),
  fetchImpl: http,
  search: null,
});
const verifier = createTokenVerifier({
  db: t.db,
  issuer: WEB,
  resource: `${MCP}/mcp`,
  apiKeyPepper: config.auth.apiKeyPepper,
});

const revoke = (endpoint: string, fields: Record<string, string>) =>
  http(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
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
const kid = (token: string) =>
  (JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString("utf8")) as { kid: string })
    .kid;

beforeEach(async () => {
  // Keep the seeded resource row and the signing keys; drop people and grants.
  await t.db.execute(
    sql`TRUNCATE users, organizations, oauth_clients, oauth_revoked_access_tokens CASCADE`,
  );
});

describe("revocation after key rotation", () => {
  it("revokes a token signed with the rotated-away key, and a token signed with the new one", async () => {
    const before = await runOAuthFlow({
      http,
      webUrl: WEB,
      mcpUrl: MCP,
      verifyEmail: email.verifier(http),
    });
    // The key reaches its rotation date; the next token is signed with a new key.
    await t.db.execute(sql`UPDATE jwkss SET expires_at = now() - interval '1 second'`);
    const after = await runOAuthFlow({
      http,
      webUrl: WEB,
      mcpUrl: MCP,
      verifyEmail: email.verifier(http),
    });
    expect(kid(after.accessToken)).not.toBe(kid(before.accessToken));
    expect(await mcpStatus(before.refreshedAccessToken)).toBe(200);

    // Old-key token: Shoko's handler still verifies its signature (grace period), lists its
    // jti, and mcp refuses it from then on.
    const r1 = await revoke(before.revocationEndpoint!, {
      token: before.refreshedAccessToken,
      token_type_hint: "access_token",
      client_id: before.clientId,
    });
    expect(r1.status).toBe(200);
    const jti = decodeJwt(before.refreshedAccessToken).jti as string;
    const [row] = await t.db
      .select()
      .from(schema.oauthRevokedAccessTokens)
      .where(eq(schema.oauthRevokedAccessTokens.jti, jti));
    expect(row).toBeDefined();
    expect(await mcpStatus(before.refreshedAccessToken)).toBe(401);
    await expect(verifier.verifyAccessToken(before.refreshedAccessToken)).rejects.toThrow(
      /revoked/,
    );

    // New-key token, revoked the same way.
    expect(await mcpStatus(after.refreshedAccessToken)).toBe(200);
    const r2 = await revoke(after.revocationEndpoint!, {
      token: after.refreshedAccessToken,
      client_id: after.clientId,
    });
    expect(r2.status).toBe(200);
    expect(await mcpStatus(after.refreshedAccessToken)).toBe(401);

    // Revoking the live refresh token of the old connection ends it (consent gone).
    const r3 = await revoke(before.revocationEndpoint!, {
      token: before.refreshToken,
      token_type_hint: "refresh_token",
      client_id: before.clientId,
    });
    expect(r3.status).toBe(200);
    expect(await mcpStatus(before.accessToken)).toBe(401);
  });
});

describe("an organization being deleted", () => {
  it("refuses its OAuth access tokens and agent API keys at once", async () => {
    const flow = await runOAuthFlow({
      http,
      webUrl: WEB,
      mcpUrl: MCP,
      verifyEmail: email.verifier(http),
    });
    const agent = await fixtures(t.db).agent(flow.organizationId, "bot");
    const { key } = await createAgentApiKey(t.db, config.auth.apiKeyPepper, {
      organizationId: flow.organizationId,
      agentIdentityId: agent.id,
    });
    expect(await mcpStatus(flow.refreshedAccessToken)).toBe(200);
    expect(await mcpStatus(key)).toBe(200);

    // Deletion requested. The dashboard also removes members, consents, tokens and keys in
    // the same transaction (apps/worker/test/organization-deletion.test.ts); the verifier
    // refuses on the state alone, so nothing that slipped through still works.
    await t.db
      .insert(schema.organizationStates)
      .values({ organizationId: flow.organizationId, deletionRequestedAt: new Date() })
      .onConflictDoUpdate({
        target: schema.organizationStates.organizationId,
        set: { deletionRequestedAt: new Date() },
      });
    expect(await mcpStatus(flow.refreshedAccessToken)).toBe(401);
    expect(await mcpStatus(key)).toBe(401);
    await expect(verifier.verifyAccessToken(flow.refreshedAccessToken)).rejects.toThrow(
      /being deleted/,
    );
  });
});

describe("revoked-token list", () => {
  it("drops rows once the token they list has expired: on the next revocation and on the tick", async () => {
    const now = Date.now();
    await t.db.insert(schema.oauthRevokedAccessTokens).values([
      { jti: "expired-1", clientId: "c", expiresAt: new Date(now - 60_000) },
      { jti: "expired-2", clientId: "c", expiresAt: new Date(now - 1_000) },
      { jti: "live", clientId: "c", expiresAt: new Date(now + 3_600_000) },
    ]);
    const silent = createLogger("tick", "error", {}, () => {});
    const result = await runTick({
      db: t.db,
      logger: silent,
      enqueue: async () => {},
      sliceBudgetMs: 60_000,
    });
    expect(result.revokedTokensDeleted).toBe(2);
    const left = await t.db.select().from(schema.oauthRevokedAccessTokens);
    expect(left.map((r) => r.jti)).toEqual(["live"]);

    // Revoking another token prunes expired rows too.
    await t.db
      .insert(schema.oauthRevokedAccessTokens)
      .values({ jti: "expired-3", clientId: "c", expiresAt: new Date(now - 1_000) });
    const flow = await runOAuthFlow({
      http,
      webUrl: WEB,
      mcpUrl: MCP,
      verifyEmail: email.verifier(http),
    });
    await revoke(flow.revocationEndpoint!, {
      token: flow.refreshedAccessToken,
      client_id: flow.clientId,
    });
    const jtis = (await t.db.select().from(schema.oauthRevokedAccessTokens)).map((r) => r.jti);
    expect(jtis).not.toContain("expired-3");
    expect(jtis).toContain("live");
    expect(jtis).toContain(decodeJwt(flow.refreshedAccessToken).jti);
  });
});
