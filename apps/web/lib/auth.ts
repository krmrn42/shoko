import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@shoko/auth";
import { getConfig } from "@shoko/config";
import { safeNext as safeNextOn } from "./safe-next";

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
