import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import {
  createLocalJWKSet,
  createRemoteJWKSet,
  errors as joseErrors,
  jwtVerify,
  type JWK,
  type JWTPayload,
} from "jose";
import { schema, type Database } from "@shoko/db";
import type { Principal } from "@shoko/access";
import { API_KEY_PREFIX, LIBRARIES_READ_SCOPE } from "./constants";
import { hashApiKey, isApiKeyFormat } from "./api-keys";

/**
 * Bearer verification for apps/mcp (research 3.2). No Better Auth instance and no HTTP
 * call to the web app: JWT signing keys are read from the `jwkss` table (public halves
 * only) and cached; API keys are HMAC-looked-up in `agent_api_keys`.
 */

export class InvalidTokenError extends Error {
  readonly code = "invalid_token";
  constructor(message = "The access token is invalid or expired") {
    super(message);
    this.name = "InvalidTokenError";
  }
}

export class InsufficientScopeError extends Error {
  readonly code = "insufficient_scope";
  constructor(readonly requiredScopes: string[]) {
    super(`Missing scope: ${requiredScopes.join(" ")}`);
    this.name = "InsufficientScopeError";
  }
}

export interface VerifiedCaller {
  principal: Principal;
  via: "oauth" | "api_key";
  /** OAuth client id (`azp`) for OAuth tokens; API key id for keys. */
  clientId: string;
  scopes: string[];
}

export interface TokenVerifierOptions {
  db: Database;
  /** Expected `iss`: the web public URL. */
  issuer: string;
  /** Expected audience: `<mcp public url>/mcp`. One trailing slash variant is accepted. */
  resource: string;
  apiKeyPepper: string;
  /** Optional: verify against a remote JWKS instead of the database. */
  jwksUrl?: string;
  /** How long database keys are cached. */
  keyCacheMs?: number;
  /** Better Auth's default grace period for rotated keys. */
  keyGracePeriodMs?: number;
}

const SIGNING_ALGS = ["EdDSA", "ES256", "ES512", "RS256", "PS256"];

/**
 * Consent and token can be stamped by different web instances; tolerate this much clock
 * difference between them. A token issued up to this long before a reconnect's consent is
 * still accepted, which only matters for a disconnect and reconnect inside the window.
 */
const CONSENT_CLOCK_SKEW_S = 5;

