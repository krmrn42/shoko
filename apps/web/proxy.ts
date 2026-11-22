import { NextResponse, type NextRequest } from "next/server";
import { wwwRedirectTarget } from "./lib/www-redirect";

/** Runs before every route: www -> apex (lib/www-redirect.ts). */
export function proxy(request: NextRequest) {
  const publicUrl = process.env.WEB_PUBLIC_URL?.trim() || "http://localhost:3100";
  const target = wwwRedirectTarget(
    request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
    request.nextUrl.pathname + request.nextUrl.search,
    publicUrl,
  );
  // 308: permanent, and the method and body survive (sign-in and token POSTs).
  return target ? NextResponse.redirect(target, 308) : NextResponse.next();
}
