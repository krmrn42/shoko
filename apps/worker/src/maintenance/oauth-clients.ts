import { sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";

/**
 * Dynamic client registration is open (D10: Cursor registers itself), so anyone can create
 * rows in `oauth_clients`. A client that never obtained anyone's consent within a day is
 * deleted (security review H2). Clients identified by a Client ID Metadata Document (an
 * https client id) and clients someone approved, or that hold tokens, are kept.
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
