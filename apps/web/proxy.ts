import { NextResponse, type NextRequest } from "next/server";
import { CLIENT_IP_HEADER, clientIpFromForwardedFor } from "@shoko/auth/client-ip";
import { getConfig } from "@shoko/config";
import { createNonce, securityHeaders } from "./lib/security-headers";

/**
 * Runs before every request except static files (Next.js 16 "proxy", Node.js runtime).
 * Security review L2: a fresh CSP nonce per request, passed to Next.js in the request's
 * Content-Security-Policy header so it can put the nonce on its scripts, and the security
 * headers on the response.
 */
export function proxy(request: NextRequest) {
  const config = getConfig();
  const nonce = createNonce();
  const headers = securityHeaders({
    nonce,
    isDev: process.env.NODE_ENV === "development",
    https: config.web.publicUrl.startsWith("https://"),
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  // Security review L6: the one client address Better Auth's rate limiter may use. Always
  // overwritten, so a client cannot supply it.
  requestHeaders.delete(CLIENT_IP_HEADER);
  const ip = clientIpFromForwardedFor(
    request.headers.get("x-forwarded-for"),
    config.web.trustedProxyHops,
  );
  if (ip) requestHeaders.set(CLIENT_IP_HEADER, ip);
  requestHeaders.set("Content-Security-Policy", headers["Content-Security-Policy"]!);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}

export const config = {
  matcher: [
    // Everything but build assets, which next.config.ts gives the static headers.
    "/((?!_next/static|_next/image|favicon.ico|icon.svg).*)",
  ],
};
