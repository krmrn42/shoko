/**
 * "A path on this site": the ONE check for every redirect target a caller supplies (the
 * `next` of the sign-in pages, Better Auth's `callbackURL`, `errorCallbackURL`,
 * `newUserCallbackURL` and `redirectTo`, a verification link's return path). Self-contained
 * on purpose: no import, usable in the browser and on the server.
 *
 * Earlier holes in this area were all deny-lists that missed a form (`/\evil`, `//evil`,
 * `/<TAB>/evil`: browsers treat `\` as `/` and drop tabs and newlines, so each becomes
 * `//evil`). This is an allow-list. A text is acceptable only if ALL of these hold:
 *
 * 1. it is a string of 1 to 2000 characters, every one printable ASCII (0x21 to 0x7E) and
 *    none a backslash: no control character, no space, no DEL, no Unicode look-alike of a
 *    slash or a dot;
 * 2. it starts with exactly one `/`;
 * 3. every `%` begins a well-formed escape (`%` and two hex digits);
 * 4. with its escapes decoded once, twice and three times it still has no control
 *    character, no backslash and no leading `//`, and the URL parser's normal form of each
 *    decoded text still starts with one `/` (so `%09`, `%5C`, `%2F%2F`, their double
 *    encodings `%2509`…, and `%252e//host`, which decodes to a dot segment in front of two
 *    slashes, are refused, whoever decodes and normalises it later). The decoding is byte
 *    by byte and cannot fail, so nothing skips this check;
 * 5. the WHATWG URL parser, given the site's origin as base, puts it on that origin, with
 *    no user name or password.
 *
 * What is returned is the parser's normalised `pathname + search + hash`, never the input,
 * and only once that normalised text ITSELF passes rules 1 to 5 and normalises to itself:
 * the parser removes dot segments, encoded ones too (`/%2e/%2fevil` becomes `/%2fevil`), so a
 * check of the input alone says nothing about the result. Hence the function is idempotent:
 * whatever it returns, it accepts again and returns unchanged.
 *
 * Returns the normalised path, or null. Callers decide what null means (a fallback page, a
 * refusal); none may redirect to the input.
 */

export const MAX_SITE_PATH_LENGTH = 2000;

const PRINTABLE_ASCII_NO_BACKSLASH = /^[\x21-\x5b\x5d-\x7e]+$/;
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;
const MALFORMED_ESCAPE = /%(?![0-9A-Fa-f]{2})/;
const ESCAPE = /%([0-9A-Fa-f]{2})/g;
const DECODE_ROUNDS = 3;
/** The parser's normal form is reached in one step; a few more are allowed, then refused. */
const NORMALISE_ROUNDS = 4;

const PROBE = "http://site.invalid";

const oneLeadingSlash = (path: string) => path.startsWith("/") && !path.startsWith("//");

/** Every escape replaced by the byte it stands for. Never fails, whatever the bytes. */
const decodeEscapes = (text: string) =>
  text.replace(ESCAPE, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/** Whether the URL parser's normal form of `text`, as a path on some site, keeps one slash. */
function normalisesToOneSlash(text: string): boolean {
  try {
    const url = new URL(text, PROBE);
    return url.origin === PROBE && oneLeadingSlash(url.pathname);
  } catch {
    return false;
  }
}

/** Rules 1 to 4. */
function acceptableText(text: string): boolean {
  if (text.length === 0 || text.length > MAX_SITE_PATH_LENGTH) return false;
  if (!PRINTABLE_ASCII_NO_BACKSLASH.test(text) || !oneLeadingSlash(text)) return false;
  if (MALFORMED_ESCAPE.test(text)) return false;
  let decoded = text;
  for (let round = 0; round < DECODE_ROUNDS; round++) {
    const next = decodeEscapes(decoded);
    if (next === decoded) break;
    decoded = next;
    if (CONTROL_OR_BACKSLASH.test(decoded) || !oneLeadingSlash(decoded)) return false;
    // ...and whoever decodes it and then normalises it must still hold one leading slash:
    // `/%252e//evil` decodes to `/%2e//evil`, which a parser turns into `//evil`.
    if (!normalisesToOneSlash(decoded)) return false;
  }
  return true;
}

export function sitePath(target: unknown, origin: string): string | null {
  if (typeof target !== "string") return null;
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    return null;
  }
  let current = target;
  for (let round = 0; round < NORMALISE_ROUNDS; round++) {
    if (!acceptableText(current)) return null;
    let url: URL;
    try {
      url = new URL(current, base);
    } catch {
      return null;
    }
    if (url.origin !== base.origin || url.username || url.password) return null;
    const normalised = `${url.pathname}${url.search}${url.hash}`;
    // A fixed point: this text passed every rule and is its own normal form.
    if (normalised === current) return current;
    current = normalised;
  }
  return null;
}
