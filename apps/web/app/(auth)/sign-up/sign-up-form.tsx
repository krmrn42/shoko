"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "@shoko/auth/client";
import { Button, Field, Input, Notice } from "@shoko/ui";

/**
 * Sign-up does not sign in (security review H2/L3): the account signs in by opening the
 * link in the verification email, which brings the person back to `next`. The answer is
 * the same whether or not the address already has an account; an existing owner gets an
 * email saying someone tried, instead of a new account.
 */
export function SignUpForm({ next, oauth = false }: { next: string; oauth?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email"));
    setPending(true);
    setError(null);
    const { error } = await authClient.signUp.email({
      name: String(form.get("name")),
      email,
      password: String(form.get("password")),
      callbackURL: next,
    });
    setPending(false);
    if (error) {
      setError(error.message ?? "Sign-up failed");
      return;
    }
    setSentTo(email);
  }

  if (sentTo) {
    return (
      <Notice title="Check your email">
        <p className="mt-1">
          We sent a link to {sentTo}. Open it to verify your address and sign in. The link works for
          24 hours.
          {oauth ? " Then connect from your AI client again." : null}
        </p>
      </Notice>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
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
  );
}
