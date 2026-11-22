/**
 * Sign-up source: the optional `ref` (fallback `utm_source`) of the URL a person arrived on.
 * It is carried in the sign-up URL and form, stored once on `users.signup_source` and used
 * only to count where sign-ups came from. Pure and client-safe; the server re-checks every
 * value because the form is only a convenience.
 */
export const SIGNUP_SOURCE_MAX = 64;
const SIGNUP_SOURCE = /^[a-z0-9_-]+$/;

/** The value, lower-cased, if it is 1 to 64 characters of [a-z0-9_-]; otherwise null. */
export function parseSignupSource(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return v.length >= 1 && v.length <= SIGNUP_SOURCE_MAX && SIGNUP_SOURCE.test(v) ? v : null;
}

/** `ref` wins over `utm_source`; an invalid `ref` falls back rather than blocking sign-up. */
export function pickSignupSource(ref: unknown, utmSource: unknown): string | null {
  return parseSignupSource(ref) ?? parseSignupSource(utmSource);
}
