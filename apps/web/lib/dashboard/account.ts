import { and, eq } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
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

/**
 * How the account signs in (issue #62): with a password, with Google, or both. An account
 * made through Google has no password until its owner sets one in Settings.
 */
export async function signInMethods(
  db: Database,
  userId: string,
): Promise<{ password: boolean; google: boolean }> {
  const rows = await db
    .select({ providerId: schema.accounts.providerId, password: schema.accounts.password })
    .from(schema.accounts)
    .where(eq(schema.accounts.userId, userId));
  return {
    password: rows.some((r) => r.providerId === "credential" && Boolean(r.password)),
    google: rows.some((r) => r.providerId === "google"),
  };
}

/**
 * Set the first password of an account that has none (it signs in with Google). There is no
 * current password to ask for; the session is the proof, as for every other setting. An
 * account that already has a password changes it with `changePassword`, which asks for it.
 */
export async function setPassword(ctx: DashboardContext, input: { next: unknown }) {
  const newPassword = String(input.next ?? "");
  if (newPassword.length < 10) throw new ValidationError({ next: "Use at least 10 characters." });
  if (newPassword.length > 128) throw new ValidationError({ next: "Use 128 characters or fewer." });
  const [credential] = await ctx.db
    .select({ id: schema.accounts.id })
    .from(schema.accounts)
    .where(
      and(
        eq(schema.accounts.userId, ctx.actor.userId),
        eq(schema.accounts.providerId, "credential"),
      ),
    )
    .limit(1);
  if (credential) {
    throw new ActionError("This account already has a password. Change it with your current one.");
  }
  try {
    await ctx.auth.api.setPassword({ headers: ctx.headers, body: { newPassword } });
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not set the password."));
  }
}
