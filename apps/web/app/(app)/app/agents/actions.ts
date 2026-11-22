"use server";

import { redirect } from "next/navigation";
import {
  createAgent,
  createApiKey,
  deleteAgent,
  revokeApiKey,
  setAgentStatus,
  updateAgent,
} from "@/lib/dashboard/agents";
import { addGroupMember, removeGroupMember } from "@/lib/dashboard/groups";
import { runAction, str, type ActionResult } from "@/lib/dashboard/server";

export async function createAgentAction(
  _prev: ActionResult<{ id: string }> | null,
  form: FormData,
) {
  const result = await runAction("agent.create", (ctx) =>
    createAgent(ctx, {
      name: str(form, "name"),
      description: str(form, "description"),
      groupIds: form.getAll("groupId").map(String),
      everyone: form.get("everyone") === "on",
    }),
  );
  if (result.ok) redirect(`/app/agents/${result.data.id}?created=1`);
  return result;
}

export async function updateAgentAction(
  agentId: string,
  _prev: ActionResult | null,
  form: FormData,
) {
  return runAction(
    "agent.update",
    (ctx) =>
      updateAgent(ctx, agentId, { name: str(form, "name"), description: str(form, "description") }),
    { message: "Saved" },
  );
}

export async function setAgentStatusAction(agentId: string, status: "active" | "disabled") {
  return runAction("agent.status", (ctx) => setAgentStatus(ctx, agentId, status), {
    message: status === "active" ? "Agent enabled" : "Agent disabled",
  });
}

export async function deleteAgentAction(agentId: string) {
  const result = await runAction("agent.delete", (ctx) => deleteAgent(ctx, agentId));
  if (result.ok) redirect("/app/agents");
  return result;
}

/** Returns the plaintext key once. It is never stored or logged. */
export async function createKeyAction(
  agentId: string,
  _prev: ActionResult<{ key: string; start: string; last4: string }> | null,
  form: FormData,
) {
  return runAction("api_key.create", async (ctx) => {
    const { key, start, last4 } = await createApiKey(ctx, agentId, str(form, "name"));
    return { key, start, last4 };
  });
}

export async function revokeKeyAction(keyId: string) {
  return runAction("api_key.revoke", (ctx) => revokeApiKey(ctx, keyId), { message: "Key revoked" });
}

export async function addAgentToGroupAction(
  agentId: string,
  _prev: ActionResult | null,
  form: FormData,
) {
  return runAction(
    "group_member.add",
    (ctx) => addGroupMember(ctx, str(form, "groupId"), { type: "agent", id: agentId }),
    { message: "Added to the group" },
  );
}

export async function removeAgentFromGroupAction(agentId: string, groupId: string) {
  return runAction(
    "group_member.remove",
    (ctx) => removeGroupMember(ctx, groupId, { type: "agent", id: agentId }),
    { message: "Removed from the group" },
  );
}
