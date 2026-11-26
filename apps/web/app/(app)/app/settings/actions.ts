"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { changePassword, setPassword, updateProfile } from "@/lib/dashboard/account";
import {
  createOrganization,
  deleteAccount,
  deleteOrganization,
  renameOrganization,
  switchOrganization,
} from "@/lib/dashboard/organization";
import { runAction, str, type ActionResult } from "@/lib/dashboard/server";

export async function renameOrgAction(_prev: ActionResult | null, form: FormData) {
  return runAction("organization.update", (ctx) => renameOrganization(ctx, str(form, "name")), {
    message: "Saved",
  });
}

export async function switchOrgAction(organizationId: string) {
  const result = await runAction("organization.switch", (ctx) =>
    switchOrganization(ctx, organizationId),
  );
  if (result.ok) redirect("/app");
  return result;
}

export async function createOrgAction(_prev: ActionResult<string> | null, form: FormData) {
  const result = await runAction("organization.create", (ctx) =>
    createOrganization(ctx, str(form, "name")),
  );
  if (result.ok) redirect("/app");
  return result;
}

export async function updateProfileAction(_prev: ActionResult | null, form: FormData) {
  return runAction("user.update", (ctx) => updateProfile(ctx, str(form, "name")), {
    message: "Saved",
  });
}

export async function changePasswordAction(_prev: ActionResult | null, form: FormData) {
  return runAction(
    "user.password",
    (ctx) =>
      changePassword(ctx, {
        current: str(form, "current"),
        next: str(form, "next"),
        signOutOthers: form.get("signOutOthers") === "on",
      }),
    { message: "Password changed" },
  );
}

/** Issue #62: the first password of an account that signs in with Google. */
export async function setPasswordAction(_prev: ActionResult | null, form: FormData) {
  return runAction("user.password", (ctx) => setPassword(ctx, { next: str(form, "next") }), {
    message: "Password set",
  });
}

export async function deleteOrgAction(_prev: ActionResult | null, form: FormData) {
  const result = await runAction(
    "organization.delete",
    (ctx) => deleteOrganization(ctx, str(form, "confirmation")),
    { refresh: false },
  );
  if (result.ok) {
    // The dashboard layout (sidebar) would keep the deleted organization's name from the
    // router cache; drop it so /app renders with the organization the session moved to.
    revalidatePath("/app", "layout");
    redirect("/app");
  }
  return result;
}

export async function deleteAccountAction(_prev: ActionResult | null, form: FormData) {
  const result = await runAction(
    "user.delete",
    (ctx) => deleteAccount(ctx, str(form, "confirmation")),
    { refresh: false },
  );
  if (result.ok) redirect("/sign-in?deleted=1");
  return result;
}
