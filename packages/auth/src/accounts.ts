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

/** Whether the account has a password (one made through Google has none until it sets one). */
export async function hasPassword(db: Pick<Database, "select">, userId: string): Promise<boolean> {
  const rows = await db
    .select({ password: schema.accounts.password })
    .from(schema.accounts)
    .where(and(eq(schema.accounts.userId, userId), eq(schema.accounts.providerId, "credential")));
  return rows.some((r) => Boolean(r.password));
}

/** The providers of the account's rows: `credential` (a password), `google`. */
export async function signInProviders(
  db: Pick<Database, "select">,
  userId: string,
): Promise<string[]> {
  const rows = await db
    .select({ providerId: schema.accounts.providerId })
    .from(schema.accounts)
    .where(eq(schema.accounts.userId, userId));
  return rows.map((r) => r.providerId);
}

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
 * What a never-verified account holds, read inside the caller's transaction. One meaning
 * for every path that replaces or deletes such an account (the next email sign-up, a Google
 * sign-in, deletion after the provider refused its address): it "holds nothing" when no
 * organization it created or belongs to has a library, another member, or a pending
 * invitation, and it sent no pending invitation itself. Only an account from before email
 * verification existed, or one added to an organization by the server, can hold anything.
 */
export async function unverifiedAccountHoldings(
  tx: Tx,
  userId: string,
): Promise<{ holdsNothing: boolean; created: string[]; memberOf: string[] }> {
  const created = (
    await tx
      .select({ id: schema.organizationStates.organizationId })
      .from(schema.organizationStates)
      .where(eq(schema.organizationStates.createdByUserId, userId))
  ).map((r) => r.id);
  const memberOf = (
    await tx
      .select({ id: schema.members.organizationId })
      .from(schema.members)
      .where(eq(schema.members.userId, userId))
  ).map((r) => r.id);
  const orgIds = [...new Set([...created, ...memberOf])];
  const sent = await tx
    .select({ id: schema.invitations.id })
    .from(schema.invitations)
    .where(and(eq(schema.invitations.inviterId, userId), eq(schema.invitations.status, "pending")))
    .limit(1);
  let holdsNothing = sent.length === 0;
  if (holdsNothing && orgIds.length > 0) {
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
    const pending = await tx
      .select({ id: schema.invitations.id })
      .from(schema.invitations)
      .where(
        and(
          inArray(schema.invitations.organizationId, orgIds),
          eq(schema.invitations.status, "pending"),
        ),
      )
      .limit(1);
    holdsNothing = libraries.length === 0 && others.length === 0 && pending.length === 0;
  }
  return { holdsNothing, created, memberOf };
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
    const { holdsNothing, created } = await unverifiedAccountHoldings(tx, userId);
    if (!holdsNothing) return null;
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
        .where(inArray(schema.organizations.id, created));
    }
    await revokeEverythingIn(tx, userId);
    await storeSignUpProof(tx, { userId, secret: input.secret });
    return userId;
  });
}

/**
 * Delete a never-verified account the email provider refused to write to (review 6, F2): it
 * can never be verified. Under the address lock; only if still unverified and holding
 * nothing (`unverifiedAccountHoldings`), and a member of no organization but the ones it
 * created. Returns whether it was deleted.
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
    // Deleting the user would also drop its membership of an organization it did not
    // create (review of issue #62, L4): such an account is never deleted.
    const { holdsNothing, created, memberOf } = await unverifiedAccountHoldings(tx, userId);
    if (!holdsNothing || memberOf.some((id) => !created.includes(id))) return false;
    if (created.length > 0) {
      await tx.delete(schema.organizations).where(inArray(schema.organizations.id, created));
    }
    await tx.delete(schema.verifications).where(eq(schema.verifications.value, userId));
    await tx.delete(schema.users).where(eq(schema.users.id, userId));
    return true;
  });
}

export type GoogleClaimOutcome = "claimed" | "nothing-to-claim" | "holds-data" | "being-created";

/**
 * How long a user row without its password credential counts as a sign-up still being
 * written. Better Auth inserts the user, then the credential, as two statements (its
 * drizzle adapter runs without a transaction), normally milliseconds apart.
 */
