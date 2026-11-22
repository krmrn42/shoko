"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@shoko/auth/client";
import { Button, Notice } from "@shoko/ui";
import { joinEveryoneAction } from "./actions";

export function InvitationActions({
  invitationId,
  organizationId,
}: {
  invitationId: string;
  organizationId: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"accept" | "reject" | null>(null);

  async function accept() {
    setPending("accept");
    const { error } = await authClient.organization.acceptInvitation({ invitationId });
    if (error) {
      setPending(null);
      setError(error.message ?? "Could not accept the invitation");
      return;
    }
    await authClient.organization.setActive({ organizationId });
    await joinEveryoneAction(organizationId).catch(() => undefined);
    router.push("/app");
    router.refresh();
  }

  async function reject() {
    setPending("reject");
    await authClient.organization.rejectInvitation({ invitationId });
    router.push("/app");
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {error ? <Notice tone="error" title={error} /> : null}
      <div className="flex gap-2">
        <Button variant="primary" onClick={accept} disabled={pending !== null}>
          {pending === "accept" ? "Joining" : "Accept"}
        </Button>
        <Button variant="ghost" onClick={reject} disabled={pending !== null}>
          Decline
        </Button>
      </div>
    </div>
  );
}
