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
