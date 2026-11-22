"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { authClient } from "@shoko/auth/client";
import { Button, Field, Input, Notice, buttonClass, cn } from "@shoko/ui";

/** An expired, used or unknown link, with the way to a new one. */
export function TokenRefused({ expired = false }: { expired?: boolean }) {
  return (
    <div className="space-y-5">
      <Notice
        tone="error"
        title={expired ? "This link has expired." : "This link is not valid or was already used."}
      >
        Links work for 1 hour, once.
      </Notice>
      <Link href="/forgot-password" className={cn(buttonClass("primary"), "w-full")}>
        Request a new link
      </Link>
    </div>
  );
}

type Outcome = { agentsDisconnected: boolean } | "refused" | null;

/**
 * Sets the new password with the token from the email. Better Auth checks the same policy as
 * sign-up (10 to 128 characters), spends the token, and deletes every session of the account.
 */
export function ResetPasswordForm({ token }: { token: string }) {
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const newPassword = String(new FormData(e.currentTarget).get("password"));
    setError(null);
    setFieldError(null);
    if (newPassword.length < 10) {
      setFieldError("Use at least 10 characters.");
      return;
    }
    setPending(true);
    const { data, error } = await authClient.resetPassword({ newPassword, token });
    setPending(false);
    if (error) {
      if (error.code === "INVALID_TOKEN") setOutcome("refused");
      else if (error.code === "PASSWORD_TOO_SHORT") setFieldError("Use at least 10 characters.");
      else if (error.code === "PASSWORD_TOO_LONG") setFieldError("Use 128 characters or fewer.");
      else setError(error.message ?? "Could not change the password. Try again.");
      return;
    }
    const disconnected = (data as { agentsDisconnected?: boolean } | null)?.agentsDisconnected;
    setOutcome({ agentsDisconnected: disconnected === true });
  }

  if (outcome === "refused") return <TokenRefused />;

  if (outcome) {
    return (
      <div className="space-y-5">
        <Notice tone="success" title="Password changed.">
          <p>You are signed out everywhere.</p>
          <p className="mt-1">
            {outcome.agentsDisconnected ? (
              "Agents connected before this address was verified were disconnected."
            ) : (
              <>
                Connected agents stay connected; disconnect them on the{" "}
                <Link href="/app/connect">Connect page</Link>.
              </>
            )}
          </p>
        </Notice>
        <Link href="/sign-in" className={cn(buttonClass("primary"), "w-full")}>
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      {error ? <Notice tone="error" title={error} /> : null}
      <Field
        label="New password"
        htmlFor="password"
        hint="At least 10 characters."
        error={fieldError ?? undefined}
      >
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={10}
          maxLength={128}
          required
          aria-invalid={fieldError ? true : undefined}
        />
      </Field>
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>
        {pending ? "Saving" : "Save password"}
      </Button>
      <p className="text-sm text-muted">This link works for 1 hour, once.</p>
    </form>
  );
}
