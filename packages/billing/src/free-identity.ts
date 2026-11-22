import { createHmac, hkdfSync } from "node:crypto";
import { sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";

/**
 * Who a free-plan budget belongs to (third security review, F4).
 *
 * The per-person daily budgets (150 MB of indexing, 10 new libraries) used to be keyed by
 * user id, so plus-addresses (`me+1@…`), Gmail's ignored dots, or deleting the account and
 * signing up again gave a fresh allowance. They are now keyed by the creator's ADDRESS
 * IDENTITY: the address lower-cased, without a `+tag`, and for gmail.com and googlemail.com
 * without dots (and with googlemail.com as gmail.com). Sign-up with such addresses is not
 * blocked; they simply share one budget.
 *
 * The key is an HMAC-SHA-256 of that identity with a key derived (HKDF) from
 * TOKEN_ENCRYPTION_KEY, which web and worker both hold: budget counters (`counters` rows,
 * kept for the UTC day) never contain the address, yet the same address gives the same key
 * after the account is deleted, so a deleted and re-created account keeps the day's count.
 *
 * Not covered: distinct real addresses (other domains, catch-all domains, other Gmail
 * accounts) are distinct identities. See kb/security-review.md, review 3, F4.
 */

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/** The address identity: lower-cased, `+tag` removed, Gmail dots removed. */
export function normalizeEmailIdentity(email: string): string {
  const address = email.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at <= 0) return address;
  let local = address.slice(0, at);
  let domain = address.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  if (GMAIL_DOMAINS.has(domain)) {
    local = local.replaceAll(".", "");
    domain = "gmail.com";
  }
  return `${local}@${domain}`;
}

/**
 * The HMAC key for identities, derived from TOKEN_ENCRYPTION_KEY (required in production
 * for web and worker). Without it (local development, tests) a fixed development key.
 */
export function freeIdentityKey(tokenEncryptionKey: Buffer | null | undefined): Buffer {
  const ikm = tokenEncryptionKey ?? Buffer.from("shoko-development-only-free-identity");
  return Buffer.from(hkdfSync("sha256", ikm, "shoko", "shoko-free-identity-v1", 32));
}

/** `id:<base64url HMAC>` of the address identity. */
export function emailIdentityKey(email: string, key: Buffer): string {
  return `id:${createHmac("sha256", key).update(normalizeEmailIdentity(email)).digest("base64url")}`;
}

export interface FreeOwner {
  /** Budget key: `id:<hmac>` of the creator's address, or `org:<id>` without a creator. */
  key: string;
  /** When the creator's account was created; null when unknown (no recorded creator). */
  accountCreatedAt: Date | null;
}

type Queryable = Pick<Database, "execute">;

/** Whose per-person free budgets `organizationId` draws on. */
export async function freeOwnerOf(
  db: Queryable,
  organizationId: string,
  key: Buffer,
): Promise<FreeOwner> {
  const { rows } = await db.execute<{ email: string | null; created_at: Date | string | null }>(
    // users.created_at is a timestamp without time zone holding UTC (Better Auth's schema).
    sql`SELECT u.email, u.created_at AT TIME ZONE 'UTC' AS created_at
          FROM ${schema.organizationStates} s
          JOIN ${schema.users} u ON u.id = s.created_by_user_id
         WHERE s.organization_id = ${organizationId}`,
  );
  const row = rows[0];
  if (!row?.email) return { key: `org:${organizationId}`, accountCreatedAt: null };
  return {
    key: emailIdentityKey(row.email, key),
    accountCreatedAt: row.created_at ? new Date(row.created_at) : null,
  };
}
