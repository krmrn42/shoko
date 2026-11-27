/**
 * The end-to-end connect flow an MCP client performs, scripted over HTTP:
 *
 *   401 challenge -> PRM -> AS metadata -> DCR -> sign-up -> authorize (PKCE, resource)
 *   -> consent -> code -> token -> MCP list_libraries -> refresh rotation
 *
 * `http` is any fetch-shaped function, so the same steps run in-process in vitest
 * (oauth-flow.test.ts) and against live servers (scripts/e2e-live.ts).
 */
import { createHash, randomBytes } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

export type Http = (url: string, init?: RequestInit) => Promise<Response>;

export interface FlowOptions {
  http: Http;
  webUrl: string;
  mcpUrl: string;
  /** Redirect URI registered for the test client (never actually called). */
  redirectUri?: string;
  /**
   * Make `email` verified, as its owner would by opening the link the web app emailed
   * (security review N1: an unverified account cannot sign in). Tests read the link from an
   * email sink (`emailSink()`); the local e2e script from the web app's console log.
   * `signUpCookie` is what the sign-up answer set: the link verifies with the sign-up's
   * password only in the browser that signed up (third security review, F1).
   */
  verifyEmail: (email: string, signUpCookie: string) => Promise<void>;
  log?: (step: string, detail?: unknown) => void;
  /**
   * The sign-up address for a random label. Defaults to `flow-<label>@example.test`, which is
   * fine where no email leaves the process; against a real deployment pass an address that
   * accepts mail without reaching a person (e2e:live uses Resend's `delivered+…@resend.dev`).
   */
  email?: (label: string) => string;
}

/**
 * Collects the emails the web app sends (pass `sendEmail` to createAuth) and opens the
 * newest verification link sent to an address, as its owner would.
 */
export function emailSink() {
  const outbox: Array<{ to: string; subject: string; text: string }> = [];
  return {
    outbox,
    sendEmail: async (message: { to: string; subject: string; text: string }) => {
      outbox.push(message);
    },
    verifier: (http: Http) => async (email: string, signUpCookie: string) => {
      const link = outbox
        .filter((m) => m.to === email)
        .flatMap((m) => m.text.match(/https?:\/\/\S+\/verify-email\S+/g) ?? [])
        .pop();
      assert(link, `no verification email to ${email}`);
      const res = await http(link, { redirect: "manual", headers: { Cookie: signUpCookie } });
      assert(res.status < 400, `verify-email ${res.status}`);
      assert(
        res.headers.getSetCookie().some((c) => c.includes("session_token")),
        `verify-email did not sign in (went to ${res.headers.get("location")})`,
      );
    },
  };
}

