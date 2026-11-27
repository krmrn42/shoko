"use server";

import { getDb } from "@shoko/db";
import { getSession } from "@/lib/auth";
import { invitationState, type InvitationState } from "@/lib/invitation-state";

/**
 * What became of an invitation, for the signed-in person it was sent to (see
 * `invitationState`). Without a session the answer is the same as for an invitation that is
 * not theirs.
 */
export async function invitationStateAction(invitationId: string): Promise<InvitationState> {
  const session = await getSession();
  if (!session) return "gone";
  return invitationState(getDb(), session.user, invitationId);
}
