import type { Auth } from "./server";

export type ResetTokenState = "valid" | "expired" | "invalid";

/**
 * Whether a password-reset link can still be used, so the page can say so before anyone
 * types a password. Read-only: POST /reset-password consumes the token (and checks again).
 * A used token's row is gone, so "invalid" covers used, unknown and malformed links.
 */
export async function resetTokenState(
  auth: Auth,
  token: string | undefined,
): Promise<ResetTokenState> {
  if (!token || token.length > 256) return "invalid";
  const ctx = await auth.$context;
  const row = await ctx.internalAdapter.findVerificationValue(`reset-password:${token}`);
  if (!row) return "invalid";
  return new Date(row.expiresAt) > new Date() ? "valid" : "expired";
}

/**
 * Whether a valid reset link will set the account's FIRST password (an account made through
 * Google has none), so the page can say "set a password" and skip what only makes sense
 * after a reset. Only the holder of the link, sent to the account's address, gets to ask.
 */
export async function resetLinkSetsFirstPassword(
  auth: Auth,
  token: string | undefined,
): Promise<boolean> {
  if (!token || token.length > 256) return false;
  const ctx = await auth.$context;
  const row = await ctx.internalAdapter.findVerificationValue(`reset-password:${token}`);
  if (!row) return false;
  const accounts = await ctx.internalAdapter.findAccounts(row.value);
  return !accounts.some((a) => a.providerId === "credential" && Boolean(a.password));
}
