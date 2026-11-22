/**
 * Security review I2: JWT signing keys rotate (Better Auth's jwks.rotationInterval) and a
 * client holding a token signed with the previous key keeps working until it expires.
 */
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { createAuth } from "@shoko/auth";
import { createTokenVerifier } from "@shoko/auth/verify";
import { parseConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { createMcpApp } from "../src/app";
import { decodeJwt, emailSink, runOAuthFlow, type Http } from "./flow";

const WEB = "http://web.test";
const MCP = "http://localhost:3997";
const t = await setupTestDatabase();
await t.truncateAll();
afterAll(() => t.close());
const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
  WORKER_SHARED_SECRET: "test-worker-secret-0001",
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

describe("signing key rotation", () => {
  it("signs with a new key once the old one is due, and still accepts the old one", async () => {
    const first = await runOAuthFlow({
      http,
      webUrl: WEB,
      mcpUrl: MCP,
      verifyEmail: email.verifier(http),
    });
    const oldKid = decodeJwtHeader(first.accessToken).kid;
    // The key reached its rotation date (Better Auth set expires_at = created + 90 days).
    const keys = await t.db.select().from(schema.jwkss);
    expect(keys).toHaveLength(1);
    // created_at and expires_at are stamped separately, so allow a second between them.
    const lifetime = keys[0]!.expiresAt!.getTime() - keys[0]!.createdAt.getTime();
    expect(Math.abs(lifetime - 90 * 24 * 60 * 60_000)).toBeLessThan(1000);
    await t.db.execute(sql`UPDATE jwkss SET expires_at = now() - interval '1 second'`);

    const second = await runOAuthFlow({
      http,
      webUrl: WEB,
      mcpUrl: MCP,
      verifyEmail: email.verifier(http),
    });
    const newKid = decodeJwtHeader(second.accessToken).kid;
    expect(newKid).not.toBe(oldKid);
    expect(await t.db.select().from(schema.jwkss)).toHaveLength(2);

    const verifier = createTokenVerifier({
      db: t.db,
      issuer: WEB,
      resource: `${MCP}/mcp`,
      apiKeyPepper: config.auth.apiKeyPepper,
    });
    await expect(verifier.verifyAccessToken(second.accessToken)).resolves.toMatchObject({
      via: "oauth",
    });
    // The old token, signed with the rotated key, still verifies within the grace period.
    await expect(verifier.verifyAccessToken(first.accessToken)).resolves.toMatchObject({
      via: "oauth",
    });
    expect(decodeJwt(first.accessToken).exp).toBeDefined();
  });
});

function decodeJwtHeader(token: string): { kid?: string } {
  return JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString("utf8")) as {
    kid?: string;
  };
}
