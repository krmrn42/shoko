"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@shoko/auth/client";
import { Button, Notice } from "@shoko/ui";

export const ACCEPT_FAILED = "Could not accept the invitation. Try again.";
/** The server says the invitation is still waiting for an answer. */
export const DECLINE_FAILED = "Could not decline the invitation. It is still open. Try again.";
/** Neither the answer nor the look at the invitation came back. */
export const ANSWER_UNCONFIRMED = "Could not confirm what happened to the invitation. Try again.";
/** Accepted, but the dashboard still shows the organization they were in before. */
export const JOINED_NOT_OPENED = "You joined, but we could not open the organization.";

/**
 * Accept or decline an invitation. Each step goes on only when the server confirmed the one
 * before. An error answer does not say which way it went (the request can reach the server
 * and its answer be lost), so after one the invitation is read again and the page follows
 * what the server holds: accepted, declined, still open, or, when that is not answered
 * either, not known.
 *
 * Accepting is two steps: joining, then making the organization the one the dashboard shows.
 * When the second fails the person has joined all the same: they are told so, and "Open the
 * organization" repeats only that step (the invitation is used up, so accepting again would
 * be refused).
 */
export function InvitationActions({
  invitationId,
  organizationId,
}: {
  invitationId: string;
  organizationId: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"accept" | "reject" | "open" | null>(null);
  const [joined, setJoined] = useState(false);

  /** What the server holds for the invitation now; null when it could not say. */
  async function statusNow(): Promise<string | null> {
    const { data, error } = await authClient.organization.getInvitation({
      query: { id: invitationId },
    });
    if (error) return null;
    return (data as { status?: string } | null)?.status ?? null;
  }

  function leave() {
    router.push("/app");
    router.refresh();
  }

  /** The second step of accepting, and its retry. */
  async function open() {
    setPending("open");
    setError(null);
    const { error } = await authClient.organization.setActive({ organizationId });
    if (error) {
      setPending(null);
      setError(JOINED_NOT_OPENED);
      return;
    }
    leave();
  }

  async function accept() {
    setPending("accept");
    setError(null);
    const { error } = await authClient.organization.acceptInvitation({ invitationId });
    if (error) {
      const status = await statusNow();
      if (status === "rejected" || status === "canceled") return leave();
      if (status !== "accepted") {
        setPending(null);
        setError(status === null ? ANSWER_UNCONFIRMED : (error.message ?? ACCEPT_FAILED));
        return;
      }
    }
    // Joining the Everyone group happens in @shoko/auth's afterAcceptInvitation hook.
    setJoined(true);
    await open();
  }

  async function reject() {
    setPending("reject");
    setError(null);
    const { error } = await authClient.organization.rejectInvitation({ invitationId });
    if (error) {
      const status = await statusNow();
      if (status === "accepted") {
        setJoined(true);
        return open();
      }
      if (status !== "rejected" && status !== "canceled") {
        setPending(null);
        setError(status === "pending" ? DECLINE_FAILED : ANSWER_UNCONFIRMED);
        return;
      }
    }
    leave();
  }

  return (
    <div className="space-y-4">
      {error ? <Notice tone="error" title={error} /> : null}
      {joined ? (
        <Button variant="primary" onClick={open} disabled={pending !== null}>
          {pending !== null ? "Opening" : "Open the organization"}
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
