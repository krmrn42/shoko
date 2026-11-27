"use server";

import { allowGoogleIdentity, removeGoogleIdentity } from "@/lib/dashboard/account";
import { runAction, str, type ActionResult } from "@/lib/dashboard/server";

/** Issue #87: remove a Google account from the ways into the signed-in account. */
export async function removeGoogleIdentityAction(_prev: ActionResult | null, form: FormData) {
  return runAction(
    "user.google_identity.remove",
    (ctx) =>
      removeGoogleIdentity(ctx, { accountId: str(form, "id"), password: str(form, "password") }),
    { message: "Removed. Every other browser was signed out.", account: true },
  );
}

/** Issue #87: let a removed Google account be added again the next time it signs in. */
export async function allowGoogleIdentityAction(_prev: ActionResult | null, form: FormData) {
  return runAction(
    "user.google_identity.allow",
    (ctx) =>
      allowGoogleIdentity(ctx, { identityId: str(form, "id"), password: str(form, "password") }),
    { message: "Allowed. It is added again the next time it signs in.", account: true },
  );
}
