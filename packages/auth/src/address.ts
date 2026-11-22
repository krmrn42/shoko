import { BASE_ERROR_CODES } from "better-auth";
import { APIError } from "better-auth/api";
import * as z from "zod";

/**
 * The one way Shoko turns a request's email address into a key (review 5, A): for budget
 * counters, the per-address lock and account lookups alike.
 *
 * Better Auth validates the raw string with `z.email()` (the same zod, 4.x) and then
 * lower-cases it. Shoko used to lower-case first, so U+212A KELVIN SIGN became an ASCII "k"
 * and spent the budget of an address Better Auth then refused to serve. Now an address is
 * keyed only if Better Auth will accept it as given, and only if it is ASCII (so no Unicode
 * case mapping can turn it into another address), and at most 254 characters.
 *
 * Fail closed (review 6, F1): when there is no key, the caller REFUSES the request itself
 * (`requireAddressKey`), with Better Auth's INVALID_EMAIL answer. It used to return early and
 * let Better Auth go on, so an address Better Auth accepts but Shoko does not key (over 320
 * characters) was served with no limit at all.
 */
const email = z.email();

/**
 * The longest address Shoko serves (RFC 5321's path limit, 256 octets, less the angle
 * brackets). Better Auth's z.email() has no cap; Shoko refuses longer ones itself.
 */
export const MAX_ADDRESS_LENGTH = 254;

export function addressKey(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > MAX_ADDRESS_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  if (!/^[\x00-\x7f]*$/.test(raw)) return null;
  if (!email.safeParse(raw).success) return null;
  return raw.toLowerCase();
}

/** `addressKey`, or Better Auth's 400 INVALID_EMAIL answer (review 6, F1: fail closed). */
export function requireAddressKey(raw: unknown): string {
  const key = addressKey(raw);
  if (key === null) throw APIError.from("BAD_REQUEST", BASE_ERROR_CODES.INVALID_EMAIL);
  return key;
}
