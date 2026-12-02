/**
 * The URLs that carry a credential in their path or query: verification and reset tokens,
 * invitation ids, a provider's authorization code and state. One list for every place that
 * must treat them apart:
 *
 * - proxy.ts never passes one on as a referrer (review 4, R5).
 * - infra/logging.tf drops their Cloud Run request-log entries (test/proxy.test.ts holds the
 *   two to one list).
 * - Analytics sends nothing from them (issue #259, lib/analytics/pages.ts).
 */
export function urlCarriesCredential(pathname: string, search: string): boolean {
  return (
    /[?&]token=/.test(search) ||
    pathname.startsWith("/accept-invitation/") ||
    // Issue #95: sign-in with Google's code, state and Workspace domain (`hd`), at Better
    // Auth's callback for any social provider.
    pathname.startsWith("/api/auth/callback/") ||
    // D24: GitHub's authorization code and state.
    pathname === "/api/github/callback" ||
    // D25: a connection provider's authorization code and state.
    /^\/api\/connections\/[^/]+\/callback$/.test(pathname)
  );
}
