"use server";

import {
  type SignInChangeResult,
  allowGoogleIdentity,
  removeGoogleIdentity,
  signOutEverywhereElse,
} from "@/lib/dashboard/account";
import { runAction, str, type ActionResult } from "@/lib/dashboard/server";

/** What every form of "Ways to sign in" sends as proof (issue #87). */
const proof = (form: FormData) => ({
  password: str(form, "password"),
  passwordAsked: str(form, "proof") === "password",
});

// No success message here: the section announces the result itself, in place, and moves
// focus to it (sign-in-methods-forms.tsx).

/** Remove a Google account from the ways into the signed-in account. */
export async function removeGoogleIdentityAction(
  _prev: ActionResult<SignInChangeResult> | null,
  form: FormData,
) {
  return runAction(
    "user.google_identity.remove",
    (ctx) => removeGoogleIdentity(ctx, { accountId: str(form, "id"), ...proof(form) }),
    { account: true },
  );
}

/** Let a removed Google account be added again the next time it signs in. */
export async function allowGoogleIdentityAction(
  _prev: ActionResult<SignInChangeResult> | null,
  form: FormData,
) {
  return runAction(
    "user.google_identity.allow",
    (ctx) => allowGoogleIdentity(ctx, { identityId: str(form, "id"), ...proof(form) }),
    { account: true },
  );
}

/** End every other session of the signed-in account. */
export async function signOutEverywhereElseAction(
  _prev: ActionResult<SignInChangeResult> | null,
  form: FormData,
) {
  return runAction(
    "user.sessions.sign_out_others",
    (ctx) => signOutEverywhereElse(ctx, proof(form)),
    {
      account: true,
    },
  );
}
