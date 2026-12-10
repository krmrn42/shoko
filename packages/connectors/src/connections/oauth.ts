import { ConnectorError } from "../errors";
import { HttpClient, readJson, type HttpDeps } from "../http";
import { OAuthFlowError, type ConnectionProvider, type TokenSet } from "./provider";

/**
 * The provider-independent half of the connection flow (D25, issue #30): the authorization
 * request, the code exchange, refresh and revocation, as RFC 6749, 7636 and 7009 define
 * them. Used by web (authorization URL, exchange) and by the worker (refresh, revoke).
 *
 * Nothing here logs, and no error carries a response body: token endpoints echo codes and
 * tokens in their errors.
 */

/** The authorization request for `provider`: fixed client, scopes and redirect URI. */
export function authorizationUrl(
  provider: ConnectionProvider,
  input: { redirectUri: string; state: string; codeChallenge: string | null },
): string {
  const url = new URL(provider.authorizeUrl);
  for (const [key, value] of Object.entries(provider.authorizeParams ?? {})) {
    url.searchParams.set(key, value);
  }
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", provider.client.id);
  url.searchParams.set("redirect_uri", input.redirectUri);
  if (provider.scopes.length > 0) url.searchParams.set("scope", provider.scopes.join(" "));
  url.searchParams.set("state", input.state);
  if (provider.pkce) {
    if (!input.codeChallenge) throw new Error(`${provider.id} needs a PKCE challenge`);
    url.searchParams.set("code_challenge", input.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  return url.href;
}

/**
 * The bounds of one call to a token or revoke endpoint (issue #47, item 2). The worker
 * makes these calls holding the connection's lock in an open transaction (so a rotated
 * refresh token is stored before anyone can use the old one), which keeps one pooled
 * database connection, and makes web's callback for that connection wait, for as long as
 * the call lasts. Two attempts of at most 5 s, with at most 2 s between them (a backoff, or
 * a shorter Retry-After), hold it at most `TOKEN_CALL_MAX_MS` (12 s) per call. A refresh
 * is one call; a removal's revocation is two (refresh token, then access token), 24 s. A
 * call that runs out is "try again" and changes no state; a lost refresh answer is retried
 * by the tick within the provider's reuse window.
 */
export const TOKEN_CALL = Object.freeze({ attempts: 2, timeoutMs: 5_000, maxWaitMs: 2_000 });
export const TOKEN_CALL_MAX_MS =
  TOKEN_CALL.attempts * TOKEN_CALL.timeoutMs + (TOKEN_CALL.attempts - 1) * TOKEN_CALL.maxWaitMs;

function client(provider: ConnectionProvider, deps: HttpDeps) {
  return new HttpClient({
    ...deps,
    service: provider.label,
    headers: { accept: "application/json", "user-agent": "Shoko (stillshoko.com)" },
    maxRetries: TOKEN_CALL.attempts - 1,
    maxWaitMs: TOKEN_CALL.maxWaitMs,
    timeoutMs: TOKEN_CALL.timeoutMs,
  });
}

/** A form-encoded request to a token or revoke endpoint, with the client's credentials. */
async function post(
  provider: ConnectionProvider,
  url: string,
  fields: Record<string, string>,
  deps: HttpDeps,
): Promise<Response> {
  const body = new URLSearchParams(fields);
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
  };
  if (provider.clientAuth === "basic") {
    // As every provider in kb/research/connections-oauth.md documents it: the pair as is.
    const pair = `${provider.client.id}:${provider.client.secret}`;
    headers.authorization = `Basic ${Buffer.from(pair).toString("base64")}`;
  } else {
    body.set("client_id", provider.client.id);
    body.set("client_secret", provider.client.secret);
  }
  try {
    return await client(provider, deps).request(url, {
      method: "POST",
      headers,
      body: body.toString(),
    });
  } catch (error) {
    // Network failure or a long rate limit after retries: never the grant's fault.
    if (error instanceof ConnectorError) throw new OAuthFlowError("unavailable", error.kind);
    throw error;
  }
}

interface TokenResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  refresh_token_expires_in?: unknown;
  refresh_expires_in?: unknown;
  scope?: unknown;
  token_type?: unknown;
  error?: unknown;
}

const seconds = (value: unknown): number | null => {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n * 1000) : null;
};

