"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "@shoko/auth/client";
import { Button, Field, Input, Notice } from "@shoko/ui";
import { CheckEmail } from "../check-email";

/** Navigate after auth: OAuth flows return a redirect URL to continue authorization. */
export function continueAfterAuth(data: unknown, fallback: string) {
  const url = (data as { url?: string; redirect?: boolean } | null)?.url;
  window.location.assign(
    url && (data as { redirect?: boolean }).redirect !== false ? url : fallback,
  );
}

export function SignInForm({ next }: { next: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [unverified, setUnverified] = useState<string | null>(null);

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
      // N1: an unverified account has no session; only someone who knows its password
      // learns that it exists.
      if (error.code === "EMAIL_NOT_VERIFIED") setUnverified(email);
      else setError(error.message ?? "Sign-in failed");
      return;
    }
    continueAfterAuth(data, next);
  }

  if (unverified) {
    return <CheckEmail email={unverified} next={next} title="Verify your email first" />;
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      {error ? <Notice tone="error" title={error} /> : null}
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
  );
}
