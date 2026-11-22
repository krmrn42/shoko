"use server";

import { redirect } from "next/navigation";
import {
  addGroupMember,
  createGroup,
  deleteGroup,
  grantLibrary,
  removeGroupMember,
  renameGroup,
  revokeLibrary,
} from "@/lib/dashboard/groups";
import { runAction, str, type ActionResult } from "@/lib/dashboard/server";
import { ValidationError } from "@/lib/dashboard/context";

function parsePrincipal(value: string): { type: "user" | "agent"; id: string } {
  const [type, id] = value.split(":", 2);
  if ((type !== "user" && type !== "agent") || !id) {
    throw new ValidationError({ principal: "Choose a person or an agent." });
  }
  return { type, id };
}

export async function createGroupAction(
  _prev: ActionResult<{ id: string }> | null,
  form: FormData,
) {
  const result = await runAction("group.create", async (ctx) => {
    const group = await createGroup(ctx, { name: str(form, "name") });
    return { id: group.id };
  });
  if (result.ok) redirect(`/app/groups/${result.data.id}`);
  return result;
}

export async function renameGroupAction(
  groupId: string,
  _prev: ActionResult | null,
  form: FormData,
) {
  return runAction("group.rename", (ctx) => renameGroup(ctx, groupId, str(form, "name")), {
    message: "Renamed",
  });
}

export async function deleteGroupAction(groupId: string) {
  const result = await runAction("group.delete", (ctx) => deleteGroup(ctx, groupId));
  if (result.ok) redirect("/app/groups");
  return result;
}

export async function addPrincipalAction(
  groupId: string,
  _prev: ActionResult | null,
  form: FormData,
) {
  return runAction(
    "group_member.add",
    (ctx) => addGroupMember(ctx, groupId, parsePrincipal(str(form, "principal"))),
    { message: "Added to the group" },
  );
}

export async function removePrincipalAction(groupId: string, type: "user" | "agent", id: string) {
  return runAction(
    "group_member.remove",
    (ctx) => removeGroupMember(ctx, groupId, parsePrincipal(`${type}:${id}`)),
    { message: "Removed from the group" },
  );
}

export async function grantAction(groupId: string, _prev: ActionResult | null, form: FormData) {
  return runAction("grant.create", (ctx) => grantLibrary(ctx, groupId, str(form, "libraryId")), {
    message: "Access granted",
  });
}

export async function revokeAction(groupId: string, libraryId: string) {
  return runAction("grant.delete", (ctx) => revokeLibrary(ctx, groupId, libraryId), {
    message: "Access removed",
  });
}