export function createTokenVerifier(opts: TokenVerifierOptions) {
  const { db } = opts;
  const keyCacheMs = opts.keyCacheMs ?? 5 * 60_000;
  const gracePeriodMs = opts.keyGracePeriodMs ?? 30 * 24 * 60 * 60_000;
  const audiences = [opts.resource.replace(/\/$/, ""), `${opts.resource.replace(/\/$/, "")}/`];

  let cached:
    { keySet: ReturnType<typeof createLocalJWKSet>; kids: Set<string>; at: number } | undefined;
  let lastForcedReload = 0;
  const remote = opts.jwksUrl ? createRemoteJWKSet(new URL(opts.jwksUrl)) : undefined;

  async function loadKeys() {
    const now = Date.now();
    const rows = await db.select().from(schema.jwkss);
    const keys: JWK[] = rows
      .filter((r) => !r.expiresAt || r.expiresAt.getTime() + gracePeriodMs > now)
      .map((r) => ({
        ...(JSON.parse(r.publicKey) as JWK),
        kid: r.id,
        alg: r.alg ?? "EdDSA",
        ...(r.crv ? { crv: r.crv } : {}),
      }));
    cached = {
      keySet: createLocalJWKSet({ keys }),
      kids: new Set(keys.map((k) => k.kid!)),
      at: now,
    };
    return cached;
  }

  async function keySetFor(kid: string | undefined) {
    let current = cached && Date.now() - cached.at < keyCacheMs ? cached : await loadKeys();
    // Unknown kid: the web app may have just minted or rotated a key. Reload at most
    // every 10 seconds so garbage tokens cannot hammer the database.
    if (kid && !current.kids.has(kid) && Date.now() - lastForcedReload > 10_000) {
      lastForcedReload = Date.now();
      current = await loadKeys();
    }
    return current.keySet;
  }

  async function verifySignature(token: string, audience: string[] | undefined) {
    const key = remote ?? (await keySetFor(headerKid(token)));
    const { payload } = await jwtVerify(token, key, {
      issuer: opts.issuer,
      ...(audience ? { audience } : {}),
      algorithms: SIGNING_ALGS,
      requiredClaims: ["sub", "exp", "azp", "iat"],
    });
    return payload;
  }

  /**
   * Signature, issuer and expiry only (any audience), for revocation: the payload of a
   * live token this server signed, or null.
   */
  async function inspectAccessToken(token: string): Promise<JWTPayload | null> {
    try {
      return await verifySignature(token, undefined);
    } catch (error) {
      if (error instanceof joseErrors.JOSEError || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  async function verifyAccessToken(token: string): Promise<VerifiedCaller> {
    let payload: JWTPayload;
    try {
      payload = await verifySignature(token, audiences);
    } catch (error) {
      if (error instanceof joseErrors.JOSEError || error instanceof SyntaxError) {
        throw new InvalidTokenError();
      }
      throw error;
    }

    const scopes =
      typeof payload.scope === "string" ? payload.scope.split(" ").filter(Boolean) : [];
    if (!scopes.includes(LIBRARIES_READ_SCOPE))
      throw new InsufficientScopeError([LIBRARIES_READ_SCOPE]);

    const organizationId = typeof payload.org === "string" ? payload.org : undefined;
    if (!organizationId)
      throw new InvalidTokenError("The access token is not bound to an organization");

    // One query, run on every request: the approving user must still belong to the
    // organization (D17), and the connection must not have been revoked. A connection is
    // Better Auth's consent row for (client, user, organization); disconnecting in the
    // dashboard deletes it, so the client's access tokens stop working at once rather
    // than at expiry. No cache is needed: the consent check is a join on the membership
    // lookup that already ran on every request (both use indexed columns).
    const clientId = String(payload.azp);
    // RFC 7009: a revoked access token's jti is listed until it expires.
    const jti = typeof payload.jti === "string" ? payload.jti : null;
    const R = schema.oauthRevokedAccessTokens;
    const [row] = await db
      .select({
        memberId: schema.members.id,
        consentedAt: schema.oauthConsents.createdAt,
        revoked: jti
          ? sql<boolean>`exists (select 1 from ${R} where ${R.jti} = ${jti})`
          : sql<boolean>`false`,
        deleting: orgDeleting(schema.members.organizationId),
      })
      .from(schema.members)
      .leftJoin(
        schema.oauthConsents,
        and(
          eq(schema.oauthConsents.clientId, clientId),
          eq(schema.oauthConsents.userId, schema.members.userId),
          eq(schema.oauthConsents.referenceId, schema.members.organizationId),
        ),
      )
      .where(
        and(
          eq(schema.members.userId, payload.sub!),
          eq(schema.members.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!row) throw new InvalidTokenError("The user is no longer a member of the organization");
    // Deleting an organization removes members, consents and tokens at once (H1); this
    // refuses anything that slipped through until the organization row is gone.
    if (row.deleting) throw new InvalidTokenError("The organization is being deleted");
    // Better Auth stores consent times in whole seconds, like `iat`. A token issued before
    // the current consent belongs to an earlier connection that was revoked; without this
    // check, reconnecting the same client would revive tokens issued before the
    // disconnect. Every token is minted after its consent, so a valid one is never older.
    // Shoko registers no skip-consent clients (DCR and CIMD cannot ask for it); if one is
    // ever added, it must also get a consent row or its tokens are refused here.
    if (
      !row.consentedAt ||
      payload.iat! < Math.floor(row.consentedAt.getTime() / 1000) - CONSENT_CLOCK_SKEW_S
    )
      throw new InvalidTokenError("The connection was revoked");
    if (row.revoked) throw new InvalidTokenError("The access token was revoked");

    return {
      principal: { type: "user", id: payload.sub!, organizationId },
      via: "oauth",
      clientId,
      scopes,
    };
  }

  async function verifyApiKey(key: string): Promise<VerifiedCaller> {
    if (!isApiKeyFormat(key)) throw new InvalidTokenError();
    const now = new Date();
    const rows = await db
      .select({
        keyId: schema.agentApiKeys.id,
        agentId: schema.agentIdentities.id,
        organizationId: schema.agentIdentities.organizationId,
        lastUsedAt: schema.agentApiKeys.lastUsedAt,
        deleting: orgDeleting(schema.agentIdentities.organizationId),
      })
      .from(schema.agentApiKeys)
      .innerJoin(
        schema.agentIdentities,
        and(
          eq(schema.agentIdentities.id, schema.agentApiKeys.agentIdentityId),
          eq(schema.agentIdentities.organizationId, schema.agentApiKeys.organizationId),
        ),
      )
      .where(
        and(
          eq(schema.agentApiKeys.keyHash, hashApiKey(key, opts.apiKeyPepper)),
          isNull(schema.agentApiKeys.revokedAt),
          or(isNull(schema.agentApiKeys.expiresAt), gt(schema.agentApiKeys.expiresAt, now)),
          eq(schema.agentIdentities.status, "active"),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row || row.deleting)
      throw new InvalidTokenError("The API key is invalid, revoked or expired");

    // Record use at most once a minute per key; never block the request on it.
    const staleBefore = new Date(now.getTime() - 60_000);
    if (!row.lastUsedAt || row.lastUsedAt < staleBefore) {
      void Promise.all([
        db
          .update(schema.agentApiKeys)
          .set({ lastUsedAt: now })
          .where(
            and(
              eq(schema.agentApiKeys.id, row.keyId),
              or(
                isNull(schema.agentApiKeys.lastUsedAt),
                lt(schema.agentApiKeys.lastUsedAt, staleBefore),
              ),
            ),
          ),
        db
          .update(schema.agentIdentities)
          .set({ lastUsedAt: now })
          .where(eq(schema.agentIdentities.id, row.agentId)),
      ]).catch(() => undefined);
    }

    return {
      principal: { type: "agent", id: row.agentId, organizationId: row.organizationId },
      via: "api_key",
      clientId: row.keyId,
      scopes: [LIBRARIES_READ_SCOPE],
    };
  }

  /** Dispatch on the token shape: `shk_` keys or JWT access tokens. */
  async function verifyBearer(token: string): Promise<VerifiedCaller> {
    return token.startsWith(API_KEY_PREFIX) ? verifyApiKey(token) : verifyAccessToken(token);
  }

  return { verifyAccessToken, verifyApiKey, verifyBearer, inspectAccessToken };
}

export type TokenVerifier = ReturnType<typeof createTokenVerifier>;

/**
 * The `kid` of a compact JWS, read before the key set is chosen. Anything that is not a
 * JSON object header (`null`, an array, a number, bad base64url, not JSON) is a malformed
 * token: it throws jose's `JWSInvalid`, which callers map to an invalid token (second
 * security review I-1; a `null` header used to escape as a TypeError and a 500).
 */
function headerKid(token: string): string | undefined {
  let header: unknown;
  try {
    header = JSON.parse(Buffer.from(token.split(".")[0] ?? "", "base64url").toString("utf8"));
  } catch {
    throw new joseErrors.JWSInvalid("Invalid JWS Protected Header");
  }
  if (typeof header !== "object" || header === null || Array.isArray(header)) {
    throw new joseErrors.JWSInvalid("JWS Protected Header must be a JSON object");
  }
  const kid = (header as { kid?: unknown }).kid;
  return typeof kid === "string" ? kid : undefined;
}

/** Extract the bearer token from an Authorization header, or null. */
export function bearerFromHeader(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match?.[1] ?? null;
}

/** SQL: the organization's deletion was requested (`organization_states`, H1). */
function orgDeleting(organizationId: unknown) {
  const S = schema.organizationStates;
  return sql<boolean>`exists (select 1 from ${S} where ${S.organizationId} = ${organizationId} and ${S.deletionRequestedAt} is not null)`;
}
