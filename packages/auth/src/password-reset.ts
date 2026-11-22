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
