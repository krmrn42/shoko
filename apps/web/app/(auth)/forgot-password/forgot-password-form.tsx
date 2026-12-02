"use client";

import { useState, type FormEvent } from "react";
import { authClient, wordsFor } from "@shoko/auth/client";
import { Button, Field, Input, Notice } from "@shoko/ui";

/**
 * Asks for a reset link. The answer is the same whether or not the address has an account
 * (Better Auth sends only for a known one); refusals (rate limits, email down) are the same
 * for every address too.
 */
export function ForgotPasswordForm() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    const { error } = await authClient.requestPasswordReset({ email: String(form.get("email")) });
    setPending(false);
    if (error) {
      setError(
        error.code === "RESET_PASSWORD_DISABLED"
          ? "Password reset is not available."
          : wordsFor(error, "Could not send the link. Try again."),
      );
      return;
    }
    setSent(true);
  }

  if (sent) {
    return (
      <Notice title="Check your email">
        <p className="mt-1">
          If an account exists for that address, we sent a link. It works for 1 hour.
        </p>
      </Notice>
    );
  }

  return (
    <form method="post" onSubmit={onSubmit} className="space-y-5" noValidate>
      {error ? <Notice tone="error" title={error} /> : null}
      <Field label="Email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>
        {pending ? "Sending" : "Send link"}
      </Button>
    </form>
  );
}