export const SIGN_UP_BEING_CREATED_MS = 60_000;

/**
 * A Google sign-in for an address whose Shoko account nobody verified (issue #62): make that
 * account the Google owner's, in ONE transaction under the address lock, so nothing of the
 * claim goes unless the Google account is there when it commits. The same user and
 * organization rows stay (as when an email sign-up re-claims, R1), every column a claimant
 * chose starts afresh, the claim's password credential is DELETED (a password its unproven
 * author chose must never work), its proof and reset links are forgotten, everything it set
 * up is revoked, the address is verified, and the Google account is linked. Better Auth
 * then finds the Google account and signs its owner in.
 *
 * Nothing happens (and Better Auth refuses to link, `account_not_linked`) when the account
 * holds something (`unverifiedAccountHoldings`) or the Google account already belongs to
 * someone else.
 *
 * A claim is taken over only WITH its password credential (second review, N1). The email
 * sign-up that makes a claim inserts the user row and then the credential, outside this
 * lock; taking over a user row whose credential has not landed yet would verify the
 * address and then let that credential, a password its unproven author chose, attach to the
 * verified account. The user row is locked FOR UPDATE here, and an insert of its credential
 * needs a key lock on that row, so the two cannot interleave: either the credential is
 * there and is deleted in this transaction, or it is not and nothing is taken over
 * ("being-created" while the row is young: the caller says to try again; "holds-data" for
 * an old row that never got one, which Forgot password repairs).
 */
export async function claimUnverifiedAccountForGoogle(
  db: Database,
  input: {
    email: string;
    /** Google's `sub`. */
    googleAccountId: string;
    name: string;
    image: string | null;
    signupSource: string | null;
    newAccountId: string;
  },
): Promise<GoogleClaimOutcome> {
  const email = input.email.toLowerCase();
  return db.transaction(async (tx) => {
    await lockAddress(tx, email);
    const { rows } = await tx.execute<{ id: string; young: boolean }>(
      sql`SELECT id, created_at > now() - make_interval(secs => ${SIGN_UP_BEING_CREATED_MS / 1000}) AS young
            FROM ${schema.users} WHERE email = ${email} AND email_verified = false FOR UPDATE`,
    );
    const userId = rows[0]?.id;
    if (!userId) return "nothing-to-claim";
    const taken = await tx
      .select({ id: schema.accounts.id })
      .from(schema.accounts)
      .where(
        and(
          eq(schema.accounts.providerId, "google"),
          eq(schema.accounts.accountId, input.googleAccountId),
        ),
      )
      .limit(1);
    const { holdsNothing, created } = await unverifiedAccountHoldings(tx, userId);
    if (!holdsNothing || taken.length > 0) return "holds-data";
    const now = new Date();
    const credentials = await tx
      .select({ id: schema.accounts.id })
      .from(schema.accounts)
      .where(and(eq(schema.accounts.userId, userId), eq(schema.accounts.providerId, "credential")));
    if (credentials.length === 0) {
      return rows[0]!.young ? "being-created" : "holds-data";
    }
    await tx.delete(schema.accounts).where(eq(schema.accounts.userId, userId));
    await tx
      .update(schema.users)
      .set({
        name: input.name,
        image: input.image,
        signupSource: input.signupSource,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })
      .where(eq(schema.users.id, userId));
    if (created.length > 0) {
      await tx
        .update(schema.organizations)
        .set({ name: personalOrganizationFor({ name: input.name, email }).name })
        .where(inArray(schema.organizations.id, created));
    }
    await revokeEverythingIn(tx, userId);
    await deleteSignUpProof(tx, userId);
    await forgetResetTokens(tx, userId);
    await tx.insert(schema.accounts).values({
      id: input.newAccountId,
      accountId: input.googleAccountId,
      providerId: "google",
      userId,
      createdAt: now,
      updatedAt: now,
    });
    return "claimed";
  });
}

