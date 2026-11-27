import { randomUUID } from "node:crypto";
import { and, eq, gt, isNotNull, ne, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { lockAddress } from "./sign-up-proof";

/**
 * The ways into an account, as their owner sees and manages them (issue #87, D26).
 *
 * An account can have a password and several Google identities. A Google identity is linked
 * by signing in with it (the gate in google.ts decides); nothing links or unlinks by
 * request. Here is what Settings shows of them and the one thing a person can do there:
 * REMOVE a Google identity, and allow a removed one again.
 *
 * - **What identifies an identity.** Google's `sub` is opaque, and every identity of an
 *   account has the account's address (the gate links nothing else), so the address tells
 *   none apart. Shoko keeps the NAME Google reported when it first saw the identity, the day
 *   it was linked (`accounts.created_at`) and when it last signed in, and marks the one that
 *   started the session looking at the list.
 * - **Proof.** A session cookie alone removes nothing and allows nothing (review 1 of PR
 *   #64: a borrowed session replaced a password through Better Auth's unlink). The person
 *   proves a way in that STAYS after the change: the account's password, or a sign-in a few
 *   minutes old with a Google identity linked to the account other than the one being
 *   removed. So an account never loses its last way in, and never keeps only ways its
 *   person cannot use: with two Google identities and no password, removing one means
 *   signing in with the other first.
 * - **Sessions.** Removing an identity ends every session of the account except the one
 *   that proved itself: that includes every session the removed identity started, and any
 *   left over from before sessions recorded how they started.
 * - **Other browsers.** With linking, an earlier holder's sessions keep working and nobody
 *   sees them. Settings says how many other sessions the account has and ends them all on
 *   request, with the same proof. No list, no device details.
 * - **No session for an identity that is not a way in at that moment** (review of PR #97,
 *   L1). A Google callback does not hold the address lock while Better Auth looks up, links
 *   and inserts. So the two writes it makes are checked again under that lock once they
 *   exist: a link made for an identity that was removed meanwhile is deleted
 *   (`refuseRemovedGoogleLink`), and a session whose identity is no longer linked is deleted
 *   before the response that would carry its cookie is sent (`confirmGoogleSession`).
 * - **A removed identity stays removed.** It is still verified and authoritative for the
 *   address as far as Google says, so without a record its next sign-in would link it
 *   again. The record goes when the owner allows the identity again (same proof), and with
 *   the account.
 */

/**
 * How often an account may allow removed Google identities again per hour (second review of
 * PR #97, N1). Remove, allow again, sign in again is the loop that sends identity emails
 * without end, and "Allow again" is the one step it cannot do without and the one that is
 * no security action: so it is bounded, and a removal never is.
 */
export const ALLOW_AGAIN_PER_HOUR = 3;

/**
 * How many Google identities one account can hold (fifth review of PR #97). Without a
 * bound, an account could collect them without end, and with them the removals and
 * additions its address is always emailed about. Ten is far more than a person has for one
 * address (one, or two while an organization moves to a new Workspace).
 */
export const MAX_GOOGLE_IDENTITIES = 10;
/** New links (first or repeated) one account accepts in an hour. */
export const GOOGLE_IDENTITIES_ADDED_PER_HOUR = 10;
/**
 * How many removal records an account keeps. A removal is never refused: when one more
 * would be kept, the OLDEST record goes, and that Google account is then no longer refused
 * (it would be added again, with an email, if it signed in and Google still called it
 * authoritative for the address).
 */
export const MAX_REMOVED_GOOGLE_IDENTITIES = 10;

/** How many Google identities are linked to the account, and whether this one is. */
export async function linkedGoogleIdentities(
  db: Pick<Database, "select">,
  input: { userId: string; googleAccountId: string },
): Promise<{ count: number; linked: boolean }> {
  const rows = await db
    .select({ googleAccountId: schema.accounts.accountId })
    .from(schema.accounts)
    .where(and(eq(schema.accounts.userId, input.userId), eq(schema.accounts.providerId, "google")));
  return {
    count: rows.length,
    linked: rows.some((r) => r.googleAccountId === input.googleAccountId),
  };
}

/** How old a Google sign-in may be to count as proof for removing or allowing an identity. */
export const GOOGLE_PROOF_MAX_AGE_MS = 5 * 60_000;

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** How the person may prove themselves for one change, or why they cannot. */
export type IdentityProof =
  /** The session was started moments ago by another linked Google identity: nothing to enter. */
  | "google"
  /** The account's password is asked for. */
  | "password"
  /** No password: sign in with another linked Google identity first. */
  | "google-needed";

export interface LinkedGoogleIdentity {
  /** The `accounts.id` of the link (what the remove endpoint takes). */
  id: string;
  /** As Google reported it; empty when Shoko has none (linked before it kept one). */
  name: string;
  addedAt: Date;
  lastUsedAt: Date | null;
  /** This session was started by a sign-in with it. */
  current: boolean;
  /** Null when it is the account's only way in. */
  removal: IdentityProof | null;
}

export interface RemovedGoogleIdentity {
  /** The `google_identities.id` of the record (what the allow endpoint takes). */
  id: string;
  name: string;
  removedAt: Date;
  allowing: IdentityProof;
}

export interface SignInMethods {
  password: boolean;
  google: LinkedGoogleIdentity[];
  removed: RemovedGoogleIdentity[];
  /** Sessions of the account other than the one looking, not yet expired. */
  otherSessions: number;
  /** The proof "Sign out everywhere else" takes. */
  signingOutOthers: IdentityProof;
}

interface SessionProof {
  /** The linked Google identity (`accounts.id`) that started the session moments ago. */
  freshGoogleAccountId: string | null;
  /** The Google identity that started the session, however long ago. */
  googleAccountId: string | null;
}

async function sessionProof(
  db: Pick<Database, "select">,
  input: { userId: string; sessionId: string | null; now: Date },
): Promise<SessionProof> {
  if (!input.sessionId) return { freshGoogleAccountId: null, googleAccountId: null };
  const [session] = await db
    .select({
      googleAccountId: schema.sessions.googleAccountId,
      createdAt: schema.sessions.createdAt,
    })
    .from(schema.sessions)
    .where(and(eq(schema.sessions.id, input.sessionId), eq(schema.sessions.userId, input.userId)))
    .limit(1);
  const googleAccountId = session?.googleAccountId ?? null;
  const fresh =
    session != null && input.now.getTime() - session.createdAt.getTime() <= GOOGLE_PROOF_MAX_AGE_MS;
  return { googleAccountId, freshGoogleAccountId: fresh ? googleAccountId : null };
}

/** The account's linked Google rows with what Shoko knows of each. */
function linkedGoogle(db: Pick<Database, "select">, userId: string) {
  return db
    .select({
      id: schema.accounts.id,
      googleAccountId: schema.accounts.accountId,
      addedAt: schema.accounts.createdAt,
      name: schema.googleIdentities.name,
      lastUsedAt: schema.googleIdentities.lastUsedAt,
    })
    .from(schema.accounts)
    .leftJoin(
      schema.googleIdentities,
      and(
        eq(schema.googleIdentities.userId, schema.accounts.userId),
        eq(schema.googleIdentities.googleAccountId, schema.accounts.accountId),
      ),
    )
    .where(and(eq(schema.accounts.userId, userId), eq(schema.accounts.providerId, "google")))
    .orderBy(schema.accounts.createdAt, schema.accounts.id);
}

async function passwordHashOf(db: Pick<Database, "select">, userId: string) {
  const rows = await db
    .select({ password: schema.accounts.password })
    .from(schema.accounts)
    .where(and(eq(schema.accounts.userId, userId), eq(schema.accounts.providerId, "credential")));
  return rows.find((r) => Boolean(r.password))?.password ?? null;
}

/**
 * Every way into the account, for Settings: whether it has a password, each linked Google
 * identity, and the ones its owner removed. `sessionId` is the session looking at the list.
 */
export async function listSignInMethods(
  db: Database,
  input: { userId: string; sessionId: string | null; now?: Date },
): Promise<SignInMethods> {
  const now = input.now ?? new Date();
  const [password, linked, removed, proof, sessions] = await Promise.all([
    passwordHashOf(db, input.userId).then(Boolean),
    linkedGoogle(db, input.userId),
    db
      .select({
        id: schema.googleIdentities.id,
        name: schema.googleIdentities.name,
        removedAt: schema.googleIdentities.removedAt,
      })
      .from(schema.googleIdentities)
      .where(
        and(
          eq(schema.googleIdentities.userId, input.userId),
          isNotNull(schema.googleIdentities.removedAt),
        ),
      )
      .orderBy(schema.googleIdentities.removedAt),
    sessionProof(db, { ...input, now }),
    db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(and(eq(schema.sessions.userId, input.userId), gt(schema.sessions.expiresAt, now))),
  ]);
  // A fresh sign-in counts only while its identity is still linked.
  const freshId = linked.some((g) => g.id === proof.freshGoogleAccountId)
    ? proof.freshGoogleAccountId
    : null;
  const proofFor = (target: string | null): IdentityProof | null => {
    if (freshId && freshId !== target) return "google";
    if (password) return "password";
    return linked.some((g) => g.id !== target) ? "google-needed" : null;
  };
  // For a change that removes no way in. An account always has a way in, so there is
  // always a proof to give.
  const anyProof = proofFor(null) ?? "google-needed";
  return {
    password,
    google: linked.map((g) => ({
      id: g.id,
      name: g.name ?? "",
      addedAt: g.addedAt,
      lastUsedAt: g.lastUsedAt,
      current: g.id === proof.googleAccountId,
      removal: proofFor(g.id),
    })),
    removed: removed.map((r) => ({
      id: r.id,
      name: r.name,
      removedAt: r.removedAt!,
      allowing: anyProof,
    })),
    otherSessions: sessions.filter((s) => s.id !== input.sessionId).length,
    signingOutOthers: anyProof,
  };
}

/** Whether the owner of `userId` removed this Google identity (the gate refuses it then). */
export async function googleIdentityRemoved(
  db: Pick<Database, "select">,
  input: { userId: string; googleAccountId: string },
): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.googleIdentities.id })
    .from(schema.googleIdentities)
    .where(
      and(
        eq(schema.googleIdentities.userId, input.userId),
        eq(schema.googleIdentities.googleAccountId, input.googleAccountId),
        isNotNull(schema.googleIdentities.removedAt),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * A sign-in with a Google identity is about to start a session: remember that it was used
 * (and its name, the first time Shoko sees it), and return the `accounts.id` of its link
 * for the session to carry. Null when the identity is not linked to this account.
 */
export async function recordGoogleSignIn(
  db: Database,
  input: { userId: string; googleAccountId: string; name: string; now?: Date },
): Promise<string | null> {
  const [link] = await db
    .select({ id: schema.accounts.id })
    .from(schema.accounts)
    .where(
      and(
        eq(schema.accounts.userId, input.userId),
        eq(schema.accounts.providerId, "google"),
        eq(schema.accounts.accountId, input.googleAccountId),
      ),
    )
    .limit(1);
  if (!link) return null;
  const now = input.now ?? new Date();
  await db
    .insert(schema.googleIdentities)
    .values({
      id: randomUUID(),
      userId: input.userId,
      googleAccountId: input.googleAccountId,
      name: input.name,
      lastUsedAt: now,
    })
    .onConflictDoUpdate({
      target: [schema.googleIdentities.userId, schema.googleIdentities.googleAccountId],
      set: {
        lastUsedAt: now,
        // The name as first reported stays; one linked before names were kept gets it now.
        name: sql`CASE WHEN ${schema.googleIdentities.name} = '' THEN excluded.name ELSE ${schema.googleIdentities.name} END`,
      },
    });
  return link.id;
}

/** What the person offered as proof beyond the session cookie. */
export interface OfferedProof {
  userId: string;
  /** The session making the request. */
  sessionId: string;
  /**
   * Set when a password was offered and matched the account's hash, which is passed here so
   * the change happens only if that hash is still the account's.
   */
  verifiedPasswordHash: string | null;
  now?: Date;
}

export type IdentityChangeRefusal = "proof-required" | "not-found" | "no-account" | "too-many";
/** What became of a change; `name` is the Google account's, for the notice to the address. */
export type IdentityChange =
  { done: true; name: string } | { done: false; why: IdentityChangeRefusal };
const refused = (why: IdentityChangeRefusal): IdentityChange => ({ done: false, why });

/**
 * Under the address lock, with the user row locked: whether the offered proof is a way in
 * that the account has now and will keep without `target` (an `accounts.id`, or null when
 * nothing is being removed).
 */
async function proofHolds(tx: Tx, proof: OfferedProof, target: string | null): Promise<boolean> {
  if (proof.verifiedPasswordHash) {
    return (await passwordHashOf(tx, proof.userId)) === proof.verifiedPasswordHash;
  }
  const session = await sessionProof(tx, {
    userId: proof.userId,
    sessionId: proof.sessionId,
    now: proof.now ?? new Date(),
  });
  const fresh = session.freshGoogleAccountId;
  if (!fresh || fresh === target) return false;
  const [link] = await tx
    .select({ id: schema.accounts.id })
    .from(schema.accounts)
    .where(
      and(
        eq(schema.accounts.id, fresh),
        eq(schema.accounts.userId, proof.userId),
        eq(schema.accounts.providerId, "google"),
      ),
    )
    .limit(1);
  return Boolean(link);
}

/** Run `change` with the account's address locked and its user row held. */
async function withAccountLocked<T>(
  db: Database,
  userId: string,
  change: (tx: Tx) => Promise<T>,
): Promise<T | null> {
  const [first] = await db
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!first) return null;
  return db.transaction(async (tx) => {
    await lockAddress(tx, first.email);
    const { rows } = await tx.execute<{ id: string }>(
      sql`SELECT id FROM ${schema.users} WHERE id = ${userId} AND email = ${first.email} FOR UPDATE`,
    );
    return rows.length === 0 ? null : change(tx);
  });
}

/**
 * Remove the Google identity linked as `accountId` from the account of `proof.userId`, in
 * one transaction: the link goes, the identity is remembered as removed, and every session
 * but the proving one ends. Nothing changes unless the proof holds. The proof is a way in
 * other than the one being removed, read under the same lock, so the last way in cannot be
 * removed: whoever asks for that gets "proof-required". An id that is not a Google identity
 * of THIS account is "not-found", whoever's it is.
 */
export async function removeGoogleIdentity(
  db: Database,
  proof: OfferedProof,
  accountId: string,
): Promise<IdentityChange> {
  const change = await withAccountLocked(db, proof.userId, async (tx) => {
    if (!(await proofHolds(tx, proof, accountId))) return refused("proof-required");
    const linked = await linkedGoogle(tx, proof.userId);
    const target = linked.find((g) => g.id === accountId);
    if (!target) return refused("not-found");
    const now = proof.now ?? new Date();
    await tx.delete(schema.accounts).where(eq(schema.accounts.id, target.id));
    await tx
      .insert(schema.googleIdentities)
      .values({
        id: randomUUID(),
        userId: proof.userId,
        googleAccountId: target.googleAccountId,
        removedAt: now,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [schema.googleIdentities.userId, schema.googleIdentities.googleAccountId],
        // What stays of a removed identity is what refusing it and recognising it take:
        // Google's id, the name and when it was removed. When Shoko first recorded it and
        // when it was last used are not kept.
        set: { removedAt: now, createdAt: now, lastUsedAt: null },
      });
    // At most MAX_REMOVED_GOOGLE_IDENTITIES records: the oldest go.
    await tx.execute(sql`
      DELETE FROM ${schema.googleIdentities}
       WHERE user_id = ${proof.userId} AND removed_at IS NOT NULL AND id NOT IN (
         SELECT id FROM ${schema.googleIdentities}
          WHERE user_id = ${proof.userId} AND removed_at IS NOT NULL
          ORDER BY removed_at DESC, id LIMIT ${MAX_REMOVED_GOOGLE_IDENTITIES})`);
    await endOtherSessions(tx, proof);
    return { done: true as const, name: target.name ?? "" };
  });
  return change ?? refused("no-account");
}

function endOtherSessions(tx: Tx, proof: OfferedProof) {
  return tx
    .delete(schema.sessions)
    .where(and(eq(schema.sessions.userId, proof.userId), ne(schema.sessions.id, proof.sessionId)))
    .returning({ id: schema.sessions.id });
}

/**
 * Allow a removed Google identity again (`identityId` is its record): the record goes, and
 * the identity is linked the next time it signs in, if Google still says it holds the
 * address. Same proof as removing.
 */
export async function allowGoogleIdentity(
  db: Database,
  proof: OfferedProof,
  identityId: string,
): Promise<IdentityChange> {
  const change = await withAccountLocked(db, proof.userId, async (tx) => {
    if (!(await proofHolds(tx, proof, null))) return refused("proof-required");
    const record = and(
      eq(schema.googleIdentities.id, identityId),
      eq(schema.googleIdentities.userId, proof.userId),
      isNotNull(schema.googleIdentities.removedAt),
    );
    const [found] = await tx
      .select({ name: schema.googleIdentities.name })
      .from(schema.googleIdentities)
      .where(record)
      .limit(1);
    if (!found) return refused("not-found");
    // Counted here, under the account's lock and only once the proof held and the record
    // was found: exact however many are sent together, and nothing a request without
    // proof can spend.
    const place = await consumeCounter(tx, {
      key: `identity-allow-again:${proof.userId}`,
      windowMs: 60 * 60_000,
      max: ALLOW_AGAIN_PER_HOUR,
      now: proof.now,
    });
    if (!place.allowed) return refused("too-many");
    await tx.delete(schema.googleIdentities).where(record);
    return { done: true as const, name: found.name };
  });
  return change ?? refused("no-account");
}

/**
 * End every session of the account except the proving one ("Sign out everywhere else").
 * Same proof as removing an identity. Returns how many ended, or why none did.
 */
export async function signOutOtherSessions(
  db: Database,
  proof: OfferedProof,
): Promise<SessionsEnded> {
  const change = await withAccountLocked(db, proof.userId, async (tx): Promise<SessionsEnded> => {
    if (!(await proofHolds(tx, proof, null))) return { done: false, why: "proof-required" };
    return { done: true, ended: (await endOtherSessions(tx, proof)).length };
  });
  return change ?? { done: false, why: "no-account" };
}
export type SessionsEnded =
  { done: true; ended: number } | { done: false; why: IdentityChangeRefusal };

/**
 * Better Auth has just linked a Google identity to an account (review of PR #97, L1). Under
 * the address lock: if the account's owner removed that identity (the removal committed
 * after the callback had looked), the link is deleted again and the answer is true.
 */
export async function refuseRemovedGoogleLink(
  db: Database,
  input: { userId: string; accountId: string; googleAccountId: string },
): Promise<boolean> {
  const undone = await withAccountLocked(db, input.userId, async (tx) => {
    if (!(await googleIdentityRemoved(tx, input))) return false;
    await tx.delete(schema.accounts).where(eq(schema.accounts.id, input.accountId));
    return true;
  });
  return undone ?? true;
}

/**
 * A Google sign-in has just inserted its session (L1). Under the address lock, which a
 * removal holds from its check to its commit: the session stays only if its identity is
 * linked to the account now; otherwise it is deleted, before the response that would carry
 * its cookie exists, and the answer is false.
 */
export async function confirmGoogleSession(
  db: Database,
  input: { userId: string; sessionId: string; googleAccountId: string },
): Promise<boolean> {
  const kept = await withAccountLocked(db, input.userId, async (tx) => {
    const [link] = await tx
      .select({ id: schema.accounts.id })
      .from(schema.accounts)
      .where(
        and(
          eq(schema.accounts.userId, input.userId),
          eq(schema.accounts.providerId, "google"),
          eq(schema.accounts.accountId, input.googleAccountId),
        ),
      )
      .limit(1);
    if (link) return true;
    await tx.delete(schema.sessions).where(eq(schema.sessions.id, input.sessionId));
    return false;
  });
  return kept ?? false;
}

/** The account's current password hash, for checking an offered password against. */
export async function currentPasswordHash(
  db: Pick<Database, "select">,
  userId: string,
): Promise<string | null> {
  return passwordHashOf(db, userId);
}
