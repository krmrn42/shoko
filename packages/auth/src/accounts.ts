import { and, eq, inArray, isNull, like, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { personalOrganizationFor } from "./personal-org";
import {
  deleteSignUpProof,
  lockAddress,
  signUpProofMatches,
  storeSignUpProof,
} from "./sign-up-proof";

/**
 * Accounts before and at email verification (second security review N1, third review F1/F2,
 * its re-check R1/R4).
 *
 * No session exists before an address is verified: sign-up does not sign in, sign-in refuses
 * an unverified account with the same answer whatever the password, and Better Auth's
 * session hook refuses to create one (server.ts). So an account nobody has verified is only
 * a claim on an address, and every valid sign-up for that address RE-CLAIMS it: the same
 * user and credential rows get the new password and name, the sign-up proof is replaced by
 * the new browser's, and anything that could hang off the account (sessions, OAuth grants,
 * API keys) is revoked; a new link is emailed. The ids stay, so every verification link
 * and reset link already in the inbox keeps working (R1: deleting the user let an attacker
 * kill them all, hour after hour). That is safe because a link verifies with the current
 * password only in the browser holding the current proof; anyone else opening it chooses a
 * password (sign-up-proof.ts). Re-claiming does not depend on the email budget.
 *
 * Re-claiming, verifying by link, choosing a password and resetting all take one
 * per-address advisory lock and check `email_verified = false` under it, so none of them can
 * interleave with another (R4).
 *
 * At verification every other session, every OAuth grant and every API key the account
 * created is revoked, and outstanding reset links are deleted. `users.created_at` is set to
 * the moment of verification (review 6): the anti-abuse age checks (the free plan's
 * reserve, new senders' invitation limits) then count from when the address was proven,
 * not from an unverified claim an attacker could have parked for days.
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The account registered for `email`, if any (emails are stored lower-cased). */
export async function findAccountByEmail(
  db: Database,
  email: string,
): Promise<{ id: string; emailVerified: boolean } | null> {
  const rows = await db
    .select({ id: schema.users.id, emailVerified: schema.users.emailVerified })
    .from(schema.users)
    .where(eq(schema.users.email, email.toLowerCase()))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Re-claim the never-verified account for `email` for a new sign-up: new password hash, name
 * and sign-up source (the new sign-up's, already validated; null when it had none), its
 * personal organizations renamed, everything revoked, the proof bound to `secret`.
 * Returns the user id, or null when there is nothing to re-claim (no account, verified, or
 * an account from before email verification existed that holds a library or another
 * member: that sign-up is answered as for an existing address and changes nothing).
 */
export async function reclaimNeverVerifiedAccount(
  db: Database,
  input: {
    email: string;
    name: string;
    passwordHash: string;
    secret: string;
    signupSource: string | null;
  },
): Promise<string | null> {
  const email = input.email.toLowerCase();
  return db.transaction(async (tx) => {
    await lockAddress(tx, email);
    const { rows } = await tx.execute<{ id: string }>(
      sql`SELECT id FROM ${schema.users} WHERE email = ${email} AND email_verified = false FOR UPDATE`,
    );
    const userId = rows[0]?.id;
    if (!userId) return null;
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
      if (libraries.length > 0 || others.length > 0) return null;
    }
    const now = new Date();
    const credential = await tx
      .update(schema.accounts)
      .set({ password: input.passwordHash, updatedAt: now })
      .where(and(eq(schema.accounts.userId, userId), eq(schema.accounts.providerId, "credential")))
      .returning({ id: schema.accounts.id });
    if (credential.length === 0) return null;
    // Every user column a claimant chose or that dates the claim starts afresh (review 5):
    // name, image, and created_at (which the free plan's reserve reads as account age).
    await tx
      .update(schema.users)
      .set({
        name: input.name,
        image: null,
        signupSource: input.signupSource,
        createdAt: now,
        updatedAt: now,
      })
      .where(eq(schema.users.id, userId));
    if (created.length > 0) {
      await tx
        .update(schema.organizations)
        .set({ name: personalOrganizationFor({ name: input.name, email }).name })
        .where(
          inArray(
            schema.organizations.id,
            created.map((r) => r.id),
          ),
        );
    }
    await revokeEverythingIn(tx, userId);
    await storeSignUpProof(tx, { userId, secret: input.secret });
    return userId;
  });
}

/**
 * Delete a never-verified account the email provider refused to write to (review 6, F2): it
 * can never be verified. Under the address lock; only if still unverified and holding
 * nothing (its organizations are empty and its own). Returns whether it was deleted.
 */
export async function deleteUnverifiedAccount(db: Database, userId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ email: string }>(
      sql`SELECT email FROM ${schema.users} WHERE id = ${userId} AND email_verified = false`,
    );
    const email = rows[0]?.email;
    if (!email) return false;
    await lockAddress(tx, email);
    const { rows: still } = await tx.execute<{ id: string }>(
      sql`SELECT id FROM ${schema.users} WHERE id = ${userId} AND email_verified = false FOR UPDATE`,
    );
    if (still.length === 0) return false;
    const created = await tx
      .select({ id: schema.organizationStates.organizationId })
      .from(schema.organizationStates)
      .where(eq(schema.organizationStates.createdByUserId, userId));
    const orgIds = created.map((r) => r.id);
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
      await tx.delete(schema.organizations).where(inArray(schema.organizations.id, orgIds));
    }
    await tx.delete(schema.verifications).where(eq(schema.verifications.value, userId));
    await tx.delete(schema.users).where(eq(schema.users.id, userId));
    return true;
  });
}

