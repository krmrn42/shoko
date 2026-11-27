import { sitePath } from "@shoko/auth/site-path";

/**
 * Where to go after sign-in or sign-up: a path on this site, never anywhere else (security
 * review L1). The rule is `sitePath` in @shoko/auth, the one check every caller-supplied
 * redirect target goes through; this adds the fallback for a target it refuses.
 */
export function safeNext(
  next: string | null | undefined,
  origin: string,
  fallback = "/app",
): string {
  return sitePath(next, origin) ?? fallback;
}
