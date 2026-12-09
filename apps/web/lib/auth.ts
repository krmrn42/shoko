import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createAuth, type Auth } from "@shoko/auth";
import { getConfig } from "@shoko/config";
import { getDb } from "@shoko/db";
import { memberLimitOn, planMemberLimit } from "./member-limit";
import { safeNext as safeNextOn } from "./safe-next";

let shared: Auth | undefined;

/**
 * Web's one Better Auth instance, for every page, action and route. It enforces the plan's
 * member limit (#375), which is why it is built here, where `@shoko/auth` and
 * `@shoko/billing` meet, and not in `@shoko/auth`.
 */
export function getAuth(): Auth {
  shared ??= createAuth({
    memberLimit: planMemberLimit(getDb(), memberLimitOn(getConfig())),
  });
  return shared;
}

/** The current session, or null. Server components and route handlers only. */
export async function getSession() {
  // Read headers first: it marks the route dynamic before any config is loaded.
  const requestHeaders = await headers();
  return getAuth().api.getSession({ headers: requestHeaders });
}

/** The current session; redirects to sign-in when there is none. */
export async function requireSession(returnTo = "/app") {
  const session = await getSession();
  if (!session) redirect(`/sign-in?next=${encodeURIComponent(returnTo)}`);
  return session;
}

/** Only allow redirects to a path on this site (see safe-next.ts). */
export function safeNext(next: string | null | undefined, fallback = "/app"): string {
  return safeNextOn(next, getConfig().web.publicUrl, fallback);
}