export class CookieJar {
  private cookies = new Map<string, string>();
  store(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const eq = pair!.indexOf("=");
      const name = pair!.slice(0, eq).trim();
      const value = pair!.slice(eq + 1).trim();
      if (value === "" || /max-age=0/i.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  /** Add the cookies of a Cookie header (`a=1; b=2`). */
  add(header: string) {
    for (const pair of header.split(";")) {
      const eq = pair.indexOf("=");
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`flow assertion failed: ${message}`);
}

async function json<T = Record<string, unknown>>(res: Response, what: string): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${what}: expected JSON, got ${res.status}: ${text.slice(0, 300)}`);
  }
}

export function decodeJwt(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"));
}

export function parseChallenge(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of (header ?? "").matchAll(/(\w+)="([^"]*)"/g)) out[m[1]!] = m[2]!;
  return out;
}

/**
 * Call an MCP tool with the official v2 client. `modern` pins the 2026-07-28 revision
 * (server/discover, per-request envelope); `legacy` is the SDK default 2025 handshake.
 */
export async function callTool(
  http: Http,
  mcpUrl: string,
  bearer: string,
  name: string,
  args: Record<string, unknown> = {},
  era: "modern" | "legacy" = "modern",
) {
  const transport = new StreamableHTTPClientTransport(new URL(`${mcpUrl}/mcp`), {
    fetch: (url, init) => http(String(url), init),
    requestInit: { headers: { Authorization: `Bearer ${bearer}` } },
  });
  const client = new Client(
    { name: "shoko-flow-test", version: "0.0.0" },
    era === "modern" ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : {},
  );
  await client.connect(transport);
  try {
    const tools = await client.listTools();
    const result = await client.callTool({ name, arguments: args });
    return { tools: tools.tools, result };
  } finally {
    await client.close();
  }
}

/** A 2025-era client: `initialize` then `tools/call`, no per-request envelope, stateless. */
export async function legacyCallTool(http: Http, mcpUrl: string, bearer: string, name: string) {
  const headers = {
    Authorization: `Bearer ${bearer}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  const init = await http(`${mcpUrl}/mcp`, {
    method: "POST",
    headers,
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
  const initBody = await readRpc(init);
  const call = await http(`${mcpUrl}/mcp`, {
    method: "POST",
    headers: { ...headers, "MCP-Protocol-Version": "2025-06-18" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name, arguments: {} },
    }),
  });
  return {
    initStatus: init.status,
    init: initBody,
    callStatus: call.status,
    call: await readRpc(call),
  };
}

/** Read a JSON-RPC response that may come back as JSON or as a one-event SSE stream. */
async function readRpc(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const data = text
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .pop();
    return JSON.parse(data ?? "{}");
  }
  return JSON.parse(text);
}

export async function runOAuthFlow(opts: FlowOptions) {
  const { http, webUrl, mcpUrl } = opts;
  const log = opts.log ?? (() => undefined);
  const redirectUri = opts.redirectUri ?? "http://127.0.0.1:8765/callback";
  const jar = new CookieJar();

  // 1. Unauthenticated call: 401 with resource metadata.
  const unauth = await http(`${mcpUrl}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  const wwwAuthenticate = unauth.headers.get("www-authenticate");
  assert(unauth.status === 401, `POST /mcp without token returned ${unauth.status}`);
  const challenge = parseChallenge(wwwAuthenticate);
  assert(
    challenge.resource_metadata === `${mcpUrl}/.well-known/oauth-protected-resource/mcp`,
    "resource_metadata",
  );
  assert(challenge.scope === "libraries:read", "challenge scope");
  log("401 challenge", wwwAuthenticate);

  // 2. Protected resource metadata.
  const prm = await json<{
    resource: string;
    authorization_servers: string[];
    scopes_supported: string[];
  }>(await http(challenge.resource_metadata!), "PRM");
  assert(prm.resource === `${mcpUrl}/mcp`, "PRM resource");
  assert(prm.authorization_servers[0] === webUrl, "PRM authorization server");
  assert(!prm.scopes_supported.includes("offline_access"), "PRM must not list offline_access");
  log("PRM", prm);

  // 3. Authorization server metadata at the root of the issuer.
  const as = await json<Record<string, unknown>>(
    await http(`${prm.authorization_servers[0]}/.well-known/oauth-authorization-server`),
    "AS metadata",
  );
  assert(as.issuer === webUrl, "AS issuer");
  assert((as.code_challenge_methods_supported as string[]).includes("S256"), "S256");
  assert(as.client_id_metadata_document_supported === true, "CIMD supported");
  assert(
    (as.token_endpoint_auth_methods_supported as string[]).includes("none"),
    "auth method none",
  );
  assert(as.authorization_response_iss_parameter_supported === true, "iss parameter");
  assert((as.scopes_supported as string[]).includes("offline_access"), "offline_access on AS");
  assert(typeof as.registration_endpoint === "string", "registration endpoint");
  const oidc = await json<Record<string, unknown>>(
    await http(`${webUrl}/.well-known/openid-configuration`),
    "OIDC discovery",
  );
  assert((oidc.code_challenge_methods_supported as string[]).includes("S256"), "OIDC S256");
  log("AS metadata", { issuer: as.issuer });

  // 4. Dynamic client registration (the Cursor path).
  const reg = await http(as.registration_endpoint as string, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Shoko flow test",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  const client = await json<{ client_id: string }>(reg, "DCR");
  assert(
    reg.status === 200 || reg.status === 201,
    `DCR status ${reg.status}: ${JSON.stringify(client)}`,
  );
  log("DCR", client);

  // 5. A human signs up (gets a personal organization).
  const label = randomBytes(4).toString("hex");
  const email = opts.email ? opts.email(label) : `flow-${label}@example.test`;
  const signUp = await http(`${webUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: webUrl },
    body: JSON.stringify({ name: "Flow Test", email, password: "flow-test-password-1" }),
  });
  assert(signUp.ok, `sign-up ${signUp.status}: ${await signUp.clone().text()}`);
  // The sign-up answer says nothing about the account (it is the same for every address);
  // who signed up is read from the session below.
  // Sign-up does not sign in (security review H2/L3), and an unverified account has no
  // session at all (N1): verify first, from this browser (its sign-up cookie, F1), then sign in.
  const signUpJar = new CookieJar();
  signUpJar.store(signUp);
  await opts.verifyEmail(email, signUpJar.header());
  const signIn = await http(`${webUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: webUrl },
    body: JSON.stringify({ email, password: "flow-test-password-1" }),
  });
  assert(signIn.ok, `sign-in ${signIn.status}: ${await signIn.clone().text()}`);
  jar.store(signIn);
  const session = await json<{
    session: { activeOrganizationId: string | null };
    user: { id: string };
  }>(
    await http(`${webUrl}/api/auth/get-session`, { headers: { Cookie: jar.header() } }),
    "session",
  );
  const user = session.user;
  const organizationId = session.session.activeOrganizationId;
  assert(organizationId, "personal organization is active after sign-up");
  log("signed up", { email, organizationId });

  // 6. Authorization request with PKCE and resource. Missing resource is refused first.
  const verifier = randomBytes(32).toString("base64url");
  const challengeS256 = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(8).toString("hex");
  const authorize = new URL(as.authorization_endpoint as string);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: redirectUri,
    scope: "openid offline_access libraries:read",
    state,
    code_challenge: challengeS256,
    code_challenge_method: "S256",
  }).toString();
  const noResource = await http(authorize.toString(), {
    headers: { Cookie: jar.header() },
    redirect: "manual",
  });
  assert(noResource.status === 400, `authorize without resource returned ${noResource.status}`);
  assert((await noResource.text()).includes("invalid_target"), "invalid_target error");

  authorize.searchParams.set("resource", `${mcpUrl}/mcp`);
  // Behave like a browser navigation (Better Auth answers fetch-mode requests with JSON).
  const authz = await http(authorize.toString(), {
    headers: {
      Cookie: jar.header(),
      Accept: "text/html",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Dest": "document",
    },
    redirect: "manual",
  });
  const consentLocation =
    authz.status === 302
      ? authz.headers.get("location")
      : ((await authz.json().catch(() => ({}))) as { url?: string }).url;
  assert(consentLocation, `authorize returned ${authz.status} without a redirect`);
  const consentUrl = new URL(consentLocation, webUrl);
  assert(
    consentUrl.pathname === "/consent",
    `expected consent redirect, got ${consentUrl.pathname}`,
  );
  log("authorize -> consent", consentUrl.pathname);

  // Allow names the organization the consent page shows: the session's active one.
  const shown = (
    (await (
      await http(`${webUrl}/api/auth/get-session`, { headers: { Cookie: jar.header() } })
    ).json()) as { session: { activeOrganizationId: string } }
  ).session.activeOrganizationId;
  // 7. The user clicks Allow on the consent page.
  const consent = await http(`${webUrl}/api/auth/oauth2/consent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: webUrl,
      Cookie: jar.header(),
      "x-shoko-organization": shown,
    },
    body: JSON.stringify({ accept: true, oauth_query: consentUrl.search.slice(1) }),
  });
  const consentBody = await json<{ url: string }>(consent, "consent");
  const callback = new URL(consentBody.url);
  assert(callback.origin + callback.pathname === redirectUri, "redirect to registered URI");
  assert(callback.searchParams.get("state") === state, "state round-trips");
  assert(callback.searchParams.get("iss") === webUrl, "iss in authorization response");
  const code = callback.searchParams.get("code");
  assert(code, "authorization code");
  log("consent -> code");

  // 8. Token exchange (form-encoded, public client, PKCE verifier, resource).
  const tokenRes = await http(as.token_endpoint as string, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: client.client_id,
      code_verifier: verifier,
      resource: `${mcpUrl}/mcp`,
    }),
  });
  const tokens = await json<{ access_token: string; refresh_token?: string; token_type: string }>(
    tokenRes,
    "token",
  );
  assert(tokenRes.ok, `token ${tokenRes.status}: ${JSON.stringify(tokens)}`);
  assert(tokens.refresh_token, "refresh token issued for offline_access");
  const claims = decodeJwt(tokens.access_token);
  const aud = ([] as unknown[]).concat(claims.aud);
  assert(aud.includes(`${mcpUrl}/mcp`), `access token audience ${JSON.stringify(claims.aud)}`);
  assert(claims.iss === webUrl, "access token issuer");
  assert(claims.org === organizationId, "org claim is the active organization");
  log("token", { aud: claims.aud, scope: claims.scope, org: claims.org });

  // 9. Refresh rotation.
  const refreshRes = await http(as.token_endpoint as string, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: client.client_id,
      resource: `${mcpUrl}/mcp`,
    }),
  });
  const refreshed = await json<{ access_token: string; refresh_token: string }>(
    refreshRes,
    "refresh",
  );
  assert(refreshRes.ok, `refresh ${refreshRes.status}: ${JSON.stringify(refreshed)}`);
  assert(
    refreshed.refresh_token && refreshed.refresh_token !== tokens.refresh_token,
    "refresh token rotated",
  );
  assert(
    decodeJwt(refreshed.access_token).org === organizationId,
    "refreshed token keeps org claim",
  );
  log("refresh rotated");

  return {
    clientId: client.client_id,
    email,
    userId: user.id,
    organizationId,
    accessToken: tokens.access_token,
    refreshedAccessToken: refreshed.access_token,
    /** The first refresh token, already rotated (revoked) by the refresh above. */
    rotatedRefreshToken: tokens.refresh_token,
    /** The live refresh token after rotation. */
    refreshToken: refreshed.refresh_token,
    tokenEndpoint: as.token_endpoint as string,
    revocationEndpoint: as.revocation_endpoint as string | undefined,
    cookie: jar.header(),
    wwwAuthenticate,
  };
}
