import { isSafeUrlScheme } from "@better-auth/core/utils/url";

/**
 * Sends the browser where an auth answer says to go, and says whether it did (issue #494).
 *
 * Better Auth answers a call made with `fetch` that should end somewhere else with
 * `{ redirect: true, url }` instead of a 302: Allow and Deny (the application's address,
 * with a code or an error), a sign-in that continues an authorization (the consent page,
 * or the application's address when the client was approved before), and "Continue with
 * Google" (Google). Its client would follow such an answer by itself; Shoko's is built
 * without that (`@shoko/auth/client`), so this is the one place that does. When both did,
 * the browser went to the application's address twice, and a program on the person's
 * computer that stops listening after the first request showed "This site can't be
 * reached" after a connection that had worked.
 *
 * The condition is Better Auth's own: an answer that says `redirect: true`, with a `url`
 * whose scheme is not one that runs or embeds content (`javascript:`, `data:`,
 * `vbscript:`). An application's own scheme (`cursor://…`) is followed. Anything else
 * sends the browser nowhere, and the caller says what to do next.
 */
export function followAuthRedirect(data: unknown): boolean {
  const answer = data as { redirect?: unknown; url?: unknown } | null | undefined;
  const url = answer?.url;
  if (answer?.redirect !== true || typeof url !== "string" || !url || !isSafeUrlScheme(url)) {
    return false;
  }
  window.location.assign(url);
  return true;
}
