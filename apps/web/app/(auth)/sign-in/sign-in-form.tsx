"use client";

import { useState, type FormEvent } from "react";
import { authClient, wordsFor } from "@shoko/auth/client";
import { Button, Field, Input, Notice } from "@shoko/ui";
import { CheckEmail } from "../check-email";
import type { GoogleSignInError } from "@/lib/google-sign-in";
import { followAuthRedirect } from "../../../lib/auth-redirect";
import { GoogleButton } from "../google-button";

/**
 * Where a sign-in goes: on with an authorization it continues (the consent page, or the
 * application's address when the client was approved before), else to `fallback`. Once.
 */
export function continueAfterAuth(data: unknown, fallback: string) {
  if (!followAuthRedirect(data)) window.location.assign(fallback);
}

export function SignInForm({
  next,
  google = false,
  refusal = null,
}: {
  next: string;
  google?: boolean;
  /** Why the last Continue with Google was refused; shown with the form, not after it. */
  refusal?: GoogleSignInError | null;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [unverified, setUnverified] = useState<string | null>(null);
  const [lastEmail, setLastEmail] = useState<string | null>(null);

  /** Re-send the verification link; answered alike whether or not the address has an account. */
  async function resend(email: string) {
    const { error } = await authClient.sendVerificationEmail({ email, callbackURL: next });
    if (error) setError(wordsFor(error, "Could not send the link. Try again later."));
    else setUnverified(email);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    // The OAuth provider client plugin attaches the signed authorization query, if any.
    const email = String(form.get("email"));
    const { data, error } = await authClient.signIn.email({
      email,
      password: String(form.get("password")),
    });
    if (error) {
      setPending(false);
      // N1/F2: an unverified account has no session, and the server answers it exactly as a
      // wrong password, so the page cannot tell either; it offers the verification email.
      if (error.code === "INVALID_EMAIL_OR_PASSWORD") {
        setError("Wrong email or password.");
        setLastEmail(email);
      } else setError(wordsFor(error, "Could not sign in. Try again."));
      return;
    }
    continueAfterAuth(data, next);
  }

  if (unverified) {
    return (
      <CheckEmail
        email={unverified}
        next={next}
        title="Verify your email"
        sent="If an account for this address is waiting for verification, we sent a new link to"
      />
    );
  }

  return (
    <>
      {refusal ? (
        <Notice tone="error" title={refusal.title}>
          {refusal.detail}
        </Notice>
      ) : null}
      {google ? <GoogleButton next={next} /> : null}
      <form method="post" onSubmit={onSubmit} className="space-y-5" noValidate>
        {error ? (
          <Notice tone="error" title={error}>
            {lastEmail ? (
              <p className="mt-1">
                Just created your account? Open the link in the verification email first.{" "}
                <button type="button" className="underline" onClick={() => resend(lastEmail)}>
                  Send it again
                </button>
              </p>
            ) : null}
          </Notice>
        ) : null}
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </Field>
        <Field label="Password" htmlFor="password">
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </Field>
        <Button type="submit" variant="primary" className="w-full" disabled={pending}>
          {pending ? "Signing in" : "Sign in"}
        </Button>
      </form>
    </>
  );
}
