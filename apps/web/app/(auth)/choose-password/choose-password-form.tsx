"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { wordsFor, type ClientError } from "@shoko/auth/client";
import { Button, Field, Input, Notice, buttonClass, cn } from "@shoko/ui";

type Outcome = "verified" | "already" | "refused" | null;

/**
 * Posts the verification link's token with the chosen password (R5). The server sets the
 * password, verifies the address, revokes anything the account had and signs in.
 */
export function ChoosePasswordForm({ token, next }: { token: string; next: string }) {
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
    const res = await fetch("/api/auth/verify-email/choose-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ token, newPassword }),
    }).catch(() => null);
    setPending(false);
    if (!res) {
      setError("Could not reach the server. Try again.");
      return;
    }
    if (res.ok) {
      setOutcome("verified");
      return;
    }
    // The same shape the auth client gives a form, so the same words are chosen for it.
    const body: ClientError = { ...(await res.json().catch(() => ({}))), status: res.status };
    if (body.code === "PASSWORD_TOO_SHORT") setFieldError("Use at least 10 characters.");
    else if (body.code === "PASSWORD_TOO_LONG") setFieldError("Use 128 characters or fewer.");
    else if (body.code === "ALREADY_VERIFIED") setOutcome("already");
    else if (body.code === "INVALID_TOKEN" || body.code === "TOKEN_EXPIRED") setOutcome("refused");
    else setError(wordsFor(body, "Could not set the password. Try again."));
  }

  if (outcome === "verified") {
    return (
      <div className="space-y-5">
        <Notice tone="success" title="Your address is verified.">
          <p>Your password is set and you are signed in on this device.</p>
        </Notice>
        <a href={next} className={cn(buttonClass("primary"), "w-full")}>
          Continue
        </a>
      </div>
    );
  }
  if (outcome === "already" || outcome === "refused") {
    return (
      <div className="space-y-5">
        <Notice
          tone={outcome === "already" ? "info" : "error"}
          title={
            outcome === "already"
              ? "This address is already verified."
              : "This link is not valid any more."
          }
        >
          {outcome === "already"
            ? "Sign in with its password, or reset the password from the sign-in page."
            : "Ask for a new link from the sign-in page."}
        </Notice>
        <Link href="/sign-in" className={cn(buttonClass("primary"), "w-full")}>
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <form method="post" onSubmit={onSubmit} className="space-y-5" noValidate>
      {error ? <Notice tone="error" title={error} /> : null}
      <Field
        label="Password"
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
        {pending ? "Saving" : "Save password and sign in"}
      </Button>
    </form>
  );
}
