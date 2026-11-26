"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { authClient } from "@shoko/auth/client";
import { Button, Field, Input, Notice, buttonClass, cn } from "@shoko/ui";
import { disconnectAfterResetAction } from "./actions";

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

type Outcome =
  { agentsDisconnected: boolean; signedIn: boolean; disconnectToken?: string } | "refused" | null;

/**
 * I-8: someone who reset their password because the account may be compromised can also cut
 * off every agent at once: OAuth connections it approved and API keys it created.
 */
function DisconnectEverything({ token }: { token: string }) {
  const [state, setState] = useState<"idle" | "pending" | "done">("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function disconnect() {
    setState("pending");
    const result = await disconnectAfterResetAction(token);
    if (result.ok) {
      setState("done");
      const keys = `${result.apiKeys} API ${result.apiKeys === 1 ? "key" : "keys"}`;
      setMessage(
        `${result.oauth === 0 ? "No agent was connected" : "Every agent is disconnected"}; revoked ${keys}.`,
      );
    } else {
      setState("idle");
      setMessage(result.error);
    }
  }

  return (
    <div className="space-y-2 border-2 border-fg p-4">
      <p className="text-sm font-semibold">Do you think someone else had access?</p>
      <p className="text-sm text-muted">
        Disconnect every AI client you connected and revoke every API key you created. Agents will
        need to be connected again.
      </p>
      {state === "done" ? null : (
        <Button variant="secondary" size="sm" onClick={disconnect} disabled={state === "pending"}>
          {state === "pending" ? "Disconnecting" : "Disconnect all agents and revoke keys"}
        </Button>
      )}
      {message ? (
        <p className="text-sm" role="status">
          {message}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Sets the new password with the token from the email. Better Auth checks the same policy as
 * sign-up (10 to 128 characters), spends the token, and deletes every session of the account.
 */
export function ResetPasswordForm({
  token,
  next = "/app",
  first = false,
}: {
  token: string;
  next?: string;
  /** The account has no password yet (it signs in with Google): this sets its first one. */
  first?: boolean;
}) {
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
    const result = data as {
      agentsDisconnected?: boolean;
      signedIn?: boolean;
      disconnectToken?: string;
    } | null;
    setOutcome({
      agentsDisconnected: result?.agentsDisconnected === true,
      signedIn: result?.signedIn === true,
      disconnectToken: result?.disconnectToken,
    });
  }

  if (outcome === "refused") return <TokenRefused />;

  if (outcome?.signedIn) {
    // F1: this password verified the address; the person is signed in here.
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

  if (outcome && first) {
    // Nothing was compromised and nothing reset: a password was added to an account that
    // signs in with Google. No "did someone else have access?" prompt here.
    return (
      <div className="space-y-5">
        <Notice tone="success" title="Password set.">
          <p>
            You can now sign in with your email address and this password, or with Google as before.
            You are signed out everywhere, so sign in again.
          </p>
        </Notice>
        <Link href="/sign-in" className={cn(buttonClass("primary"), "w-full")}>
          Sign in
        </Link>
      </div>
    );
  }

  if (outcome) {
    return (
      <div className="space-y-5">
        <Notice tone="success" title="Password changed.">
          <p>You are signed out everywhere.</p>
          <p className="mt-1">
            {outcome.agentsDisconnected ? (
              "Agents connected before this address was verified were disconnected, and the API keys it created were revoked."
            ) : (
              <>
                Connected agents stay connected; you can disconnect them below, or later on the{" "}
                <Link href="/app/connect">Connect page</Link>.
              </>
            )}
          </p>
        </Notice>
        {outcome.disconnectToken ? <DisconnectEverything token={outcome.disconnectToken} /> : null}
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
        label={first ? "Password" : "New password"}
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
        {pending ? "Saving" : first ? "Set password" : "Save password"}
      </Button>
      <p className="text-sm text-muted">This link works for 1 hour, once.</p>
    </form>
  );
}
