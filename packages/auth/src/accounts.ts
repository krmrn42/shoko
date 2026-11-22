import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { consumeCounter, peekCounter } from "@shoko/db/counters";

/**
 * Accounts before and at email verification (second security review, N1).
 *
 * No session exists before an address is verified: sign-up does not sign in, sign-in refuses
 * an unverified account, and Better Auth's session hook refuses to create one (server.ts).
 * So an account nobody has verified is only a claim on an address, and it is REPLACED when
 * someone signs up with that address again: the old user row, its credential and the empty
 * personal organization go, and Better Auth creates the account afresh with the new password
 * and a new verification link (links are bound to the user id, so the old ones stop working).
 * A squatter who registered an address first therefore cannot keep their password on it.
 *
 * The reverse order needs one more rule. If the owner signs up first and a squatter signs up
 * again before the owner opens the link, the newest link (the squatter's sign-up) is the one
 * that works, and opening it would verify the squatter's password. So when an address was
 * signed up more than once before it was verified ("contended"), opening the verification
 * link verifies nothing: the person is sent to choose a password with a reset link, which
 * only the inbox owner receives (a reset also verifies the address, see server.ts).
 *
 * At verification (by link or by a reset), every other session, every OAuth grant and every
 * API key the account created is revoked, so nothing set up before the address was proven
 * survives it. Under this model there is nothing to revoke; it covers accounts from before
 * the change.
 */

/** How long a repeated sign-up keeps an address "contended": the verification link's life. */
export const SIGNUP_CONTENTION_WINDOW_MS = 24 * 60 * 60_000;

const contentionKey = (email: string) => `signup-contended:${email.trim().toLowerCase()}`;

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

/** Remember that `email` was signed up again before anyone verified it. */
export async function markSignUpContended(db: Database, email: string): Promise<void> {
  await consumeCounter(db, {
    key: contentionKey(email),
    windowMs: SIGNUP_CONTENTION_WINDOW_MS,
    max: Number.MAX_SAFE_INTEGER,
  });
}

/** Whether `email` was signed up more than once within the last verification-link lifetime. */
export async function isSignUpContended(db: Database, email: string): Promise<boolean> {
  const { count } = await peekCounter(db, contentionKey(email), SIGNUP_CONTENTION_WINDOW_MS);
  return count > 0;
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
