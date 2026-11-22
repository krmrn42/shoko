import { eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { ActionError, ValidationError, type DashboardContext } from "./context";
import { authErrorMessage } from "./members";

/** Profile and password, through Better Auth as the signed-in user. */

export async function updateProfile(ctx: DashboardContext, rawName: unknown) {
  const name = String(rawName ?? "").trim();
  if (!name) throw new ValidationError({ name: "Enter your name." });
  if (name.length > 80) throw new ValidationError({ name: "Use 80 characters or fewer." });
  try {
    await ctx.auth.api.updateUser({ headers: ctx.headers, body: { name } });
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not save your name."));
  }
}

/** One resend per minute per person; the email itself is also limited per address. */
const RESEND_WINDOW_MS = 60_000;

/**
 * Send the verification link again (security review H2). Returns when the next resend is
 * allowed. Limited per person here and per address in @shoko/auth.
 */
export async function resendVerification(ctx: DashboardContext): Promise<{ nextAt: string }> {
  const [user] = await ctx.db
    .select({ email: schema.users.email, verified: schema.users.emailVerified })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.actor.userId));
  if (!user) throw new ActionError("Account not found.");
  if (user.verified) throw new ActionError("Your email address is already verified.");
  const slot = await consumeCounter(ctx.db, {
    key: `verify-resend:${ctx.actor.userId}`,
    windowMs: RESEND_WINDOW_MS,
    max: 1,
  });
  if (!slot.allowed) {
    const seconds = Math.max(1, Math.ceil((slot.resetAt.getTime() - Date.now()) / 1000));
    throw new ActionError(`We just sent it. You can send it again in ${seconds} s.`);
  }
  try {
    await ctx.auth.api.sendVerificationEmail({
      headers: ctx.headers,
      body: { email: user.email, callbackURL: "/app" },
    });
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not send the email. Try again later."));
  }
  return { nextAt: slot.resetAt.toISOString() };
}

export async function changePassword(
  ctx: DashboardContext,
  input: { current: unknown; next: unknown; signOutOthers: boolean },
) {
  const currentPassword = String(input.current ?? "");
  const newPassword = String(input.next ?? "");
  if (!currentPassword) throw new ValidationError({ current: "Enter your current password." });
  if (newPassword.length < 10) throw new ValidationError({ next: "Use at least 10 characters." });
  if (newPassword.length > 128) throw new ValidationError({ next: "Use 128 characters or fewer." });
  try {
    await ctx.auth.api.changePassword({
      headers: ctx.headers,
      body: { currentPassword, newPassword, revokeOtherSessions: input.signOutOthers },
    });
  } catch (error) {
    const message = authErrorMessage(error, "Could not change the password.");
    if (/password/i.test(message) && /invalid|wrong|incorrect/i.test(message)) {
      throw new ValidationError({ current: "That is not your current password." });
    }
    throw new ActionError(message);
  }
}
