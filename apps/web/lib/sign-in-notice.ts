/**
 * What the sign-in page says for a `notice` code (not an error: nothing was refused).
 * `verification_link`: a verification link that signed nobody in. One text, true whatever
 * the reason (used, expired, altered, or the address was verified another way), so the
 * page says nothing about whether an account exists or what state it is in.
 */
export function signInNotice(
  code: string | null | undefined,
): { title: string; detail: string } | null {
  if (code !== "verification_link") return null;
  return {
    title: "That verification link did not sign you in.",
    detail:
      "A link works once, for 24 hours, and only exactly as we sent it. Sign in below; if the address still needs verifying, sign-in offers to send a new link.",
  };
}
