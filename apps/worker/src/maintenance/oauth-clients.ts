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
 */
export const UNUSED_CLIENT_TTL_MS = 24 * 60 * 60_000;

export async function deleteUnusedOAuthClients(
  db: Pick<Database, "execute">,
  now: Date = new Date(),
  limit = 500,
): Promise<number> {
  const before = new Date(now.getTime() - UNUSED_CLIENT_TTL_MS).toISOString();
  const c = schema.oauthClients;
  const { rows } = await db.execute<{ id: string }>(sql`
    DELETE FROM ${c} WHERE id IN (
      SELECT oc.id FROM ${c} oc
       WHERE oc.created_at < ${before}::timestamp
         AND oc.client_id NOT LIKE 'https://%'
         AND oc.client_discovery_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM ${schema.oauthConsents} x WHERE x.client_id = oc.client_id)
         AND NOT EXISTS (SELECT 1 FROM ${schema.oauthAccessTokens} x WHERE x.client_id = oc.client_id)
         AND NOT EXISTS (SELECT 1 FROM ${schema.oauthRefreshTokens} x WHERE x.client_id = oc.client_id)
       LIMIT ${limit})
    RETURNING id`);
  return rows.length;
}

/**
 * Issue #352: Better Auth writes a refresh-token row per grant and per refresh (the old row
 * is marked revoked and rotated) and never deletes one that expired, so the tables grew by
 * a row per refresh of every connection. Deletes, up to `limit` of each table per call,
 * every access-token row and every refresh-token row whose `expires_at` has passed, revoked
 * or not. A row that has not expired is kept, revoked ones included: Better Auth's reuse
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
  const at = now.toISOString();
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