/** Delete every outstanding password-reset link of the user (Better Auth's rows). */
export async function forgetResetTokens(tx: Pick<Database, "delete">, userId: string) {
  await tx
    .delete(schema.verifications)
    .where(
      and(
        eq(schema.verifications.value, userId),
        like(schema.verifications.identifier, "reset-password:%"),
      ),
    );
}

/**
 * Verification by link (R4): under the address lock, verify `userId` only if `secret` is
 * the proof of its current password, and only if it is still unverified. Returns false
 * otherwise (the caller sends the person to choose a password). Better Auth
 * marks the address verified again afterwards, which changes nothing.
 */
export async function verifyWithProof(
  db: Database,
  input: { userId: string; email: string; secret: string | null },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockAddress(tx, input.email);
    const { rows } = await tx.execute<{ verified: boolean }>(
      sql`SELECT email_verified AS verified FROM ${schema.users} WHERE id = ${input.userId} FOR UPDATE`,
    );
    // Already verified (a race with another verification): no session without a proof
    // (review 5); the person is sent to the password page, which says so.
    if (!rows[0] || rows[0].verified) return false;
    if (!(await signUpProofMatches(tx, input.userId, input.secret))) return false;
    await tx
      .update(schema.users)
      .set({ emailVerified: true, createdAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.users.id, input.userId));
    await deleteSignUpProof(tx, input.userId);
    await forgetResetTokens(tx, input.userId);
    return true;
  });
}

export type ChoosePasswordOutcome = "verified" | "already-verified" | "no-account";

/**
 * "Choose your password" from a verification link (R5): under the address lock, set the
 * password of the never-verified `userId`, verify the address, revoke everything and
 * forget the proof and outstanding reset links. The caller signs the person in.
 */
export async function choosePasswordAndVerify(
  db: Database,
  input: { userId: string; email: string; passwordHash: string },
): Promise<ChoosePasswordOutcome> {
  return db.transaction(async (tx) => {
    await lockAddress(tx, input.email);
    const { rows } = await tx.execute<{ verified: boolean; email: string }>(
      sql`SELECT email_verified AS verified, email FROM ${schema.users} WHERE id = ${input.userId} FOR UPDATE`,
    );
    const user = rows[0];
    if (!user || user.email !== input.email.toLowerCase()) return "no-account";
    if (user.verified) return "already-verified";
    const now = new Date();
    const credential = await tx
      .update(schema.accounts)
      .set({ password: input.passwordHash, updatedAt: now })
      .where(
        and(eq(schema.accounts.userId, input.userId), eq(schema.accounts.providerId, "credential")),
      )
      .returning({ id: schema.accounts.id });
    if (credential.length === 0) return "no-account";
    await tx
      .update(schema.users)
      .set({ emailVerified: true, createdAt: now, updatedAt: now })
      .where(eq(schema.users.id, input.userId));
    await revokeEverythingIn(tx, input.userId);
    await deleteSignUpProof(tx, input.userId);
    await forgetResetTokens(tx, input.userId);
    return "verified";
  });
}

/**
 * A password reset on a never-verified account (R4): verify it only if, under the address
 * lock, the credential still holds the password the reset set (`stillOurs`); a sign-up that
 * re-claimed the address in between wins and nothing is verified.
 */
export async function verifyAfterReset(
  db: Database,
  input: { userId: string; email: string; stillOurs: (hash: string) => Promise<boolean> },
): Promise<"verified" | "changed" | "already-verified"> {
  return db.transaction(async (tx) => {
    await lockAddress(tx, input.email);
    const { rows } = await tx.execute<{ verified: boolean }>(
      sql`SELECT email_verified AS verified FROM ${schema.users} WHERE id = ${input.userId} FOR UPDATE`,
    );
    if (!rows[0] || rows[0].verified) return "already-verified";
    const [credential] = await tx
      .select({ password: schema.accounts.password })
      .from(schema.accounts)
      .where(
        and(eq(schema.accounts.userId, input.userId), eq(schema.accounts.providerId, "credential")),
      )
      .limit(1);
    if (!credential?.password || !(await input.stillOurs(credential.password))) return "changed";
    await tx
      .update(schema.users)
      .set({ emailVerified: true, createdAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.users.id, input.userId));
    await deleteSignUpProof(tx, input.userId);
    await forgetResetTokens(tx, input.userId);
    return "verified";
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
  return db.transaction((tx) => revokeEverythingIn(tx, userId, options));
}

/** `revokeEverythingFor` inside the caller's transaction. */
export async function revokeEverythingIn(
  tx: Tx,
  userId: string,
  options: { sessions?: boolean } = {},
): Promise<{ sessions: number; oauth: number; apiKeys: number }> {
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
      and(eq(schema.oauthRefreshTokens.userId, userId), isNull(schema.oauthRefreshTokens.revoked)),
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
}
