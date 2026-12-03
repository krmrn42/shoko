import { sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";

/**
 * Dynamic client registration is open (D10: Cursor registers itself), so anyone can create
 * rows in `oauth_clients`. A client registered more than a day ago that has no consent and
 * no token row left is deleted (security review H2). That covers a client nobody approved,
 * and a client whose person disconnected it on the Connect page: Disconnect deletes the
 * consent and marks its refresh tokens revoked, those rows go once they expire
 * (`deleteExpiredOAuthTokens`, issue #352), and the client goes in the same tick as its
 * last one. Clients identified by a Client ID Metadata Document (an https client id) and
 * clients someone approved, or that hold an unexpired token, are kept.
 *
 * Deleting a client cascades to its consents, so a consent being written at that moment
 * must not be lost (review of PR #357, L2). The candidates are locked first, skipping any
 * client a consent or token being written still holds a key lock on; then the conditions
 * are read again, in a new statement, before the delete. A consent committed in between is
 * seen there. One written after the lock waits for it, then its insert fails on the
 * missing client, so that Allow ends in an error instead of a consent deleted silently.
 */
export const UNUSED_CLIENT_TTL_MS = 24 * 60 * 60_000;

export async function deleteUnusedOAuthClients(
  db: Pick<Database, "transaction">,
  now: Date = new Date(),
  limit = 500,
): Promise<number> {
  const before = new Date(now.getTime() - UNUSED_CLIENT_TTL_MS).toISOString();
  const c = schema.oauthClients;
  const unused = sql`oc.created_at < ${before}::timestamp
         AND oc.client_id NOT LIKE 'https://%'
         AND oc.client_discovery_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM ${schema.oauthConsents} x WHERE x.client_id = oc.client_id)
         AND NOT EXISTS (SELECT 1 FROM ${schema.oauthAccessTokens} x WHERE x.client_id = oc.client_id)
         AND NOT EXISTS (SELECT 1 FROM ${schema.oauthRefreshTokens} x WHERE x.client_id = oc.client_id)`;
  return db.transaction(async (tx) => {
    const locked = await tx.execute<{ id: string }>(sql`
      SELECT oc.id FROM ${c} oc WHERE ${unused}
       LIMIT ${limit} FOR UPDATE SKIP LOCKED`);
    if (locked.rows.length === 0) return 0;
    const ids = sql.join(
      locked.rows.map((row) => sql`${row.id}`),
      sql`, `,
    );
    const { rows } = await tx.execute<{ id: string }>(sql`
      DELETE FROM ${c} oc WHERE oc.id IN (${ids}) AND ${unused}
      RETURNING oc.id`);
    return rows.length;
  });
}

/**
 * How long after its expiry a token row is kept. A refresh Better Auth accepted just
 * before the expiry may still be rotating the row; deleting it under that refresh would
 * answer 400 and leave the connection with no refresh token (review of PR #357, L1).
 */
export const EXPIRED_TOKEN_GRACE_MS = 60_000;

/**
 * Issue #352: Better Auth writes a refresh-token row per grant and per refresh (the old row
 * is marked revoked and rotated) and never deletes one that expired, so the tables grew by
 * a row per refresh of every connection. Deletes, up to `limit` of each table per call,
 * every access-token row and every refresh-token row whose `expires_at` passed more than
 * `EXPIRED_TOKEN_GRACE_MS` ago, revoked or not. A row that has not expired is kept, revoked ones included: Better Auth's reuse
 * detection needs a rotated refresh row until it expires (presenting it again ends the
 * whole family), and an expired one is refused anyway. A refresh row that an unexpired
 * access-token row still points to is kept too, because deleting it would cascade to that
 * token; it goes in the first call after that token has expired.
 */
export async function deleteExpiredOAuthTokens(
  db: Pick<Database, "execute">,
  now: Date = new Date(),
  limit = 500,
): Promise<{ accessTokens: number; refreshTokens: number }> {
  const at = new Date(now.getTime() - EXPIRED_TOKEN_GRACE_MS).toISOString();
  const a = schema.oauthAccessTokens;
  const r = schema.oauthRefreshTokens;
  const access = await db.execute<{ id: string }>(sql`
    DELETE FROM ${a} WHERE id IN (
      SELECT x.id FROM ${a} x WHERE x.expires_at < ${at}::timestamp LIMIT ${limit})
    RETURNING id`);
  const refresh = await db.execute<{ id: string }>(sql`
    DELETE FROM ${r} WHERE id IN (
      SELECT rt.id FROM ${r} rt
       WHERE rt.expires_at < ${at}::timestamp
         AND NOT EXISTS (SELECT 1 FROM ${a} x WHERE x.refresh_id = rt.id)
       LIMIT ${limit})
    RETURNING id`);
  return { accessTokens: access.rows.length, refreshTokens: refresh.rows.length };
}
