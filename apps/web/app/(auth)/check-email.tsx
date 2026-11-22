"use client";

import { useState } from "react";
import { authClient } from "@shoko/auth/client";
import { Button, Notice } from "@shoko/ui";

/**
 * "Check your email" after sign-up, and after a sign-in attempt on an address that is not
 * verified yet (second security review, N1: there is no session before verification). The
 * link can be sent again; Better Auth answers the same whether or not the address has an
 * unverified account, and the sends are limited per address and per client address.
 */
export function CheckEmail({
  email,
  next,
  title = "Check your email",
  oauth = false,
}: {
  email: string;
  next: string;
  title?: string;
  oauth?: boolean;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function resend() {
    setPending(true);
    setMessage(null);
    const { error } = await authClient.sendVerificationEmail({ email, callbackURL: next });
    setPending(false);
    setMessage(
      error ? (error.message ?? "Could not send the link. Try again later.") : "Sent again.",
    );
  }

  return (
    <div className="space-y-5">
      <Notice title={title}>
        <p className="mt-1">
          We sent a link to {email}. Open it to verify your address and sign in. The link works for
          24 hours.
          {oauth ? " Then connect from your AI client again." : null}
        </p>
        <p className="mt-1">You cannot sign in until the address is verified.</p>
      </Notice>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" size="sm" onClick={resend} disabled={pending}>
          {pending ? "Sending" : "Send the link again"}
        </Button>
        {message ? (
          <span className="text-sm" role="status">
            {message}
          </span>
        ) : null}
      </div>
    </div>
  );
}
