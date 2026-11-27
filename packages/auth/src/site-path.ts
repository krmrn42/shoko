/**
 * "A path on this site": the ONE check for every redirect target a caller supplies (the
 * `next` of the sign-in pages, Better Auth's `callbackURL`, `errorCallbackURL`,
 * `newUserCallbackURL` and `redirectTo`, a verification link's return path). Self-contained
 * on purpose: no import, usable in the browser and on the server.
 *
 * Three earlier holes in this area were all deny-lists that missed a form (`/\evil`,
 * `//evil`, `/<TAB>/evil`: browsers treat `\` as `/` and drop tabs and newlines, so each
 * becomes `//evil`). This is an allow-list. A target is accepted only if ALL of these hold,
 * and what is returned is the parsed, normalised path, never the input:
 *
 * 1. it is a string of 1 to 2000 characters, every one printable ASCII (0x21 to 0x7E) and
 *    none a backslash: no control character, no space, no DEL, no Unicode look-alike of a
 *    slash or a dot;
 * 2. it starts with exactly one `/`;
 * 3. percent-decoded once, twice and three times it still has no control character, no
 *    backslash and no leading `//` or `/\` (so `%09`, `%5C`, `%2F%2F` and their double
 *    encodings `%2509`… are refused, whoever decodes it later);
 * 4. the WHATWG URL parser, given the site's origin as base, puts it on that origin; and
 * 5. the normalised result (`pathname + search + hash`) still starts with exactly one `/`
 *    (`/.//evil` normalises to `//evil`).
 *
 * Returns the normalised path, or null. Callers decide what null means (a fallback page, a
 * refusal); none may redirect to the input.
 */

export const MAX_SITE_PATH_LENGTH = 2000;

const PRINTABLE_ASCII_NO_BACKSLASH = /^[\x21-\x5b\x5d-\x7e]+$/;
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;
const DECODE_ROUNDS = 3;

const oneLeadingSlash = (path: string) => path.startsWith("/") && !path.startsWith("//");

export function sitePath(target: unknown, origin: string): string | null {
  if (typeof target !== "string") return null;
  if (target.length === 0 || target.length > MAX_SITE_PATH_LENGTH) return null;
  if (!PRINTABLE_ASCII_NO_BACKSLASH.test(target) || !oneLeadingSlash(target)) return null;
  let decoded = target;
  for (let round = 0; round < DECODE_ROUNDS; round++) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      // Not valid percent-encoding at this depth: nothing further to decode.
      break;
    }
    if (next === decoded) break;
    decoded = next;
    if (CONTROL_OR_BACKSLASH.test(decoded) || !oneLeadingSlash(decoded)) return null;
  }
  let base: URL;
  let url: URL;
  try {
    base = new URL(origin);
    url = new URL(target, base);
  } catch {
    return null;
  }
  if (url.origin !== base.origin || url.username || url.password) return null;
  const path = `${url.pathname}${url.search}${url.hash}`;
  return oneLeadingSlash(path) ? path : null;
}