async function tokenRequest(
  provider: ConnectionProvider,
  kind: "exchange" | "refresh",
  fields: Record<string, string>,
  deps: HttpDeps,
): Promise<TokenSet> {
  const res = await post(provider, provider.tokenUrl, fields, deps);
  const body = (await readJson<TokenResponse>(res)) ?? {};
  if (!res.ok) {
    const detail = `${kind} ${res.status}`;
    if (res.status >= 500 || res.status === 429) throw new OAuthFlowError("unavailable", detail);
    if (body.error === "invalid_grant") {
      throw new OAuthFlowError(kind === "refresh" ? "invalid_grant" : "exchange_failed", detail);
    }
    if (body.error === "invalid_client" || body.error === "unauthorized_client") {
      throw new OAuthFlowError("client_refused", detail);
    }
    throw new OAuthFlowError(kind === "refresh" ? "unavailable" : "exchange_failed", detail);
  }
  if (typeof body.access_token !== "string" || !body.access_token) {
    throw new OAuthFlowError(
      kind === "refresh" ? "unavailable" : "exchange_failed",
      `${kind} without access_token`,
    );
  }
  if (typeof body.token_type === "string" && body.token_type.toLowerCase() !== "bearer") {
    throw new OAuthFlowError("exchange_failed", `${kind} token_type`);
  }
  return {
    accessToken: body.access_token,
    refreshToken:
      typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : null,
    expiresInMs: seconds(body.expires_in),
    refreshExpiresInMs: seconds(body.refresh_token_expires_in ?? body.refresh_expires_in),
    scopes: grantedScopes(body.scope),
  };
}

/**
 * The `scope` of a token response: a space-separated string (RFC 6749), or a list of
 * strings, which some providers send (Linear for applications created before 2023-12-01).
 * Null only when the field is absent ("as requested", RFC 6749 section 5.1). Any other
 * shape is not an answer Shoko can check, so it reads as a scope Shoko never asked for and
 * the grant is refused (issue #35): a list must never pass for "as requested".
 */
function grantedScopes(scope: unknown): string[] | null {
  if (scope === undefined || scope === null) return null;
  if (typeof scope === "string") return scope.split(/[\s,]+/).filter(Boolean);
  if (Array.isArray(scope) && scope.every((s) => typeof s === "string")) {
    return scope.flatMap((s: string) => s.split(/[\s,]+/)).filter(Boolean);
  }
  return ["(unreadable scope)"];
}

/** Exchange the authorization code (with the PKCE verifier where the provider has PKCE). */
export function exchangeAuthorizationCode(
  provider: ConnectionProvider,
  input: { code: string; redirectUri: string; codeVerifier: string | null },
  deps: HttpDeps = {},
): Promise<TokenSet> {
  return tokenRequest(
    provider,
    "exchange",
    {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      ...(provider.pkce && input.codeVerifier ? { code_verifier: input.codeVerifier } : {}),
    },
    deps,
  );
}

/**
 * Exchange a refresh token. `invalid_grant` means the grant is gone (or the token was
 * rotated out longer ago than the provider's reuse window); `unavailable` and
 * `client_refused` say nothing about the grant, so the same refresh token is tried again
 * later.
 */
export function refreshAccessToken(
  provider: ConnectionProvider,
  refreshToken: string,
  deps: HttpDeps = {},
): Promise<TokenSet> {
  return tokenRequest(
    provider,
    "refresh",
    { grant_type: "refresh_token", refresh_token: refreshToken },
    deps,
  );
}

/**
 * The grant's scopes must be exactly the provider's fixed read-only set: nothing more
 * (Shoko must not hold write access it never asked for) and nothing less. A response
 * without `scope` means "as requested" (RFC 6749 section 5.1).
 */
export function assertGrantedScopes(provider: ConnectionProvider, granted: string[] | null): void {
  if (granted === null) return;
  const wanted = new Set(provider.scopes);
  const got = new Set(granted);
  if (got.size !== wanted.size || [...got].some((s) => !wanted.has(s))) {
    throw new OAuthFlowError("scope_mismatch");
  }
}

export type RevokeOutcome =
  /** The provider confirmed (or has no revoke endpoint: nothing to do). */
  | "revoked"
  | "not_supported"
  /** The provider could not be reached or failed: worth another attempt. */
  | "retry"
  /** The provider refused: another attempt would not help. */
  | "failed";

