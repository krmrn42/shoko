import { eq } from "drizzle-orm";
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
 * The first password of an account that has none (it signs in with Google) is chosen
 * through a link emailed to its address, never from Settings directly (review of issue #62,
 * M2): a session alone must not be able to put a password on an account, the owner's inbox
 * learns of it, and choosing the password signs the account out everywhere, exactly as
 * Forgot password does. This sends that link (Better Auth's reset link: once, 1 hour, with
 * the per-address limit of every reset request).
 */
export async function sendSetPasswordLink(ctx: DashboardContext) {
  const [user] = await ctx.db
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.actor.userId))
    .limit(1);
  if (!user) throw new ActionError("Account not found.");
  if ((await signInMethods(ctx.db, ctx.actor.userId)).password) {
    throw new ActionError("This account already has a password. Change it with your current one.");
  }
  try {
    await ctx.auth.api.requestPasswordReset({
      headers: ctx.headers,
      body: { email: user.email },
    });
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not send the link. Try again."));
  }
}

/**
 * What Better Auth's refusal of a change to the ways in means to the person (issue #87).
 * A wrong password is a field error; the rest are said as the endpoint says them.
 */
function signInMethodError(error: unknown, fallback: string): Error {
  const code = (error as { body?: { code?: string } })?.body?.code;
  if (code === "INVALID_PASSWORD") {
    return new ValidationError({ password: "That is not your password." });
  }
  return new ActionError(authErrorMessage(error, fallback));
}

/**
 * What became of the email about a change to the ways in (the endpoint's own answer), so
 * the page says only what is true: sent; not sent because such changes were made many
 * times this hour; the send failed; or, for a change nobody is emailed about, null.
 */
export type SignInChangeNotice = "sent" | "not-sent-many" | "failed" | null;
export interface SignInChangeResult {
  notice: SignInChangeNotice;
}

/**
 * The proof a Settings form sent. `asked` is whether the form showed the password field:
 * left empty, that is answered at the field, here, before any endpoint is asked (the
 * endpoint refuses an empty password too, and counts neither).
 */
function offered(input: { password: unknown; passwordAsked?: boolean }) {
  const password = String(input.password ?? "");
  if (input.passwordAsked && !password) {
    throw new ValidationError({ password: "Enter your password." });
  }
  return password ? { password } : {};
}

/**
 * Remove a Google account from the ways into the signed-in account (issue #87), through
 * the endpoint that asks for proof beyond the session: the password typed here, or a
 * sign-in with another linked Google account in the last few minutes. `accountId` is the
 * id Settings listed it with.
 */
export async function removeGoogleIdentity(
  ctx: DashboardContext,
  input: { accountId: unknown; password: unknown; passwordAsked?: boolean },
): Promise<SignInChangeResult> {
  const body = { accountId: String(input.accountId ?? ""), ...offered(input) };
  try {
    const answer = await ctx.auth.api.removeGoogleIdentity({ headers: ctx.headers, body });
    return { notice: answer.notice };
  } catch (error) {
    throw signInMethodError(error, "Could not remove the Google account. Try again.");
  }
}

/** Allow a removed Google account to be added again at its next sign-in; same proof. */
export async function allowGoogleIdentity(
  ctx: DashboardContext,
  input: { identityId: unknown; password: unknown; passwordAsked?: boolean },
): Promise<SignInChangeResult> {
  const body = { identityId: String(input.identityId ?? ""), ...offered(input) };
  try {
    const answer = await ctx.auth.api.allowGoogleIdentity({ headers: ctx.headers, body });
    return { notice: answer.notice };
  } catch (error) {
    throw signInMethodError(error, "Could not allow the Google account. Try again.");
  }
}

/** End every other session of the signed-in account ("Sign out everywhere else"); same proof. */
export async function signOutEverywhereElse(
  ctx: DashboardContext,
  input: { password: unknown; passwordAsked?: boolean },
): Promise<SignInChangeResult> {
  const body = offered(input);
  try {
    await ctx.auth.api.signOutOtherSessions({ headers: ctx.headers, body });
    // Nobody is emailed about this one (the person did it and sees the count).
    return { notice: null };
  } catch (error) {
    throw signInMethodError(error, "Could not sign out the other browsers. Try again.");
  }
}
