/**
 * Where to go after sign-in or sign-up: a path on this site, never anywhere else
 * (security review L1). `/\evil.example` and `/<TAB>/evil.example` passed the old prefix
 * check because browsers treat `\` as `/` and strip tabs and newlines, turning them into
 * `//evil.example`. Here the value is resolved against the configured origin with the URL
 * parser browsers use, must stay on that origin, and may not contain a backslash or any
 * control character (raw or percent-encoded) at all.
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const FORBIDDEN = /[\\\u0000-\u001f\u007f]/;
const FORBIDDEN_ENCODED = /%(?:5c|[01][0-9a-f]|7f)/i;

export function safeNext(
  next: string | null | undefined,
  origin: string,
  fallback = "/app",
): string {
  if (typeof next !== "string" || next.length === 0 || next.length > 2000) return fallback;
  if (!next.startsWith("/") || next.startsWith("//")) return fallback;
  if (FORBIDDEN.test(next) || FORBIDDEN_ENCODED.test(next)) return fallback;
  let base: URL;
  let url: URL;
  try {
    base = new URL(origin);
    url = new URL(next, base);
  } catch {
    return fallback;
  }
  if (url.origin !== base.origin) return fallback;
  const path = `${url.pathname}${url.search}${url.hash}`;
  // The normalised path must still be a single-slash relative path.
  return path.startsWith("/") && !path.startsWith("//") ? path : fallback;
}