/**
 * The provider id of the mark an account keeps of a Google identity that moved away from it.
 * No sign-in uses it; `accountId` is `<user id>:<the identity's sub>`.
 */
export const GOOGLE_MOVED_PROVIDER = "google-moved";

export interface GoogleSettlement {
  /** The identity was linked to another account, whose link is now only a mark. */
  moved: boolean;
  /** This account's earlier Google identity (linked, or one that moved away) was replaced. */
  replaced: boolean;
  /** The address of the account the identity moved away from, to tell it. */
  movedFrom: string | null;
  /** The account the identity belongs to now (null when there is none at its address). */
  userId: string | null;
}

/** Another request is settling the same identity; nothing was changed. */
export class GoogleIdentityBusyError extends Error {
  constructor() {
    super("google identity is being settled by another request");
    this.name = "GoogleIdentityBusyError";
  }
}

/** Postgres gave up on this transaction so that another could finish (deadlock, serialization). */
export function isTransactionConflict(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code;
    if (code === "40P01" || code === "40001") return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * One Google identity per account, and one account per Google identity (reviews of issue
 * #62: N3, then R2 and R3). Called for a Google identity that is verified and authoritative
 * for `email`, when a verified Shoko account exists at that address. In one transaction
 * under the address lock:
 *
 * - `moved`: the identity is still linked to ANOTHER account (its address changed at Google
 *   since). That link stops being a way to sign in and becomes a mark on the old account,
 *   which is otherwise untouched and stays reachable by its password or Forgot password;
 *   its address is told. The identity now belongs with the account of the address it holds
 *   today (Better Auth links it, or the next point repoints).
 * - `replaced`: this account is linked to a DIFFERENT Google identity. Google says the
 *   address is this identity's now (an address belongs to one Google account at a time), so
 *   the link is pointed at it and everything the earlier holder could still sign in with
 *   goes: every session, the account's password, and password links already sent. The caller
 *   signs the new holder in and tells the address. API keys and connected applications are
 *   NOT revoked: they belong to the organization's work, and the email says where to
 *   review them.
 *
 *   The same when the account has no Google identity but bears the mark of one that moved
 *   away (F2): whoever arrives next with a different identity is a new holder of the
 *   address, and what the earlier holder could sign in with goes before they are let in.
 *   Doing this at the time of the move instead would lock the person who moved out of an
 *   account they may still own; the mark defers it to the moment someone else proves the
 *   address.
 *
 * Nothing happens when the account has no Google identity and no such mark (Better Auth
 * links the first one) or already has this one.
 */
export async function settleGoogleIdentity(
  db: Database,
  input: { email: string; googleAccountId: string; newAccountId: string },
): Promise<GoogleSettlement> {
  const email = input.email.toLowerCase();
  const identity = and(
    eq(schema.accounts.providerId, "google"),
    eq(schema.accounts.accountId, input.googleAccountId),
  );
  // F5: the identity may sit on another account, whose address this transaction must lock
  // too. Every transaction here locks the addresses it needs in one order (sorted), so two
  // identities that swapped addresses cannot wait on each other. The other address is read
  // before locking and checked again under the locks.
  const [elsewhere] = await db
    .select({ email: schema.users.email })
    .from(schema.accounts)
    .innerJoin(schema.users, eq(schema.users.id, schema.accounts.userId))
    .where(identity)
    .limit(1);
  const addresses = [...new Set([email, elsewhere?.email ?? email])].sort();
  return db.transaction(async (tx) => {
    for (const address of addresses) await lockAddress(tx, address);
    const { rows } = await tx.execute<{ id: string }>(
      sql`SELECT id FROM ${schema.users} WHERE email = ${email} AND email_verified = true FOR UPDATE`,
    );
    const userId = rows[0]?.id ?? null;
    const none = { moved: false, replaced: false, movedFrom: null, userId };
    if (!userId) return none;
    const [held] = await tx
      .select({
        id: schema.accounts.id,
        userId: schema.accounts.userId,
        email: schema.users.email,
      })
      .from(schema.accounts)
      .innerJoin(schema.users, eq(schema.users.id, schema.accounts.userId))
      .where(identity)
      .limit(1);
    if (held?.userId === userId) return none;
    // The identity moved on to an address this transaction did not lock: someone else is
    // settling it right now. The caller says "press once more".
    if (held && !addresses.includes(held.email)) throw new GoogleIdentityBusyError();
    if (held) {
      // The old account keeps a mark of the identity that left it (not a way to sign in),
      // so that the NEXT Google identity to arrive there is treated as a replacement (F2).
      await tx
        .delete(schema.accounts)
        .where(
          and(
            eq(schema.accounts.userId, held.userId),
            eq(schema.accounts.providerId, GOOGLE_MOVED_PROVIDER),
          ),
        );
      await tx
        .update(schema.accounts)
        .set({
          providerId: GOOGLE_MOVED_PROVIDER,
          accountId: `${held.userId}:${input.googleAccountId}`,
          updatedAt: new Date(),
        })
        .where(eq(schema.accounts.id, held.id));
    }
    const moved = Boolean(held);
    const movedFrom = held?.email ?? null;
    const [linked] = await tx
      .select({ id: schema.accounts.id })
      .from(schema.accounts)
      .where(and(eq(schema.accounts.userId, userId), eq(schema.accounts.providerId, "google")))
      .limit(1);
    const marks = await tx
      .delete(schema.accounts)
      .where(
        and(
          eq(schema.accounts.userId, userId),
          eq(schema.accounts.providerId, GOOGLE_MOVED_PROVIDER),
        ),
      )
      .returning({ accountId: schema.accounts.accountId });
    // An identity that left this account and now comes back is no replacement.
    const leftBySomeoneElse = marks.some(
      (m) => m.accountId !== `${userId}:${input.googleAccountId}`,
    );
    if (!linked && !leftBySomeoneElse) return { moved, replaced: false, movedFrom, userId };
    if (linked) {
      await tx
        .update(schema.accounts)
        .set({ accountId: input.googleAccountId, updatedAt: new Date() })
        .where(eq(schema.accounts.id, linked.id));
    } else {
      // In the same commit as what is removed below, as for a claim: Better Auth then finds
      // the identity and signs it in.
      const now = new Date();
      await tx.insert(schema.accounts).values({
        id: input.newAccountId,
        accountId: input.googleAccountId,
        providerId: "google",
        userId,
        createdAt: now,
        updatedAt: now,
      });
    }
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, userId));
    await tx
      .delete(schema.accounts)
      .where(and(eq(schema.accounts.userId, userId), eq(schema.accounts.providerId, "credential")));
    await forgetResetTokens(tx, userId);
    return { moved, replaced: true, movedFrom, userId };
  });
}

/**
 * The personal organization of a new account is created after its user row, by a hook that
 * holds the name the sign-up asked for. If the account was taken over in between (by Google,
 * or re-claimed by another sign-up), that name is one an unproven party chose (second
 * review, N1). Under the address lock, so it cannot interleave with a takeover: rename the
 * organization to what the user row says now. Returns whether it was renamed.
 */
export async function alignPersonalOrganization(
  db: Database,
  input: { userId: string; organizationId: string },
): Promise<boolean> {
  const [first] = await db
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, input.userId))
    .limit(1);
  if (!first) return false;
  return db.transaction(async (tx) => {
    await lockAddress(tx, first.email);
    const [user] = await tx
      .select({ name: schema.users.name, email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, input.userId))
      .limit(1);
    if (!user) return false;
    const renamed = await tx
      .update(schema.organizations)
      .set({ name: personalOrganizationFor(user).name })
      .where(
        and(
          eq(schema.organizations.id, input.organizationId),
          sql`${schema.organizations.name} <> ${personalOrganizationFor(user).name}`,
        ),
      )
      .returning({ id: schema.organizations.id });
    return renamed.length > 0;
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
