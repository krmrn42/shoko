"use client";

import { useState, type FormEvent } from "react";
import { authClient, wordsFor } from "@shoko/auth/client";
import { Button, Field, Input, Notice } from "@shoko/ui";
import { SIGN_UP_FAILED, SIGN_UP_WORDS } from "@/lib/auth-words";
import { rememberedSignupSource } from "@/lib/signup-source";
import { CheckEmail } from "../check-email";
import type { GoogleSignInError } from "@/lib/google-sign-in";
import { GoogleButton } from "../google-button";

/**
 * Sign-up does not sign in (security review H2/L3): the account signs in by opening the
 * link in the verification email, which brings the person back to `next`; until then it
 * has no session at all (N1). The answer is the same whether or not the address already has
 * an account; an existing owner gets an email saying someone tried, instead of a new
 * account, and an account nobody verified is replaced by the new sign-up.
 */
export function SignUpForm({
  next,
  oauth = false,
  source = null,
  google = false,
  refusal = null,
}: {
  /** Why the last Continue with Google was refused; shown with the form, not after it. */
  refusal?: GoogleSignInError | null;
  next: string;
  /** Whether the deployment has a Google client (the button shows above the form). */
  google?: boolean;
  oauth?: boolean;
  /** The sign-up URL's validated `ref`/`utm_source`; else this tab's remembered one. */
  source?: string | null;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email"));
    setPending(true);
    setError(null);
    const signupSource = source ?? rememberedSignupSource();
    const { error } = await authClient.signUp.email({
      name: String(form.get("name")),
      email,
      password: String(form.get("password")),
      callbackURL: next,
      // Optional first-touch source; the server checks it again (signupSource is an
      // additional user field the client types do not know about).
      ...((signupSource ? { signupSource } : {}) as object),
    });
    setPending(false);
    if (error) {
      setError(wordsFor(error, SIGN_UP_FAILED, SIGN_UP_WORDS));
      return;
    }
    setSentTo(email);
  }

  if (sentTo) return <CheckEmail email={sentTo} next={next} oauth={oauth} />;

  return (
    <>
      {refusal ? (
        <Notice tone="error" title={refusal.title}>
          {refusal.detail}
        </Notice>
      ) : null}
      {google ? <GoogleButton next={next} source={source} /> : null}
      <form method="post" onSubmit={onSubmit} className="space-y-5" noValidate>
        {error ? <Notice tone="error" title={error} /> : null}
        <Field label="Name" htmlFor="name">
          <Input id="name" name="name" autoComplete="name" required />
        </Field>
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </Field>
        <Field label="Password" htmlFor="password" hint="At least 10 characters.">
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            required
          />
        </Field>
        <Button type="submit" variant="primary" className="w-full" disabled={pending}>
          {pending ? "Creating account" : "Create account"}
        </Button>
      </form>
    </>
  );
}
