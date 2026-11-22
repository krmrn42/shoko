import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";

/**
 * Which browser signed up (third security review, F1 and F2).
 *
 * A verification link must never activate a password that the person clicking it did not
 * set. The link reaches the inbox owner, but the password on a never-verified account was
 * chosen by whoever signed up last, which may be someone else. So sign-up hands the browser
 * a random secret in a first-party cookie (HttpOnly, SameSite=Lax, and `__Host-` with
 * Secure on https, so a sibling host or a network attacker cannot plant one) and stores
 * only its SHA-256, bound to the account and to its password credential.
 *
 * Opening the link in a browser that presents the secret for the account's current
 * credential verifies the address with that password and signs in. Any other browser
 * (another device, an in-app browser, a later sign-up for the address, a squatter's
 * sign-up) does not verify: it gets a page that asks for a password and posts it with the
 * link's token (holding the link proves the inbox). Choosing it verifies the address,
 * revokes everything the account had and signs in (server.ts). Nothing is created by
 * opening the link, so mail scanners and link previews cannot mint anything (review 4, R5).
 *
 * The proof is bound to the user, the credential row AND a digest of the password hash,
 * because a sign-up for a never-verified address keeps the user and credential ids and only
 * swaps the password (review 4, R1: deleting the user killed every link in the owner's
 * inbox). Swapping the password, replacing the proof, and verifying all run under one
 * per-address advisory lock (`lockAddress`), so a verification cannot pass the check for
 * one password and then verify another (review 4, R4).
 *
 * The squatter knows their own secret, so the cookie is safe only while nobody can set a
 * cookie in the owner's browser for this site: `__Host-` rules out sibling subdomains and
 * plain http; an XSS on the web origin could, but could then do far worse.
 *
 * Every sign-up response sets the cookie, also for an address that already has a verified
 * account (its secret is stored nowhere), so the response does not tell addresses apart.
 */

/** How long the browser keeps the secret. Links can be re-sent after the first 24 hours. */
export const SIGN_UP_PROOF_MAX_AGE_S = 7 * 24 * 60 * 60;

export function signUpProofCookieName(secure: boolean): string {
  return secure ? "__Host-shoko-sign-up" : "shoko-sign-up";
}

const hash = (secret: string) => createHash("sha256").update(secret).digest("base64url");

type Tx = Pick<Database, "execute" | "select" | "insert" | "delete" | "update">;

/**
 * Serialise everything that changes which password a never-verified address would get:
 * a sign-up re-claiming it, verification by link, choosing a password, a reset. Call inside
 * a transaction; the lock is released at commit.
 */
export async function lockAddress(tx: Pick<Database, "execute">, email: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`signup-address:${email.toLowerCase()}`}))`,
  );
}

/** The user's password credential (id and digest of its hash), or null. */
async function credentialOf(
  db: Pick<Database, "select">,
  userId: string,
): Promise<{ id: string; digest: string } | null> {
  const [row] = await db
    .select({ id: schema.accounts.id, password: schema.accounts.password })
    .from(schema.accounts)
    .where(and(eq(schema.accounts.userId, userId), eq(schema.accounts.providerId, "credential")))
    .limit(1);
  if (!row?.password) return null;
  return { id: row.id, digest: hash(row.password) };
}

export function newSignUpSecret(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Bind `secret` to `userId`'s current password credential, replacing any earlier proof for
 * that user. False when the user has no password credential.
 */
export async function storeSignUpProof(
  db: Tx,
  proof: { userId: string; secret: string },
): Promise<boolean> {
  const credential = await credentialOf(db, proof.userId);
  if (!credential) return false;
  const values = {
    accountId: credential.id,
    secretHash: hash(proof.secret),
    credentialDigest: credential.digest,
    createdAt: new Date(),
  };
  await db
    .insert(schema.signUpProofs)
    .values({ userId: proof.userId, ...values })
    .onConflictDoUpdate({ target: schema.signUpProofs.userId, set: values });
  return true;
}

/**
 * Bind the secret of the sign-up that CREATED `userId` (review 5, B). Under the address lock,
 * and only if nothing has happened since the creation: the account is unverified, has no
 * proof yet, and its credential still holds exactly the hash this sign-up created. A
 * re-claim that landed in between (it binds its own proof) wins, and nothing is stored, so
 * the creator's browser never gets bound to someone else's password.
 */
export async function storeCreatorProof(
  db: Database,
  proof: { userId: string; email: string; passwordHash: string; secret: string },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockAddress(tx, proof.email);
    const { rows } = await tx.execute<{ verified: boolean }>(
      sql`SELECT email_verified AS verified FROM ${schema.users} WHERE id = ${proof.userId} FOR UPDATE`,
    );
    if (!rows[0] || rows[0].verified) return false;
    const [existing] = await tx
      .select({ userId: schema.signUpProofs.userId })
      .from(schema.signUpProofs)
      .where(eq(schema.signUpProofs.userId, proof.userId))
      .limit(1);
    if (existing) return false;
    const credential = await credentialOf(tx, proof.userId);
    if (!credential || credential.digest !== hash(proof.passwordHash)) return false;
    await tx.insert(schema.signUpProofs).values({
      userId: proof.userId,
      accountId: credential.id,
      secretHash: hash(proof.secret),
      credentialDigest: credential.digest,
    });
    return true;
  });
}

/** The value of cookie `name` in a Cookie header, or null. */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at === -1) continue;
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim() || null;
  }
  return null;
}

/**
 * Whether `secret` is the one stored for `userId`'s current password: the proof's credential
 * row must be the user's password credential and its password hash unchanged since.
 */
export async function signUpProofMatches(
  db: Pick<Database, "select">,
  userId: string,
  secret: string | null,
): Promise<boolean> {
  if (!secret || secret.length > 256) return false;
  const [proof] = await db
    .select({
      accountId: schema.signUpProofs.accountId,
      secretHash: schema.signUpProofs.secretHash,
      credentialDigest: schema.signUpProofs.credentialDigest,
    })
    .from(schema.signUpProofs)
    .where(eq(schema.signUpProofs.userId, userId))
    .limit(1);
  const credential = await credentialOf(db, userId);
  if (!proof || !credential) return false;
  const same = (x: string, y: string) => {
    const a = Buffer.from(x);
    const b = Buffer.from(y);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  return (
    proof.accountId === credential.id &&
    same(proof.credentialDigest, credential.digest) &&
    same(proof.secretHash, hash(secret))
  );
}

/** Forget the proof (the address is verified, by link or by choosing a password). */
export async function deleteSignUpProof(
  db: Pick<Database, "delete">,
  userId: string,
): Promise<void> {
  await db.delete(schema.signUpProofs).where(eq(schema.signUpProofs.userId, userId));
}
