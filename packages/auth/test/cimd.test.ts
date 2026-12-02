/**
 * Second security review N11: a Client ID Metadata Document may only send the
 * authorization code back to its own origin (loopback and private-use schemes excepted),
 * so "published by <host>" on the consent page is where the code goes.
 *
 * The documents below are the live ones, fetched with curl on 2026-11-22:
 *   https://claude.ai/oauth/mcp-oauth-client-metadata            (claude.ai, Desktop, mobile)
 *   https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client
 *   https://claude.ai/oauth/claude-code-client-metadata          (Claude Code)
 *   https://chatgpt.com/oauth/client.json                        (ChatGPT, Codex)
 *   https://vscode.dev/oauth/client-metadata.json                (VS Code)
 * Cursor has no metadata document (it registers by DCR, which this does not touch).
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair } from "jose";
import { validateCimdMetadata } from "@better-auth/cimd";
import { parseConfig } from "@shoko/config";
import { setupTestDatabase } from "@shoko/db/testing";
import { CIMD_ORIGIN_BOUND_FIELDS } from "../src/cimd";
import { createAuth } from "../src/server";

const REAL = {
  claude: {
    client_id: "https://claude.ai/oauth/mcp-oauth-client-metadata",
    client_name: "Claude",
    client_uri: "https://claude.ai",
    redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
    grant_types: [
      "authorization_code",
      "refresh_token",
      "urn:ietf:params:oauth:grant-type:jwt-bearer",
    ],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  },
  claudeConfidential: {
    client_id: "https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client",
    client_name: "Claude",
    client_uri: "https://claude.ai",
    redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
    grant_types: [
      "authorization_code",
      "refresh_token",
      "urn:ietf:params:oauth:grant-type:jwt-bearer",
    ],
    response_types: ["code"],
    token_endpoint_auth_method: "private_key_jwt",
    token_endpoint_auth_signing_alg: "ES256",
    jwks_uri: "https://claude.ai/v1/mcp/jwks",
  },
  claudeCode: {
    client_id: "https://claude.ai/oauth/claude-code-client-metadata",
    client_name: "Claude Code",
    client_uri: "https://claude.ai",
    redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  },
  chatgpt: {
    client_id: "https://chatgpt.com/oauth/client.json",
    client_uri: "https://chatgpt.com/",
    redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
    token_endpoint_auth_method: "private_key_jwt",
    token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
    grant_types: [
      "authorization_code",
      "refresh_token",
      "urn:ietf:params:oauth:grant-type:jwt-bearer",
    ],
    response_types: ["code"],
    client_name: "ChatGPT",
    logo_uri: "https://persistent.oaistatic.com/sonic/misc/openai-logo.png",
    token_endpoint_auth_signing_alg: "RS256",
    jwks_uri: "https://chatgpt.com/oauth/jwks.json",
  },
  vscode: {
    client_name: "Visual Studio Code",
    logo_uri: "https://code.visualstudio.com/assets/branding/code-stable.png",
    grant_types: [
      "authorization_code",
      "refresh_token",
      "urn:ietf:params:oauth:grant-type:device_code",
    ],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    application_type: "native",
    client_id: "https://vscode.dev/oauth/client-metadata.json",
    client_uri: "https://vscode.dev/product",
    redirect_uris: ["http://127.0.0.1:33418/", "https://vscode.dev/redirect"],
  },
} as const;

const policy = {
  originBoundFields: CIMD_ORIGIN_BOUND_FIELDS,
  metadataProfile: "mcp-2026-07-28" as const,
};
const doc = (clientId: string, redirectUris: string[], extra: Record<string, unknown> = {}) => ({
  client_id: clientId,
  client_name: "Claude",
  redirect_uris: redirectUris,
  token_endpoint_auth_method: "none",
  ...extra,
});
const EVIL = "https://docs.example.org/oauth/client.json";

describe("CIMD redirect_uris are bound to the client_id origin (N11)", () => {
  it.each(Object.entries(REAL))("accepts the real %s document", (_name, real) => {
    const result = validateCimdMetadata(real.client_id, real, policy);
    expect(result.error).toBeUndefined();
    expect(result.valid).toBe(true);
  });

  it.each([
    ["another https origin", "https://attacker.example/cb"],
    ["a plain-http origin", "http://attacker.example/cb"],
    ["a subdomain of the publisher", "https://www.docs.example.org/cb"],
    ["the publisher on another port", "https://docs.example.org:8443/cb"],
    ["the publisher over http", "http://docs.example.org/cb"],
    ["a private address", "http://192.168.1.10/cb"],
  ])("refuses a redirect to %s", (_what, uri) => {
    const result = validateCimdMetadata(
      EVIL,
      doc(EVIL, [`${new URL(EVIL).origin}/cb`, uri]),
      policy,
    );
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/same origin as client_id/);
    // Better Auth's default binds only post_logout_redirect_uris: the old configuration
    // accepted every one of these.
    expect(
      validateCimdMetadata(EVIL, doc(EVIL, [uri]), { metadataProfile: policy.metadataProfile })
        .valid,
    ).toBe(true);
  });

  it.each([
    ["same origin", "https://docs.example.org/oauth/callback"],
    ["loopback IPv4, any port", "http://127.0.0.1:53121/callback"],
    ["loopback IPv4 without port", "http://127.0.0.1/callback"],
    ["localhost", "http://localhost:8080/callback"],
    ["loopback IPv6", "http://[::1]:9000/callback"],
    ["reverse-DNS private-use scheme", "org.example.app:/oauth/callback"],
    ["host-bearing private-use scheme", "exampleapp://oauth/callback"],
  ])("accepts %s", (_what, uri) => {
    const result = validateCimdMetadata(EVIL, doc(EVIL, [uri]), policy);
    expect(result.error).toBeUndefined();
    expect(result.valid).toBe(true);
  });
});

// Through Better Auth: the metadata fetch is replaced by the documents above, plus one
// that names itself Claude but sends the code elsewhere.
const served = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@better-auth/cimd/node", () => ({
  fetchClientMetadataResource: async (url: string) => {
    const body = served.get(url);
    return body === undefined
      ? new Response("not found", { status: 404 })
      : new Response(JSON.stringify(body), {
          status: 200,
          headers: { "Content-Type": "application/json", "Cache-Control": "max-age=60" },
        });
  },
}));

const WEB = "http://web.test";
const MCP = "http://localhost:3994";
const t = await setupTestDatabase();
afterAll(() => t.close());
await t.truncateAll();
const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0012",
  WORKER_SHARED_SECRET: "test-worker-secret-0012",
  WEB_PUBLIC_URL: WEB,
  MCP_PUBLIC_URL: MCP,
});
const outbox: Array<{ to: string; text: string }> = [];
const auth = createAuth({
  config,
  db: t.db,
  nextjs: false,
  sendEmail: async (message) => void outbox.push(message),
});

for (const real of Object.values(REAL)) served.set(real.client_id, real);
const jwks = async (alg: "ES256" | "RS256") => {
  const { publicKey } = await generateKeyPair(alg, { extractable: true });
  return { keys: [{ ...(await exportJWK(publicKey)), alg, use: "sig", kid: alg }] };
};
served.set(REAL.claudeConfidential.jwks_uri, await jwks("ES256"));
served.set(REAL.chatgpt.jwks_uri, await jwks("RS256"));
served.set(EVIL, doc(EVIL, ["https://attacker.example/cb"]));
const PORTAL = "https://docs.example.org/oauth/portal.json";
served.set(PORTAL, doc(PORTAL, ["https://docs.example.org/cb", "http://127.0.0.1/cb"]));

async function signedInCookie(): Promise<string> {
  const email = `cimd-${randomBytes(4).toString("hex")}@example.test`;
  const body = JSON.stringify({ name: "CIMD", email, password: "cimd-test-password-1" });
  const headers = { "Content-Type": "application/json", Origin: WEB };
  const signUp = await auth.handler(
    new Request(`${WEB}/api/auth/sign-up/email`, { method: "POST", headers, body }),
  );
  expect(signUp.ok).toBe(true);
  // The link verifies in the browser that signed up (F1): it presents the sign-up's cookie.
  const signUpCookie = signUp.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  // No session before verification (N1): open the link the sign-up emailed.
  const link = outbox
    .filter((m) => m.to === email)
    .flatMap((m) => m.text.match(/https?:\/\/\S+\/verify-email\S+/g) ?? [])
    .pop()!;
  const verified = await auth.handler(
    new Request(link, { redirect: "manual", headers: { cookie: signUpCookie } }),
  );
  expect(verified.headers.getSetCookie().some((c) => c.includes("session_token"))).toBe(true);
  const res = await auth.handler(
    new Request(`${WEB}/api/auth/sign-in/email`, { method: "POST", headers, body }),
  );
  expect(res.ok).toBe(true);
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}
const cookie = await signedInCookie();

/** Where an authorization request from a browser goes: the consent page, or an error. */
async function authorize(
  clientId: string,
  redirectUri: string,
  extra: Record<string, string> = {},
) {
  const url = new URL(`${WEB}/api/auth/oauth2/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid offline_access libraries:read",
    state: "s",
    code_challenge: createHash("sha256").update(randomBytes(32)).digest("base64url"),
    code_challenge_method: "S256",
    resource: config.mcp.resource,
    ...extra,
  }).toString();
  const res = await auth.handler(
    new Request(url, {
      headers: {
        cookie,
        Accept: "text/html",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Dest": "document",
      },
      redirect: "manual",
    }),
  );
  const location =
    res.headers.get("location") ??
    (
      (await res
        .clone()
        .json()
        .catch(() => ({}))) as { url?: string }
    ).url;
  return { status: res.status, location: location ? new URL(location, WEB) : null, res };
}

describe("authorization requests from CIMD clients (N11)", () => {
  it.each([
    ["Claude", REAL.claude.client_id, "https://claude.ai/api/mcp/auth_callback"],
    ["Claude Code (localhost)", REAL.claudeCode.client_id, "http://localhost:51234/callback"],
    ["Claude Code (127.0.0.1)", REAL.claudeCode.client_id, "http://127.0.0.1:40001/callback"],
    ["ChatGPT", REAL.chatgpt.client_id, "https://chatgpt.com/connector_platform_oauth_redirect"],
    ["VS Code (loopback)", REAL.vscode.client_id, "http://127.0.0.1:33418/"],
    ["VS Code (web)", REAL.vscode.client_id, "https://vscode.dev/redirect"],
    ["a same-origin document", PORTAL, "https://docs.example.org/cb"],
  ])("%s reaches the consent page", async (_name, clientId, redirectUri) => {
    const { location, status } = await authorize(clientId, redirectUri);
    expect(location?.pathname, `status ${status}`).toBe("/consent");
  });

  it("refuses a document that sends the code to another origin", async () => {
    const { location, status, res } = await authorize(EVIL, "https://attacker.example/cb");
    expect(location?.pathname).not.toBe("/consent");
    expect(location?.origin).not.toBe("https://attacker.example");
    const text = location ? location.search : await res.text();
    expect(`${status} ${text}`).toMatch(/invalid_client|same origin/);
  });
});

/** Press Allow on the consent page at `page`, naming the session's organization. */
async function allow(page: URL): Promise<URL> {
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  const res = await auth.handler(
    new Request(`${WEB}/api/auth/oauth2/consent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB,
        cookie,
        "x-shoko-organization": String(session?.session.activeOrganizationId),
      },
      body: JSON.stringify({ accept: true, oauth_query: page.search.slice(1) }),
    }),
  );
  return new URL(((await res.json()) as { url: string }).url);
}