/** RFC 7009: revoke one token. Never throws for a provider failure. */
export async function revokeToken(
  provider: ConnectionProvider,
  token: string,
  hint: "access_token" | "refresh_token",
  deps: HttpDeps = {},
): Promise<RevokeOutcome> {
  if (!provider.revokeUrl) return "not_supported";
  let res: Response;
  try {
    res = await post(provider, provider.revokeUrl, { token, token_type_hint: hint }, deps);
  } catch (error) {
    if (error instanceof OAuthFlowError) return "retry";
    throw error;
  }
  await res.body?.cancel();
  if (res.ok) return "revoked";
  return res.status >= 500 || res.status === 429 ? "retry" : "failed";
}

/**
 * A GET of the provider's API with a token, for a descriptor's `identity` and `resources`:
 * 401 means the token was refused; anything else that is not 2xx (403 and 429 included)
 * is the provider failing or limiting, and says nothing about the grant.
 */
export async function providerGet<T>(
  service: string,
  url: string,
  accessToken: string,
  deps: HttpDeps = {},
): Promise<T> {
  let res: Response;
  try {
    res = await new HttpClient({
      ...deps,
      service,
      headers: {
        accept: "application/json",
        "user-agent": "Shoko (stillshoko.com)",
        authorization: `Bearer ${accessToken}`,
      },
      // The same bounds as the token calls: connecting and a sync's access check wait on it.
      maxRetries: TOKEN_CALL.attempts - 1,
      maxWaitMs: TOKEN_CALL.maxWaitMs,
      timeoutMs: TOKEN_CALL.timeoutMs,
    }).request(url);
  } catch (error) {
    if (error instanceof ConnectorError) throw new OAuthFlowError("unavailable", error.kind);
    throw error;
  }
  // Only 401 says "this token is not accepted". A 403 is a permission or a rate limit at
  // real providers, and must never be read as a withdrawn grant.
  if (res.status === 401) {
    await res.body?.cancel();
    throw new OAuthFlowError("token_refused", "api 401");
  }
  const body = res.ok ? await readJson<T>(res) : undefined;
  if (body === undefined) {
    if (!res.ok) await res.body?.cancel();
    throw new OAuthFlowError("unavailable", `api ${res.status}`);
  }
  return body;
}

/**
 * A GraphQL query of the provider's API with a token (Linear), for a descriptor's
 * `identity` and `resources`. The same rule as `providerGet`: only a refusal of the token
 * reads as `token_refused`, here a 401 or a GraphQL error whose code is
 * `AUTHENTICATION_ERROR` (Linear answers a token it does not accept that way, and it is
 * the provider's own word about the token, like a 401). A 403, a 429, a 5xx, a forbidden
 * field, an answer without `data`: `unavailable`, which says nothing about the grant.
 */
export async function providerGraphql<T>(
  service: string,
  url: string,
  accessToken: string,
  query: string,
  variables: Record<string, unknown>,
  deps: HttpDeps = {},
): Promise<T> {
  let res: Response;
  try {
    res = await new HttpClient({
      ...deps,
      service,
      headers: {
        accept: "application/json",
        "user-agent": "Shoko (stillshoko.com)",
        authorization: `Bearer ${accessToken}`,
      },
      // The same bounds as the token calls: connecting and a sync's access check wait on it.
      maxRetries: TOKEN_CALL.attempts - 1,
      maxWaitMs: TOKEN_CALL.maxWaitMs,
      timeoutMs: TOKEN_CALL.timeoutMs,
    }).request(url, { method: "POST", body: { query, variables } });
  } catch (error) {
    if (error instanceof ConnectorError) throw new OAuthFlowError("unavailable", error.kind);
    throw error;
  }
  const body = await readJson<{
    data?: T | null;
    errors?: Array<{ extensions?: { code?: unknown } }>;
  }>(res);
  const refused = (body?.errors ?? []).some((e) => e.extensions?.code === "AUTHENTICATION_ERROR");
  if (res.status === 401 || refused) throw new OAuthFlowError("token_refused", `api ${res.status}`);
  if (!res.ok || !body?.data) throw new OAuthFlowError("unavailable", `api ${res.status}`);
  return body.data;
}
