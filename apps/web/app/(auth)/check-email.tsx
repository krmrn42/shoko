"use client";

import { useState } from "react";
import { authClient, wordsFor } from "@shoko/auth/client";
import { Button, Notice } from "@shoko/ui";

/**
 * "Check your email" after sign-up, and from the sign-in page for someone who has not opened
 * the link yet (second security review, N1: there is no session before verification). The
 * link can be sent again; Better Auth answers the same whether or not the address has an
 * unverified account, and the sends are limited per address and per client address. The
 * link verifies with the sign-up's password only in the browser that signed up; elsewhere
 * it asks for a password (third review, F1).
 */
export function CheckEmail({
  email,
  next,
  title = "Check your email",
  oauth = false,
  sent = "We sent a link to",
}: {
  email: string;
  next: string;
  title?: string;
  oauth?: boolean;
  /** How the first sentence starts (the sign-in page cannot know whether an account exists). */
  sent?: string;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function resend() {
    setPending(true);
    setMessage(null);
    const { error } = await authClient.sendVerificationEmail({ email, callbackURL: next });
    setPending(false);
    setMessage(
      error ? wordsFor(error, "Could not send the link. Try again later.") : "Sent again.",
    );
  }

  return (
    <div className="space-y-5">
      <Notice title={title}>
        <p className="mt-1">
          {sent} {email}. Open it in this browser to verify your address and sign in. The link works
          for 24 hours.
          {oauth ? " Then connect from your AI client again." : null}
        </p>
        <p className="mt-1">
          Opened on another device or browser, the link asks you to choose your password there
          instead. You cannot sign in until the address is verified.
        </p>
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
