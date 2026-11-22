import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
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
 * (another device, an in-app browser, a replaced account, a squatter's sign-up) does not
 * verify: it is sent to choose a password with a one-time reset token minted on the spot
 * (holding the link proves the inbox as a reset link does). Choosing it verifies the
 * address, revokes everything the account had and signs in (server.ts).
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

export function newSignUpSecret(): string {
  return randomBytes(32).toString("base64url");
}

/** Bind `secret` to the account just created (replacing any earlier proof for it). */
export async function storeSignUpProof(
  db: Database,
  proof: { userId: string; accountId: string; secret: string },
): Promise<void> {
  const secretHash = hash(proof.secret);
  await db
    .insert(schema.signUpProofs)
    .values({ userId: proof.userId, accountId: proof.accountId, secretHash })
    .onConflictDoUpdate({
      target: schema.signUpProofs.userId,
      set: { accountId: proof.accountId, secretHash, createdAt: new Date() },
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
 * Whether `secret` is the one stored for `userId`'s current password credential. The
 * credential is Better Auth's `credential` account row of that user; a proof bound to any
 * other row (or to none) does not count.
 */
export async function signUpProofMatches(
  db: Database,
  userId: string,
  secret: string | null,
): Promise<boolean> {
  if (!secret || secret.length > 256) return false;
  const rows = await db
    .select({ secretHash: schema.signUpProofs.secretHash })
    .from(schema.signUpProofs)
    .innerJoin(
      schema.accounts,
      and(
        eq(schema.accounts.id, schema.signUpProofs.accountId),
        eq(schema.accounts.userId, schema.signUpProofs.userId),
        eq(schema.accounts.providerId, "credential"),
      ),
    )
    .where(eq(schema.signUpProofs.userId, userId))
    .limit(1);
  const stored = rows[0]?.secretHash;
  if (!stored) return false;
  const a = Buffer.from(stored);
  const b = Buffer.from(hash(secret));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Forget the proof (the address is verified, by link or by choosing a password). */
export async function deleteSignUpProof(db: Database, userId: string): Promise<void> {
  await db.delete(schema.signUpProofs).where(eq(schema.signUpProofs.userId, userId));
}
