"use server";

import { redirect } from "next/navigation";
import {
  cancelInvitation,
  changeRole,
  inviteMember,
  leaveOrganization,
  removeMember,
} from "@/lib/dashboard/members";
import { runAction, str, type ActionResult } from "@/lib/dashboard/server";

export async function inviteAction(
  _prev: ActionResult<{ email: string; link: string; emailed: boolean }> | null,
  form: FormData,
) {
  return runAction("member.invite", async (ctx) => {
    const invite = await inviteMember(ctx, { email: str(form, "email"), role: str(form, "role") });
    return { email: invite.email, link: invite.link, emailed: invite.emailed };
  });
}

export async function cancelInviteAction(invitationId: string) {
  return runAction("invitation.cancel", (ctx) => cancelInvitation(ctx, invitationId), {
    message: "Invitation cancelled",
  });
}

export async function changeRoleAction(
  memberId: string,
  _prev: ActionResult | null,
  form: FormData,
) {
  return runAction("member.role", (ctx) => changeRole(ctx, memberId, str(form, "role")), {
    message: "Role changed",
  });
}

export async function removeMemberAction(memberId: string, revokeKeys: boolean) {
  const result = await runAction("member.remove", (ctx) =>
    removeMember(ctx, memberId, { revokeKeys: revokeKeys === true }),
  );
  if (result.ok) redirect("/app/members");
  return result;
}

export async function leaveAction() {
  const result = await runAction("member.leave", (ctx) => leaveOrganization(ctx), {
    refresh: false,
  });
  if (result.ok) redirect("/app");
  return result;
}