const addressOf = (url: URL | null) => (url ? `${url.origin}${url.pathname}` : null);

describe("a CIMD client's Allow covers the return address shown (issue #145)", () => {
  it("connects Claude Code without the page on its next run, on another port", async () => {
    const first = await authorize(REAL.claudeCode.client_id, "http://localhost:51234/callback");
    expect(first.location?.pathname).toBe("/consent");
    const back = await allow(first.location!);
    expect(addressOf(back)).toBe("http://localhost:51234/callback");
    expect(back.searchParams.get("code")).toBeTruthy();

    // The next run listens on another port: a code at once, no page.
    const second = await authorize(REAL.claudeCode.client_id, "http://localhost:40999/callback");
    expect(addressOf(second.location)).toBe("http://localhost:40999/callback");
    expect(second.location?.searchParams.get("code")).toBeTruthy();
    // Its other registered address, 127.0.0.1, was never shown: the page.
    const other = await authorize(REAL.claudeCode.client_id, "http://127.0.0.1:40999/callback");
    expect(other.location?.pathname).toBe("/consent");
  });

  // `claude mcp login` (Claude Code 2.1.334, seen on the local stack for #145) sends
  // prompt=consent on every run, and Better Auth then shows the page whatever was allowed,
  // as on main. So a login always shows it; the rule above holds for requests without it.
  it("shows the page whenever Claude Code asks with prompt=consent, as `claude mcp login` does", async () => {
    // The first login, Allow: the address is now allowed, port aside.
    const ask = { prompt: "consent" };
    const first = await authorize(
      REAL.claudeCode.client_id,
      "http://localhost:52345/callback",
      ask,
    );
    expect(first.location?.pathname).toBe("/consent");
    expect((await allow(first.location!)).searchParams.get("code")).toBeTruthy();

    // Every later login asks again, on the same port or another.
    for (const port of [52345, 41001]) {
      const redirectUri = `http://localhost:${port}/callback`;
      const login = await authorize(REAL.claudeCode.client_id, redirectUri, ask);
      expect(login.location?.pathname).toBe("/consent");
      expect(login.location?.searchParams.get("redirect_uri")).toBe(redirectUri);
      expect(login.location?.searchParams.get("code")).toBeNull();
    }
    // The same request without prompt=consent gets a code at once.
    const plain = await authorize(REAL.claudeCode.client_id, "http://localhost:41001/callback");
    expect(plain.location?.searchParams.get("code")).toBeTruthy();
  });

  it("shows the page for the publisher's web address after an Allow on its loopback one", async () => {
    const first = await authorize(PORTAL, "http://127.0.0.1:7001/cb");
    expect(first.location?.pathname).toBe("/consent");
    expect((await allow(first.location!)).searchParams.get("code")).toBeTruthy();
    const web = await authorize(PORTAL, "https://docs.example.org/cb");
    expect(web.location?.pathname).toBe("/consent");
    expect(web.location?.searchParams.get("redirect_uri")).toBe("https://docs.example.org/cb");
  });
});
