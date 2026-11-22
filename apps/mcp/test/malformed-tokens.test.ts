/**
 * Second security review I-1: a bearer token that is not a well-formed JWT is an invalid
 * token, never a server error. A header that decodes to `null` (`bnVsbA.e30.x`) used to
 * throw a TypeError in the verifier: the MCP endpoint answered 500 and the revocation
 * endpoint 500, each with an ERROR log line. Now the MCP endpoint answers 401
 * `invalid_token` and revocation answers 200 (RFC 7009 2.2: an invalid token is not an
 * error), and nothing is logged at ERROR.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createAuth } from "@shoko/auth";
import { createTokenVerifier, InvalidTokenError } from "@shoko/auth/verify";
import { parseConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { setupTestDatabase } from "@shoko/db/testing";
import { createMcpApp } from "../src/app";

const WEB = "http://web.test";
const MCP = "http://localhost:3995";
const t = await setupTestDatabase();
afterAll(() => t.close());
// Better Auth seeds the MCP resource row once per instance: truncate before createAuth().
await t.truncateAll();
const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0011",
  WORKER_SHARED_SECRET: "test-worker-secret-0011",
  WEB_PUBLIC_URL: WEB,
  MCP_PUBLIC_URL: MCP,
});

/** Every line either service logs, as parsed JSON. */
const lines: Array<{ severity: string; message: string }> = [];
const capture = (service: string) =>
  createLogger(service, "debug", {}, (line) => lines.push(JSON.parse(line)));
const errors = () => lines.filter((l) => l.severity === "ERROR");

const auth = createAuth({ config, db: t.db, nextjs: false, logger: capture("auth") });
const mcpApp = createMcpApp({ config, db: t.db, logger: capture("mcp"), search: null });
const verifier = createTokenVerifier({
  db: t.db,
  issuer: WEB,
  resource: `${MCP}/mcp`,
  apiKeyPepper: config.auth.apiKeyPepper,
});

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
const payload = b64(JSON.stringify({ sub: "u", azp: "c", iat: 1, exp: 9_999_999_999 }));

/** Malformed bearer tokens, each with what is wrong with it. */
const malformed: Array<[string, string]> = [
  ["header is null", "bnVsbA.e30.x"],
  ["header is null, real-looking payload", `${b64("null")}.${payload}.c2ln`],
  ["header is an array", `${b64("[]")}.e30.x`],
  ["header is a string", `${b64('"x"')}.e30.x`],
  ["header is a number", `${b64("123")}.e30.x`],
  ["header is true", `${b64("true")}.e30.x`],
  ["kid is an object", `${b64('{"alg":"EdDSA","kid":{}}')}.e30.x`],
  ["kid is a number", `${b64('{"alg":"EdDSA","kid":7}')}.${payload}.c2ln`],
  ["header is not base64url JSON", "abc.e30.x"],
  ["header has characters outside base64url", "%%%.e30.x"],
  ["empty header", ".e30.x"],
  ["two parts", `${b64('{"alg":"EdDSA"}')}.e30`],
  ["one part", b64('{"alg":"EdDSA"}')],
  ["four parts", `${b64('{"alg":"EdDSA"}')}.e30.x.y`],
  ["huge header", `${b64(JSON.stringify({ alg: "EdDSA", pad: "x".repeat(200_000) }))}.e30.x`],
  ["huge kid", `${b64(JSON.stringify({ alg: "EdDSA", kid: "k".repeat(50_000) }))}.e30.x`],
  ["unterminated JSON header", `${b64('{"alg":')}.e30.x`],
];

let clientId: string;

beforeEach(async () => {
  lines.length = 0;
  if (clientId) return;
  const res = await auth.handler(
    new Request(`${WEB}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "malformed-token test",
        redirect_uris: ["http://127.0.0.1:8765/callback"],
        token_endpoint_auth_method: "none",
      }),
    }),
  );
  expect(res.status).toBe(201);
  clientId = ((await res.json()) as { client_id: string }).client_id;
  lines.length = 0;
});

describe("malformed bearer tokens (I-1)", () => {
  it.each(malformed)("MCP endpoint: %s -> 401 invalid_token", async (_what, token) => {
    const res = await mcpApp.fetch(
      new Request(`${MCP}/mcp`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
    expect(errors()).toEqual([]);
  });

  it.each(malformed)("verifier: %s -> InvalidTokenError / null", async (_what, token) => {
    await expect(verifier.verifyAccessToken(token)).rejects.toBeInstanceOf(InvalidTokenError);
    await expect(verifier.verifyBearer(token)).rejects.toBeInstanceOf(InvalidTokenError);
    await expect(verifier.inspectAccessToken(token)).resolves.toBeNull();
  });

  it.each(malformed)("revocation endpoint: %s -> 200", async (_what, token) => {
    for (const hint of [undefined, "access_token", "refresh_token"]) {
      const res = await auth.handler(
        new Request(`${WEB}/api/auth/oauth2/revoke`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token,
            client_id: clientId,
            ...(hint ? { token_type_hint: hint } : {}),
          }),
        }),
      );
      expect(res.status, hint).toBe(200);
    }
    expect(errors()).toEqual([]);
  });
});
