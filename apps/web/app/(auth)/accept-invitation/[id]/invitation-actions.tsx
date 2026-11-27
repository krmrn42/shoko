"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient, isServerAnswer, reasonFor, type ClientError } from "@shoko/auth/client";
import { Button, Notice } from "@shoko/ui";
import type { InvitationState } from "../../../../lib/invitation-state";

/** Sentences, joined, the empty ones left out. */
const say = (...parts: string[]) => parts.filter(Boolean).join(" ");

/**
 * The invitation is still waiting: what was tried, why it failed when that is known, and
 * that it is still open. "Try again" only when trying again can help: not after the server
 * answered with a reason of its own.
 */
export const stillOpen = (tried: "accept" | "decline", error: ClientError) =>
  say(
    `Could not ${tried} the invitation.`,
    reasonFor(error),
    "It is still open.",
    isServerAnswer(error) ? "" : "Try again.",
  );
/**
 * Nothing could be learned about the invitation. The server's own answer, when there is
 * one, is what is known; otherwise only that it could not be confirmed.
 */
export const notKnown = (tried: "accept" | "decline", error: ClientError) =>
  isServerAnswer(error) && reasonFor(error)
    ? say(`Could not ${tried} the invitation.`, reasonFor(error))
    : say("Could not confirm what happened to the invitation.", reasonFor(error), "Try again.");
/** Accepted, but the dashboard still shows the organization they were in before. */
export const JOINED_NOT_OPENED = "You joined, but we could not open the organization.";
/** The invitation can no longer be answered. */
export const INVITATION_CLOSED =
  "This invitation is no longer open. It may have expired, been used or been withdrawn.";
/**
 * The invitation is used up and the person is not in the organization: nothing on this page
 * can add them. Only a new invitation can.
 */
export const usedNotJoined = (inviter: string) =>
  `This invitation was used, but you are not a member of the organization. Ask ${inviter} to invite you again.`;
export const ALREADY_ACCEPTED = "You already accepted this invitation.";
export const ALREADY_DECLINED = "This invitation was declined.";

/**
 * Accept or decline an invitation. Each step goes on only when the server confirmed the one
 * before. After an error the page does not guess: it asks `readState` what the server holds
 * for the invitation (a server action for the recipient only; Better Auth's own
 * `get-invitation` answers "not found" for every invitation that is no longer pending, so
 * it cannot say whether a lost Accept was carried out) and follows that:
 *  - accepted, which means they are a member now (the answer to Accept was lost): go on to
 *    open the organization;
 *  - used without their being a member (Better Auth marks the invitation accepted before
 *    it adds the member, and the second can fail): say so and who can invite them again;
 *  - declined (the answer to Decline was lost): go on to the dashboard;
 *  - no longer open, any other way: say so, and stop offering Accept and Decline;
 *  - still open: say so, with the reason when one is known;
 *  - not known (that read failed too): the server's own answer when it gave one, otherwise
 *    that it could not be confirmed.
 * A server's text for a failure that is not its answer ("Internal server error") is never
 * shown.
 *
 * Accepting is two steps: joining, then making the organization the one the dashboard shows.
 * When the second fails the person has joined all the same: they are told so, and "Open the
 * organization" repeats only that step.
 */
export function InvitationActions({
  invitationId,
  organizationId,
  inviter,
  readState,
}: {
  invitationId: string;
  organizationId: string;
  /** Who sent it: the one to ask for another. */
  inviter: string;
  /** What the server holds for the invitation now, for this person. */
  readState: (invitationId: string) => Promise<InvitationState>;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"accept" | "reject" | "open" | null>(null);
  const [stage, setStage] = useState<"open" | "joined" | "closed">("open");

  /** The invitation's state now; null when the server could not be asked. */
  async function stateNow(): Promise<InvitationState | null> {
    try {
      return await readState(invitationId);
    } catch {
      return null;
    }
  }

  function leave() {
    router.push("/app");
    router.refresh();
  }

  function stop(message: string, closed = false) {
    setPending(null);
    setError(message);
    if (closed) setStage("closed");
  }

  /** The second step of accepting, and its retry. */
  async function open() {
    setPending("open");
    setError(null);
    const { error } = await authClient.organization.setActive({ organizationId });
    if (error) return stop(JOINED_NOT_OPENED);
    leave();
  }

  async function accept() {
    setPending("accept");
    setError(null);
    const { error } = await authClient.organization.acceptInvitation({ invitationId });
    if (error) {
      const state = await stateNow();
      if (state === "rejected") return stop(ALREADY_DECLINED, true);
      if (state === "used") return stop(usedNotJoined(inviter), true);
      if (state === "gone") return stop(INVITATION_CLOSED, true);
      if (state === "pending") return stop(stillOpen("accept", error));
      if (state === null) return stop(notKnown("accept", error));
    }
    // Joining the Everyone group happens in @shoko/auth's afterAcceptInvitation hook.
    setStage("joined");
    await open();
  }

  async function reject() {
    setPending("reject");
    setError(null);
    const { error } = await authClient.organization.rejectInvitation({ invitationId });
    if (error) {
      const state = await stateNow();
      if (state === "accepted") return stop(ALREADY_ACCEPTED, true);
      if (state === "used") return stop(usedNotJoined(inviter), true);
      if (state === "gone") return stop(INVITATION_CLOSED, true);
      if (state === "pending") return stop(stillOpen("decline", error));
      if (state === null) return stop(notKnown("decline", error));
    }
    leave();
  }

  return (
    <div className="space-y-4">
      {error ? <Notice tone="error" title={error} /> : null}
      {stage === "joined" ? (
        <Button variant="primary" onClick={open} disabled={pending !== null}>
          {pending !== null ? "Opening" : "Open the organization"}
        </Button>
      ) : stage === "closed" ? (
        <Button variant="secondary" onClick={leave}>
          Go to the dashboard
        </Button>
      ) : (
        <div className="flex gap-2">
          <Button variant="primary" onClick={accept} disabled={pending !== null}>
            {pending === "accept" ? "Joining" : "Accept"}
          </Button>
          <Button variant="ghost" onClick={reject} disabled={pending !== null}>
            {pending === "reject" ? "Declining" : "Decline"}
          </Button>
        </div>
      )}
    </div>
  );
}
