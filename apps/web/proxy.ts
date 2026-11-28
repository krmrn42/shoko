import { NextResponse, type NextRequest } from "next/server";
import { CLIENT_IP_HEADER, clientIpFromForwardedFor } from "@shoko/auth/client-ip";
import { getConfig } from "@shoko/config";
import { createNonce, securityHeaders } from "./lib/security-headers";
import { canonicalRedirectTarget } from "@shoko/config/canonical-host";

/**
 * The one proxy (Next.js 16, Node.js runtime). It runs before every request except build
 * assets and does three jobs, in this order:
 *
 * 1. Any host other than WEB_PUBLIC_URL's (`www.<apex>`, the run.app URLs) answers 308 to
 *    the same path on WEB_PUBLIC_URL (@shoko/config/canonical-host), except /api/health.
 * 2. Security review L2: a fresh CSP nonce per request, passed to Next.js in the request's
 *    Content-Security-Policy header so it can put the nonce on its scripts, and the security
 *    headers on every response (redirects included).
 * 3. Security review L6: the one client address Better Auth's rate limiter may use, taken
 *    from X-Forwarded-For per TRUSTED_PROXY_HOPS and always overwritten, so a client cannot
 *    supply it.
 */
export function proxy(request: NextRequest) {
  const config = getConfig();
  const nonce = createNonce();
  const headers = securityHeaders({
    nonce,
    isDev: process.env.NODE_ENV === "development",
    https: config.web.publicUrl.startsWith("https://"),
  });

  const target = canonicalRedirectTarget(
    request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
    request.nextUrl.pathname + request.nextUrl.search,
    config.web.publicUrl,
    { exemptPaths: ["/api/health"] },
  );
  let response: NextResponse;
  if (target) {
    // 308: permanent, and the method and body survive (sign-in and token POSTs).
    response = NextResponse.redirect(target, 308);
  } else {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-nonce", nonce);
    requestHeaders.delete(CLIENT_IP_HEADER);
    const ip = clientIpFromForwardedFor(
      request.headers.get("x-forwarded-for"),
      config.web.trustedProxyHops,
    );
    if (ip) requestHeaders.set(CLIENT_IP_HEADER, ip);
    requestHeaders.set("Content-Security-Policy", headers["Content-Security-Policy"]!);
    response = NextResponse.next({ request: { headers: requestHeaders } });
  }
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  // A URL carrying a credential (verification and reset tokens, invitation ids, a provider's
  // authorization code) is never sent on as a referrer, whatever the page does (review 4,
  // R5). infra/logging.tf drops the request-log entries of the same URLs, and
  // test/proxy.test.ts holds the two to one list.
  if (
    /[?&]token=/.test(request.nextUrl.search) ||
    request.nextUrl.pathname.startsWith("/accept-invitation/") ||
    // Issue #95: sign-in with Google's code, state and Workspace domain (`hd`), at Better
    // Auth's callback for any social provider.
    request.nextUrl.pathname.startsWith("/api/auth/callback/") ||
    // D24: GitHub's authorization code and state.
    request.nextUrl.pathname === "/api/github/callback" ||
    // D25: a connection provider's authorization code and state.
    /^\/api\/connections\/[^/]+\/callback$/.test(request.nextUrl.pathname)
  ) {
    response.headers.set("Referrer-Policy", "no-referrer");
  }
  return response;
}

export const config = {
  matcher: [
    // Everything but build assets, which next.config.ts gives the static headers.
    "/((?!_next/static|_next/image|favicon.ico|icon.svg).*)",
  ],
};
