/**
 * Issue #295 (D10): open client registration stores a client only when every return address
 * is loopback `http`, a private-use scheme, or one of the vendor callbacks on the list.
 * Before, anyone could register any `https` address, next to a loopback one too (path A of
 * #145): `POST /oauth2/register` answered 201 to `https://evil.example/cb`.
 *
 * Through Better Auth's real endpoint, against Postgres; with and without a session, since
 * a registration is anonymous either way (#146).
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { parseConfig } from "@shoko/config";
import { schema } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { createAuth } from "../src/server";
import {
  refusedRegistrationRedirect,
  registrationRedirectAllowed,
  VENDOR_CALLBACKS,
} from "../src/registration-redirects";

const WEB = "http://web.test";
const t = await setupTestDatabase();
afterAll(() => t.close());
await t.truncateAll();
const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0295",
  WORKER_SHARED_SECRET: "test-worker-secret-0295",
  WEB_PUBLIC_URL: WEB,
  MCP_PUBLIC_URL: "http://localhost:3993",
});
const outbox: Array<{ to: string; text: string }> = [];
const auth = createAuth({
  config,
  db: t.db,
  nextjs: false,
  sendEmail: async (message) => void outbox.push(message),
});

const cookiesOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

/** Sign up and open the emailed link, which signs in; the session's cookie. */
async function signedInCookie(): Promise<string> {
  const email = `registrant-${randomBytes(4).toString("hex")}@example.test`;
  const signedUp = await auth.handler(
    new Request(`${WEB}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB },
      body: JSON.stringify({ name: "Registrant", email, password: "a-long-test-password" }),
    }),
  );
  expect(signedUp.ok).toBe(true);
  const link = outbox
    .filter((m) => m.to === email)
    .flatMap((m) => m.text.match(/https?:\/\/\S+\/verify-email\S+/g) ?? [])
    .pop()!;
  const verified = await auth.handler(
    new Request(link, { redirect: "manual", headers: { cookie: cookiesOf(signedUp) } }),
  );
  const cookie = cookiesOf(verified);
  expect(cookie).toContain("session_token");
  return cookie;
}

let sessionCookie: string;
beforeAll(async () => {
  sessionCookie = await signedInCookie();
});

/** A registration body of the shape the MCP clients send. */
const bodyWith = (redirectUris: unknown): Record<string, unknown> => ({
  client_name: "Some MCP client",
  redirect_uris: redirectUris,
  token_endpoint_auth_method: "none",
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
});

async function register(body: Record<string, unknown>, cookie?: string): Promise<Response> {
  return auth.handler(
    new Request(`${WEB}/api/auth/oauth2/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

async function clientCount(): Promise<number> {
  const [row] = await t.db.select({ n: sql<number>`count(*)::int` }).from(schema.oauthClients);
  return row!.n;
}

const SESSIONS = [
  ["without a session", () => undefined],
  ["with a session", () => sessionCookie],
] as const;

/** Refused: 400 `invalid_redirect_uri`, the way out named, and nothing stored. */
async function expectRefused(body: Record<string, unknown>, cookie: string | undefined) {
  const before = await clientCount();
  const res = await register(body, cookie);
  expect(res.status).toBe(400);
  const answer = (await res.json()) as { error: string; error_description: string };
  expect(answer.error).toBe("invalid_redirect_uri");
  expect(answer.error_description).toContain("127.0.0.1");
  expect(answer.error_description).toContain("API key");
  expect(answer.error_description).toContain(`${WEB}/docs/connect/other`);
  expect(await clientCount()).toBe(before);
  return answer;
}

/** Accepted: 201, and every address stored exactly as sent. */
async function expectAccepted(body: Record<string, unknown>, cookie: string | undefined) {
  const res = await register(body, cookie);
  const answer = (await res.json()) as { client_id?: string; redirect_uris?: string[] };
  expect(res.status, JSON.stringify(answer)).toBe(201);
  expect(answer.redirect_uris).toEqual(body.redirect_uris);
  const [row] = await t.db
    .select()
    .from(schema.oauthClients)
    .where(eq(schema.oauthClients.clientId, answer.client_id!));
  expect(row!.redirectUris).toEqual(body.redirect_uris);
}

const LOOPBACK = "http://127.0.0.1:8765/callback";
const CURSOR_HTTPS = "https://www.cursor.com/agents/mcp/oauth/callback";

const REFUSED: [string, string[]][] = [
  ["https alone", ["https://evil.example/cb"]],
  ["https next to a loopback address (path A of #145)", ["https://evil.example/cb", LOOPBACK]],
  ["a listed address with another path", ["https://www.cursor.com/agents/mcp/oauth/other"]],
  ["a listed address with a query added", [`${CURSOR_HTTPS}?next=https://evil.example`]],
  ["a listed address over http", ["http://www.cursor.com/agents/mcp/oauth/callback"]],
  [
    "a host that only begins like a listed one",
    ["https://www.cursor.com.evil.example/agents/mcp/oauth/callback"],
  ],
  ["non-loopback http", ["http://evil.example/cb"]],
  ["non-loopback http next to a private-use scheme", ["com.example.app:/cb", "http://10.0.0.1/cb"]],
  ["https on a loopback host", ["https://127.0.0.1:8765/callback"]],
  ["a loopback-looking host with credentials", ["http://127.0.0.1@evil.example/cb"]],
  ["a loopback-looking host that is not one", ["http://localhost.evil.example/cb"]],
  ["an address with leading space", [` ${CURSOR_HTTPS}`]],
];

/** Cursor desktop and Cursor Agents: one registration, all three addresses (#297). */
const CURSOR_BODY = {
  client_name: "Cursor",
  redirect_uris: [
    "cursor://anysphere.cursor-mcp/oauth/callback",
    CURSOR_HTTPS,
    "http://localhost:8787/callback",
  ],
  token_endpoint_auth_method: "none",
};

/** VS Code's DCR fallback (`fetchDynamicRegistration`, #297). */
const VSCODE_BODY = {
  client_name: "Visual Studio Code",
  redirect_uris: [
    "https://insiders.vscode.dev/redirect",
    "https://vscode.dev/redirect",
    "http://127.0.0.1/",
    "http://127.0.0.1:33418/",
  ],
  application_type: "native",
  token_endpoint_auth_method: "none",
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
};

const ACCEPTED: [string, Record<string, unknown>][] = [
  ["loopback 127.0.0.1", bodyWith(["http://127.0.0.1:8765/callback"])],
  ["loopback [::1]", bodyWith(["http://[::1]:8765/callback"])],
  ["loopback localhost", bodyWith(["http://localhost:8765/callback"])],
  ["loopback with no port or path", bodyWith(["http://127.0.0.1"])],
  ["a reverse-domain private-use scheme", bodyWith(["com.example.app:/oauth/callback"])],
  ["Cursor's registration", CURSOR_BODY],
  ["VS Code's registration", VSCODE_BODY],
  ...[...VENDOR_CALLBACKS].map((uri): [string, Record<string, unknown>] => [
    `${uri} on its own`,
    bodyWith([uri]),
  ]),
];

for (const [sessionName, cookieOf] of SESSIONS) {
  describe(`open registration, ${sessionName}`, () => {
    it.each(REFUSED)("refuses %s", async (_name, uris) => {
      const answer = await expectRefused(bodyWith(uris), cookieOf());
      // It names the address it refused, so the client's author knows which one.
      expect(answer.error_description).toContain(uris.find((u) => !registrationRedirectAllowed(u)));
    });

    it.each(ACCEPTED)("accepts %s", async (_name, body) => {
      await expectAccepted(body, cookieOf());
    });
  });
}

describe("what the rule leaves to Better Auth", () => {
  it.each([
    ["a reserved scheme", ["javascript:alert(1)"]],
    ["a fragment on a loopback address", ["http://127.0.0.1:8765/cb#x"]],
    ["credentials on a loopback address", ["http://user@127.0.0.1:8765/cb"]],
  ])("%s is still refused, by Better Auth's own check", async (_name, uris) => {
    const before = await clientCount();
    const res = await register(bodyWith(uris));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_redirect_uri");
    expect(await clientCount()).toBe(before);
  });

  it.each([
    ["an entry that is not text", [42]],
    ["redirect_uris as text instead of a list", "https://evil.example/cb"],
  ])("%s stores nothing", async (_name, uris) => {
    const before = await clientCount();
    const res = await register(bodyWith(uris));
    expect(res.status).toBe(400);
    expect(await clientCount()).toBe(before);
  });
});

describe("refusedRegistrationRedirect", () => {
  it("names the first refused entry, or null", () => {
    expect(refusedRegistrationRedirect(null)).toBeNull();
    expect(refusedRegistrationRedirect("text")).toBeNull();
    expect(refusedRegistrationRedirect({})).toBeNull();
    expect(refusedRegistrationRedirect({ redirect_uris: [LOOPBACK, 7] })).toBeNull();
    expect(
      refusedRegistrationRedirect({ redirect_uris: [LOOPBACK, "https://a.example/", "x"] }),
    ).toBe("https://a.example/");
    expect(refusedRegistrationRedirect({ redirect_uris: "https://a.example/" })).toBe(
      "https://a.example/",
    );
  });

  it("matches the scheme and the loopback host whatever their case", () => {
    expect(registrationRedirectAllowed("HTTP://LOCALHOST:1/cb")).toBe(true);
    expect(registrationRedirectAllowed("HTTPS://evil.example/cb")).toBe(false);
    expect(registrationRedirectAllowed("HTTPS://claude.ai/api/mcp/auth_callback")).toBe(false);
    expect(registrationRedirectAllowed("no-scheme-here")).toBe(false);
  });
});
