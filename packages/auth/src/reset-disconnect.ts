import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { revokeEverythingFor } from "./accounts";

/**
 * "Disconnect all agents and revoke keys" on the password-reset success page (second
 * security review, I-8). A reset signs the account out everywhere, so that page has no
 * session; a successful reset hands it a one-time token instead, valid for 15 minutes,
 * stored hashed in Better Auth's verification table.
 */

export const DISCONNECT_TOKEN_TTL_MS = 15 * 60_000;
const PREFIX = "disconnect-after-reset:";
const hash = (token: string) => createHash("sha256").update(token).digest("base64url");

export async function createDisconnectToken(db: Database, userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.insert(schema.verifications).values({
    id: randomUUID(),
    identifier: `${PREFIX}${hash(token)}`,
    value: userId,
    expiresAt: new Date(Date.now() + DISCONNECT_TOKEN_TTL_MS),
  });
  return token;
}

/**
 * Spend the token: disconnect every OAuth client the account approved and revoke every API
 * key it created (and sign out any session made since the reset). False when the token is
 * unknown, used or expired.
 */
export async function disconnectEverythingAfterReset(
  db: Database,
  token: string,
): Promise<{ oauth: number; apiKeys: number } | false> {
  if (typeof token !== "string" || token.length === 0 || token.length > 256) return false;
  const [row] = await db
    .delete(schema.verifications)
    .where(
      and(
        eq(schema.verifications.identifier, `${PREFIX}${hash(token)}`),
        gt(schema.verifications.expiresAt, new Date()),
      ),
    )
    .returning({ userId: schema.verifications.value });
  if (!row) return false;
  const revoked = await revokeEverythingFor(db, row.userId);
  return { oauth: revoked.oauth, apiKeys: revoked.apiKeys };
}
