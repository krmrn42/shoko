"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@shoko/auth";
import { getDb } from "@shoko/db";
import { audit } from "@/lib/dashboard/audit";
import { authErrorMessage } from "@/lib/dashboard/members";
import { deleteAccount, listMyOrganizations } from "@/lib/dashboard/organization";
import { runAction, str } from "@/lib/dashboard/server";
import type { ActionResult } from "@/lib/dashboard/result";

/** For a session with no usable organization: pick one of the user's, or create one. */
async function session() {
  const h = new Headers(await headers());
  const s = await getAuth().api.getSession({ headers: h });
  if (!s) redirect("/sign-in?next=/app");
  return { h, userId: s.user.id };
}

export async function chooseOrgAction(organizationId: string): Promise<ActionResult> {
  const { h, userId } = await session();
  const mine = await listMyOrganizations(getDb(), userId);
  if (!mine.some((o) => o.id === organizationId)) {
    return { ok: false, error: "You are not a member of that organization." };
  }
  await getAuth().api.setActiveOrganization({ headers: h, body: { organizationId } });
  redirect("/app");
}

export async function createFirstOrgAction(
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  const { h, userId } = await session();
  const name = String(form.get("name") ?? "").trim();
  if (!name || name.length > 60) {
    return {
      ok: false,
      error: "Check the name.",
      fieldErrors: { name: "Enter a name, up to 60 characters." },
    };
  }
  let id: string | undefined;
  try {
    const created = await getAuth().api.createOrganization({
      headers: h,
      body: {
        name,
        slug: `${name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .slice(0, 32)}-${crypto.randomUUID().slice(0, 6)}`,
      },
    });
    id = created?.id;
  } catch (error) {
    return { ok: false, error: authErrorMessage(error, "Could not create the organization.") };
  }
  if (!id) return { ok: false, error: "Could not create the organization." };
  await audit(
    getDb(),
    { userId, organizationId: id },
    "organization.create",
    { type: "organization", id },
    { name },
  );
  await getAuth().api.setActiveOrganization({ headers: h, body: { organizationId: id } });
  redirect("/app");
}

/**
 * Delete the account of someone who has no organization left (the dashboard's Settings, where
 * the account is otherwise deleted, needs one). Same checks as there: the typed email, and a
 * sole owner of an organization with other people is refused.
 */
export async function deleteAccountWithoutOrganizationAction(
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  const result = await runAction(
    "user.delete",
    (ctx) => deleteAccount(ctx, str(form, "confirmation")),
    { refresh: false, account: true },
  );
  if (result.ok) redirect("/sign-in?deleted=1");
  return result;
}
