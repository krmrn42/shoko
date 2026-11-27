"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { authClient } from "@shoko/auth/client";
import { Badge, Button, Notice } from "@shoko/ui";
import type { FormAction } from "@/lib/dashboard/result";
import { googleSignInError } from "@/lib/google-sign-in";
import { ActionForm, SubmitButton, TextField } from "../_components/action";

/** How the person proves themselves for this change (@shoko/auth, identities.ts). */
type Proof = "google" | "password" | "google-needed" | null;

const WORDS = {
  remove: {
    open: "Remove",
    submit: "Remove this Google account",
    pending: "Removing",
    consequence:
      "It will no longer be able to sign in to this account, and every other browser is signed out. You can allow it again later.",
  },
  allow: {
    open: "Allow again",
    submit: "Allow this Google account again",
    pending: "Allowing",
    consequence:
      "It is added to this account again the next time it signs in, if Google still says it holds this email address.",
  },
} as const;

/**
 * One Google account in "Ways to sign in" (issue #87), with its one control: Remove, or
 * Allow again for a removed one. The control opens a confirmation in place that asks for
 * proof beyond the session: the password, a Google sign-in made moments ago, or, when
 * neither is at hand, a new sign-in with another Google account of this Shoko account.
 */
export function GoogleIdentityRow({
  id,
  kind,
  action,
  label,
  badge,
  detail,
  proof,
}: {
  id: string;
  kind: keyof typeof WORDS;
  action: FormAction;
  label: string;
  badge: string | null;
  detail: string;
  proof: Proof;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const words = WORDS[kind];
  return (
    <li className="space-y-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <span className="break-words">{label}</span>
            {badge ? <Badge variant={kind === "allow" ? "muted" : "outline"}>{badge}</Badge> : null}
          </span>
          <span className="block text-xs text-muted">{detail}</span>
        </div>
        {proof === null ? (
          <span className="text-xs text-muted">The only way to sign in</span>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-expanded={open}
            aria-controls={panel}
            aria-label={`${open ? "Cancel" : words.open}: ${label}`}
            onClick={() => setOpen((was) => !was)}
          >
            {open ? "Cancel" : words.open}
          </Button>
        )}
      </div>
      {open && proof ? (
        <div id={panel} role="group" aria-label={`${words.open}: ${label}`} className="max-w-xl">
          {proof === "google-needed" ? (
            <ConfirmWithGoogle consequence={words.consequence} open={words.open} />
          ) : (
            <ActionForm action={action} label={`${words.submit}: ${label}`}>
              {({ fieldErrors, pending }) => (
                <>
                  <input type="hidden" name="id" value={id} />
                  <p className="text-sm">{words.consequence}</p>
                  {proof === "password" ? (
                    <TextField
                      name="password"
                      id={`${panel}-password`}
                      type="password"
                      label="Your Shoko password, to confirm it is you"
                      autoComplete="current-password"
                      autoFocus
                      required
                      error={fieldErrors.password}
                    />
                  ) : (
                    <p className="text-sm text-muted">
                      You signed in with another Google account of this Shoko account in the last 5
                      minutes, which confirms it is you.
                    </p>
                  )}
                  <SubmitButton pending={pending} variant="secondary" pendingLabel={words.pending}>
                    {words.submit}
                  </SubmitButton>
                </>
              )}
            </ActionForm>
          )}
        </div>
      ) : null}
    </li>
  );
}

/**
 * No password and no fresh Google sign-in: the person signs in again with another Google
 * account of this Shoko account, and comes back here with a session that proves it.
 */
function ConfirmWithGoogle({ consequence, open }: { consequence: string; open: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function onClick() {
    setPending(true);
    setError(null);
    const { error } = await authClient.signIn.social({
      provider: "google",
      callbackURL: "/app/settings#sign-in",
      // A cancel or a refusal comes back here with a code, which GoogleConfirmationRefused
      // explains (the sign-in page would send a signed-in person on without a word).
      errorCallbackURL: "/app/settings",
    });
    // On success the browser is already on its way to Google.
    if (error) {
      setPending(false);
      setError(error.message ?? "Could not reach Google. Try again.");
    }
  }
  return (
    <div className="space-y-5">
      {error ? <Notice tone="error" title={error} /> : null}
      <p className="text-sm">{consequence}</p>
      <p className="text-sm">
        This account has no password, so confirm it is you with Google: sign in with another Google
        account listed here, then press {open} again within 5 minutes.
      </p>
      <Button type="button" variant="secondary" onClick={onClick} disabled={pending}>
        {pending ? "Going to Google" : "Continue with Google"}
      </Button>
    </div>
  );
}

/**
 * Back from "Continue with Google" above without a sign-in (cancelled at Google, or a Google
 * account Shoko refuses): says why, by the code in the URL, in the words the sign-in page
 * uses. Only the code is read; the URL's own description is never shown.
 */
export function GoogleConfirmationRefused() {
  const code = useSearchParams().get("error");
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (code) place.current?.scrollIntoView({ block: "center" });
  }, [code]);
  const error = googleSignInError(code);
  if (!error) return null;
  return (
    <div ref={place} className="max-w-2xl">
      <Notice tone="error" title={error.title}>
        {error.detail}
      </Notice>
    </div>
  );
}
