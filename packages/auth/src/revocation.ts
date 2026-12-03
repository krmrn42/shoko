import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, lt } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import type { TokenVerifier } from "./verify";

/**
 * Token revocation (RFC 7009) at `POST /api/auth/oauth2/revoke`, handled by Shoko in
 * front of Better Auth's endpoint. Better Auth 1.7 gets three things wrong for MCP
 * clients such as Claude Code (public clients: form-encoded `token`, `token_type_hint`
 * and `client_id`, no secret):
 *
 * - A JWT access token is answered 400 `unsupported_token_type` (it cannot be deleted).
 *   Here its `jti` is recorded until it expires and the MCP verifier refuses it.
 * - Revoking a refresh token that rotation already retired is treated as token reuse:
 *   400, and every refresh token of that client and user is deleted. Claude Code revokes
 *   the replaced tokens after every refresh, so its live refresh token died each time.
 *   Here it is a no-op cleanup that answers 200.
 * - An unknown token is answered 400; RFC 7009 2.2 says 200.
 *
 * Revoking a live refresh token ends its grant: the token and its rotated predecessors
 * are deleted, and when no other live refresh token remains for the same connection
 * (client, user, organization), the consent is deleted too, so every access token of
 * that connection is refused at once (the verifier requires the consent). A second
 * install of the same client in the same organization keeps its own refresh token; the
 * access tokens of the revoked grant that the client did not also revoke then expire
 * within the hour.
 */

export interface RevocationRequest {
  body: Record<string, unknown> | undefined;
  authorization: string | null;
}

export interface RevocationResult {
  status: 200 | 400 | 401;
  body: Record<string, string> | null;
  headers?: Record<string, string>;
}

/** Better Auth's stored form of opaque tokens and client secrets (`storeTokens: "hashed"`). */
export function hashStoredToken(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("base64url");
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function looksLikeJwt(token: string): boolean {
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token);
}

/** The client of an HTTP Basic `Authorization` header (RFC 6749 2.3.1), or null. */
export function basicCredentials(header: string | null): { id: string; secret: string } | null {
  const match = header && /^Basic\s+(\S+)\s*$/i.exec(header);
  if (!match) return null;
  const decoded = Buffer.from(match[1]!, "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon < 0) return null;
  try {
    return {
      id: decodeURIComponent(decoded.slice(0, colon)),
      secret: decodeURIComponent(decoded.slice(colon + 1)),
    };
  } catch {
    return null;
  }
}

const ok: RevocationResult = { status: 200, body: null };
const invalidClient: RevocationResult = {
  status: 401,
  body: { error: "invalid_client", error_description: "Client authentication failed" },
  headers: { "WWW-Authenticate": 'Basic realm="oauth"' },
};

export async function revokeToken(
  db: Database,
  verifier: Pick<TokenVerifier, "inspectAccessToken">,
  request: RevocationRequest,
): Promise<RevocationResult> {
  const body = request.body ?? {};
  const str = (key: string) => (typeof body[key] === "string" ? (body[key] as string) : undefined);

  // Client authentication (RFC 6749 2.3): HTTP Basic, or client_id (+ client_secret) in
  // the body. Public clients send only client_id.
  const basic = basicCredentials(request.authorization);
  const clientId = basic?.id ?? str("client_id");
  const clientSecret = basic?.secret ?? str("client_secret");
  if (!clientId) return invalidClient;
  const [client] = await db
    .select({
      clientId: schema.oauthClients.clientId,
      secret: schema.oauthClients.clientSecret,
      disabled: schema.oauthClients.disabled,
    })
    .from(schema.oauthClients)
    .where(eq(schema.oauthClients.clientId, clientId))
    .limit(1);
  if (!client || client.disabled) return invalidClient;
  if (client.secret && !(clientSecret && sameSecret(hashStoredToken(clientSecret), client.secret)))
    return invalidClient;

  const raw = str("token")?.replace(/^Bearer\s+/i, "");
  if (!raw)
    return {
      status: 400,
      body: { error: "invalid_request", error_description: "The token parameter is required" },
    };

  // The hint only orders the search (RFC 7009 2.1); a JWT is never a refresh token here.
  if (looksLikeJwt(raw)) {
    await revokeAccessToken(db, verifier, client.clientId, raw);
  } else {
    await revokeRefreshToken(db, client.clientId, raw);
    // Opaque access tokens are not issued for Shoko's resource, but delete one if found.
    await db
      .delete(schema.oauthAccessTokens)
      .where(
        and(
          eq(schema.oauthAccessTokens.token, hashStoredToken(raw)),
          eq(schema.oauthAccessTokens.clientId, client.clientId),
        ),
      );
  }
  return ok;
}

async function revokeAccessToken(
  db: Database,
  verifier: Pick<TokenVerifier, "inspectAccessToken">,
  clientId: string,
  token: string,
) {
  // Signature and issuer must check out; an expired or foreign token is already inactive.
  const payload = await verifier.inspectAccessToken(token);
  if (!payload || payload.azp !== clientId || typeof payload.jti !== "string") return;
  const now = new Date();
  await db
    .insert(schema.oauthRevokedAccessTokens)
    .values({ jti: payload.jti, clientId, expiresAt: new Date(payload.exp! * 1000) })
    .onConflictDoNothing();
  await db
    .delete(schema.oauthRevokedAccessTokens)
    .where(lt(schema.oauthRevokedAccessTokens.expiresAt, now));
}

async function revokeRefreshToken(db: Database, clientId: string, token: string) {
  const RT = schema.oauthRefreshTokens;
  const [row] = await db
    .select()
    .from(RT)
    .where(eq(RT.token, hashStoredToken(token)))
    .limit(1);
  // Unknown, or issued to another client: nothing to do, and nothing to tell (RFC 7009).
  if (!row || row.clientId !== clientId) return;

  await db.transaction(async (tx) => {
    const sameConnection = and(
      eq(RT.clientId, row.clientId),
      eq(RT.userId, row.userId),
      row.referenceId === null ? isNull(RT.referenceId) : eq(RT.referenceId, row.referenceId),
    );
    if (row.revoked) {
      // Already retired (rotated, or disconnected in the dashboard): just drop it.
      await tx.delete(RT).where(eq(RT.id, row.id));
    } else if (row.authorizationCodeId) {
      // The grant: this token and the tokens it rotated from (same authorization code).
      await tx
        .delete(RT)
        .where(and(sameConnection, eq(RT.authorizationCodeId, row.authorizationCodeId)));
    } else {
      await tx.delete(RT).where(eq(RT.id, row.id));
    }
    const [live] = await tx
      .select({ id: RT.id })
      .from(RT)
      .where(and(sameConnection, isNull(RT.revoked), gt(RT.expiresAt, new Date())))
      .limit(1);
    if (live) return;
    // No live grant left on this connection: end it. Its access tokens fail at once.
    await tx.delete(RT).where(sameConnection);
    if (row.referenceId !== null) {
      await tx
        .delete(schema.oauthConsents)
        .where(
          and(
            eq(schema.oauthConsents.clientId, row.clientId),
            eq(schema.oauthConsents.userId, row.userId),
            eq(schema.oauthConsents.referenceId, row.referenceId),
          ),
        );
    }
  });
}
