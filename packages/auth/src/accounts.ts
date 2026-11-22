import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";

/**
 * Accounts before and at email verification (second security review N1, third review F1/F2).
 *
 * No session exists before an address is verified: sign-up does not sign in, sign-in refuses
 * an unverified account with the same answer whatever the password, and Better Auth's
 * session hook refuses to create one (server.ts). So an account nobody has verified is only
 * a claim on an address, and it is REPLACED by every valid sign-up for that address: the old
 * user row, its credential, its sign-up proof and the empty personal organization go, and
 * Better Auth creates the account afresh with the new password and a new verification link
 * (links are bound to the user id, so the old ones stop working). Replacement does not depend
 * on the address's email budget: over it, the account is replaced and no email is sent.
 *
 * Whoever signed up last therefore holds the password, which may not be the inbox owner's.
 * The verification link never activates it for someone else: only the browser that made that
 * sign-up (its cookie, sign-up-proof.ts) verifies with that password; anyone else opening the
 * link chooses a new password, which verifies the address and signs them in.
 *
 * At verification (by link or by choosing a password), every other session, every OAuth
 * grant and every API key the account created is revoked, so nothing set up before the
 * address was proven survives it. Under this model there is nothing to revoke; it covers
 * accounts from before the change.
 */

/** The account registered for `email`, if any (emails are stored lower-cased). */
export async function findAccountByEmail(
  db: Database,
  email: string,
): Promise<{ id: string; emailVerified: boolean } | null> {
  const rows = await db
    .select({ id: schema.users.id, emailVerified: schema.users.emailVerified })
    .from(schema.users)
    .where(eq(schema.users.email, email.trim().toLowerCase()))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Delete the never-verified account `userId` so that a new sign-up can create it again.
 * One transaction with the user row locked: a verified account is never touched (the check
 * runs under the lock, so a verification racing this either lands first and wins, or finds
 * the user gone). The organizations the account created go with it; such an account could
 * not add libraries or invite anyone, so they are empty. Should one hold a library or
 * another member anyway (an account from before email verification existed), nothing is
 * deleted and the sign-up is answered as for an existing address.
 *
 * Returns true when the account was replaced.
 */
export async function replaceNeverVerifiedAccount(db: Database, userId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(
      sql`SELECT id FROM ${schema.users} WHERE id = ${userId} AND email_verified = false FOR UPDATE`,
    );
    if (rows.length === 0) return false;
    const created = await tx
      .select({ id: schema.organizationStates.organizationId })
      .from(schema.organizationStates)
      .where(eq(schema.organizationStates.createdByUserId, userId));
    const memberOf = await tx
      .select({ id: schema.members.organizationId })
      .from(schema.members)
      .where(eq(schema.members.userId, userId));
    const orgIds = [...new Set([...created, ...memberOf].map((r) => r.id))];
    if (orgIds.length > 0) {
      const libraries = await tx
        .select({ id: schema.libraries.id })
        .from(schema.libraries)
        .where(inArray(schema.libraries.organizationId, orgIds))
        .limit(1);
      const others = await tx
        .select({ id: schema.members.id })
        .from(schema.members)
        .where(
          and(
            inArray(schema.members.organizationId, orgIds),
            sql`${schema.members.userId} <> ${userId}`,
          ),
        )
        .limit(1);
      if (libraries.length > 0 || others.length > 0) return false;
      // Organizations cascade to their Shoko rows (groups, states, audit, ...).
      await tx.delete(schema.organizations).where(inArray(schema.organizations.id, orgIds));
    }
    // Sessions, credentials, OAuth clients, consents and tokens cascade from the user; a
    // pending password-reset token is a verification row whose value is the user id.
    await tx.delete(schema.verifications).where(eq(schema.verifications.value, userId));
    await tx.delete(schema.users).where(eq(schema.users.id, userId));
    return true;
  });
}

/**
 * Revoke everything an account set up: delete its sessions (all of them; the caller creates
 * a new one afterwards when it signs the person in), disconnect every OAuth client it
 * approved (the consent goes, so the MCP verifier refuses its access tokens, and its refresh
 * tokens are revoked), and revoke every API key it created. Returns what it found.
 */
export async function revokeEverythingFor(
  db: Database,
  userId: string,
  options: { sessions?: boolean } = {},
): Promise<{ sessions: number; oauth: number; apiKeys: number }> {
  return db.transaction(async (tx) => {
    const sessions =
      options.sessions === false
        ? []
        : await tx
            .delete(schema.sessions)
            .where(eq(schema.sessions.userId, userId))
            .returning({ id: schema.sessions.id });
    const consents = await tx
      .delete(schema.oauthConsents)
      .where(eq(schema.oauthConsents.userId, userId))
      .returning({ id: schema.oauthConsents.id });
    const tokens = await tx
      .update(schema.oauthRefreshTokens)
      .set({ revoked: new Date() })
      .where(
        and(
          eq(schema.oauthRefreshTokens.userId, userId),
          isNull(schema.oauthRefreshTokens.revoked),
        ),
      )
      .returning({ id: schema.oauthRefreshTokens.id });
    const keys = await tx
      .update(schema.agentApiKeys)
      .set({ revokedAt: new Date() })
      .where(
        and(eq(schema.agentApiKeys.createdByUserId, userId), isNull(schema.agentApiKeys.revokedAt)),
      )
      .returning({ id: schema.agentApiKeys.id });
    return {
      sessions: sessions.length,
      oauth: consents.length + tokens.length,
      apiKeys: keys.length,
    };
  });
}
