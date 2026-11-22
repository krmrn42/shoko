"use client";

import { useState } from "react";
import { Button, Notice } from "@shoko/ui";
import { resendVerificationAction } from "./verify-actions";

/**
 * Shown on every dashboard page until the email address is verified (security review H2).
 * Browsing works; adding libraries, inviting people and creating agents or keys do not.
 */
export function VerifyEmailBanner({ email }: { email: string }) {
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function resend() {
    setPending(true);
    const result = await resendVerificationAction();
    setPending(false);
    setMessage(result.ok ? (result.message ?? "Sent.") : result.error);
  }

  return (
    <Notice title="Verify your email address" className="mb-8">
      <p className="mt-1">
        We sent a link to {email}. Open it to add libraries, invite people and create agents. You
        can look around until then.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button variant="secondary" size="sm" onClick={resend} disabled={pending}>
          {pending ? "Sending" : "Send the link again"}
        </Button>
        {message ? (
          <span className="text-sm" role="status">
            {message}
          </span>
        ) : null}
      </div>
    </Notice>
  );
}
