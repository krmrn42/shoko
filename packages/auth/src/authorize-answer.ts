/**
 * Where an answer of the authorization endpoint sends the browser (issue #113). Better Auth
 * answers a navigation with a redirect (a thrown Better Call error that carries a
 * `Location`), and a fetch or a request that accepts JSON with `{ redirect: true, url }`.
 */
export interface AuthorizeAnswer {
  url: string;
  /** The answer is `{ redirect, url }`, not a `Location`. */
  json: boolean;
}

export function authorizeAnswer(returned: unknown): AuthorizeAnswer | null {
  if (!returned || typeof returned !== "object") return null;
  const headers = (returned as { headers?: unknown }).headers;
  const location = headers instanceof Headers ? headers.get("location") : null;
  if (location) return { url: location, json: false };
  const { redirect, url } = returned as { redirect?: unknown; url?: unknown };
  if (redirect === true && typeof url === "string" && url) return { url, json: true };
  return null;
}

/** Whether `url` leaves the site at `webUrl`: another origin, or one that does not parse. */
export function leavesSite(url: string, webUrl: string): boolean {
  try {
    return new URL(url, webUrl).origin !== new URL(webUrl).origin;
  } catch {
    return true;
  }
}

/** An OAuth error code as RFC 6749 spells Better Auth's: lowercase words joined by `_`. */
const ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const FALLBACK = "invalid_request";

/**
 * The OAuth error an answer for the client carries, to name on Shoko's error page: the last
 * `error` of its query or, failing that, of its fragment. For an answer in the query that
 * is Better Auth's own (it appends after whatever the registered address holds). For one in
 * the fragment, a client registered with `?error=<code>` in its address picks the code shown
 * instead; that gains nothing, since anyone can link `/auth-error?error=<code>` directly, and
 * the page words only codes it lists (review of PR #308). Anything that is not a plain error
 * code, or no error at all, is `invalid_request`: the page never shows text from the request.
 */
export function errorCodeOf(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return FALLBACK;
  }
  const code =
    parsed.searchParams.getAll("error").pop() ??
    new URLSearchParams(parsed.hash.slice(1)).getAll("error").pop();
  return code && ERROR_CODE.test(code) ? code : FALLBACK;
}
