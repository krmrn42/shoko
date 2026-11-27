"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { authClient, wordsFor } from "@shoko/auth/client";
import { SIGN_IN_METHODS_PAGE, SIGN_IN_METHODS_PATH } from "@shoko/auth/constants";
import { Badge, Button, List, Notice } from "@shoko/ui";
import type { SignInChangeResult } from "@/lib/dashboard/account";
import type { ActionResult, FormAction } from "@/lib/dashboard/result";
import { googleConfirmationError } from "@/lib/google-sign-in";
import { signInChangeDone } from "@/lib/sign-in-change-words";
import { GOOGLE_TRIP_PATIENCE_MS, GOOGLE_UNREACHED } from "../../../(auth)/google-button";
import { ActionForm, SubmitButton, TextField } from "../_components/action";

/** How the person proves themselves for a change (@shoko/auth, identities.ts). */
type Proof = "google" | "password" | "google-needed";
type Kind = "remove" | "allow" | "sign-out";
type ChangeAction = FormAction<SignInChangeResult>;

export interface SignInMethodRow {
  key: string;
  /** May hold text a person chose (a Google account's name): always wrapped, never trusted. */
  label: string;
  badge?: string | null;
  badgeVariant?: "outline" | "solid" | "muted";
  detail: string;
  /** The one control of the row, or why it has none. */
  change?: { kind: Kind; id: string; proof: Proof } | "only-way-in";
}

const WORDS: Record<Kind, { open: string; submit: string; pending: string; consequence: string }> =
  {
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
    "sign-out": {
      open: "Sign out everywhere else",
      submit: "Sign out every other browser",
      pending: "Signing out",
      consequence:
        "Every browser signed in to this account, except this one, is signed out, and your password stays as it is. API keys and connected AI clients keep working.",
    },
  };

/** Text a person chose can be one unbroken run of 80 characters: it wraps anywhere. */
const WRAP = "min-w-0 [overflow-wrap:anywhere]";

/**
 * The list of "Ways to sign in" (issue #87). Each row has at most one control (Remove,
 * Allow again, Sign out everywhere else) that opens a confirmation in place asking for
 * proof beyond the session: the password, a Google sign-in made moments ago, or, when
 * neither is at hand, a new sign-in with another Google account of this Shoko account.
 *
 * After a change the row that was acted on is often gone. The result is written into a
 * status region above the list, which is always there (so a screen reader announces it),
 * and keyboard focus moves to it instead of falling to the page.
 */
export function SignInMethodsList({
  rows,
  actions,
}: {
  rows: SignInMethodRow[];
  actions: Record<Kind, ChangeAction>;
}) {
  const [done, setDone] = useState<{ text: string; at: number } | null>(null);
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (done) status.current?.focus();
  }, [done]);
  return (
    <div className="max-w-2xl space-y-4">
      <div
        ref={status}
        role="status"
        tabIndex={-1}
        className={done ? "border border-line px-4 py-3 text-sm font-medium" : "sr-only"}
      >
        <span className={WRAP}>{done?.text}</span>
      </div>
      <List>
        {rows.map((row) => (
          <Row
            key={row.key}
            row={row}
            actions={actions}
            onStart={() => setDone(null)}
            onDone={(text) => setDone({ text, at: Date.now() })}
          />
        ))}
      </List>
    </div>
  );
}

function Row({
  row,
  actions,
  onStart,
  onDone,
}: {
  row: SignInMethodRow;
  actions: Record<Kind, ChangeAction>;
  /** A new change is being started or sent: an earlier result no longer stands above it. */
  onStart: () => void;
  onDone: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const region = useRef<HTMLDivElement>(null);
  const change = row.change;
  const control = change && change !== "only-way-in" ? change : null;
  const words = control ? WORDS[control.kind] : null;
  // What the control acts on, for its accessible name.
  const about = control?.kind === "sign-out" ? "" : `: ${row.label}`;
  return (
    <li className="space-y-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <span className={WRAP}>{row.label}</span>
            {row.badge ? <Badge variant={row.badgeVariant ?? "outline"}>{row.badge}</Badge> : null}
          </span>
          <span className={`block text-xs text-muted ${WRAP}`}>{row.detail}</span>
        </div>
        {change === "only-way-in" ? (
          <span className="text-xs text-muted">The only way to sign in</span>
        ) : control && words ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-expanded={open}
            aria-controls={panel}
            aria-label={`${open ? "Cancel" : words.open}${about}`}
            onClick={() => {
              onStart();
              setOpen((was) => !was);
            }}
          >
            {open ? "Cancel" : words.open}
          </Button>
        ) : null}
      </div>
      {open && control && words ? (
        <div
          ref={region}
          id={panel}
          role="group"
          tabIndex={-1}
          aria-label={`${words.open}${about}`}
          className="max-w-xl"
        >
          {control.proof === "google-needed" ? (
            <ConfirmWithGoogle consequence={words.consequence} open={words.open} />
          ) : (
            <ActionForm<SignInChangeResult>
              action={async (previous, form) => {
                onStart();
                // An empty password is answered here, at the field, without asking the server.
                const result =
                  control.proof === "password" && !form.get("password")
                    ? EMPTY_PASSWORD
                    : await actions[control.kind](previous, form);
                // The button that was pressed is disabled while it works, so after a
                // refusal focus would fall to the page: it goes to the field to correct,
                // or to the confirmation, whose error is read out.
                if (!result.ok) {
                  requestAnimationFrame(() => {
                    const field = document.getElementById(`${panel}-password`);
                    (result.fieldErrors?.password && field ? field : region.current)?.focus();
                  });
                }
                return result;
              }}
              onSuccess={(data) => {
                setOpen(false);
                onDone(signInChangeDone(control.kind, row.label, data.notice));
              }}
              label={`${words.submit}${about}`}
            >
              {({ fieldErrors, pending }) => (
                <>
                  <input type="hidden" name="id" value={control.id} />
                  <input type="hidden" name="proof" value={control.proof} />
                  <p className="text-sm">{words.consequence}</p>
                  {control.proof === "password" ? (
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
                      You signed in with {control.kind === "remove" ? "another" : "a"} Google
                      account of this Shoko account in the last 5 minutes, which confirms it is you.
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

const EMPTY_PASSWORD: ActionResult<SignInChangeResult> = {
  ok: false,
  error: "Enter your password.",
  fieldErrors: { password: "Enter your password." },
};

/**
 * No password and no fresh Google sign-in: the person signs in again with another Google
 * account of this Shoko account, and comes back here with a session that proves it.
 */
function ConfirmWithGoogle({ consequence, open }: { consequence: string; open: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Still here long after the trip started (the navigation was stopped): usable again.
  const patience = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearTimeout(patience.current ?? undefined), []);

  /** Asks the server to start the trip; the reason it did not start, or null when it did. */
  async function start(): Promise<string | null> {
    const { data, error } = await authClient.signIn.social({
      provider: "google",
      callbackURL: SIGN_IN_METHODS_PATH,
      // A cancel or a refusal comes back here with a code, which GoogleConfirmationRefused
      // explains (the sign-in page would send a signed-in person on without a word).
      errorCallbackURL: SIGN_IN_METHODS_PAGE,
    });
    // The server's own words when it answered; ours when it could not be reached.
    if (error) return wordsFor(error, GOOGLE_UNREACHED);
    // The client sends the browser to `url` itself; an answer without one starts no trip.
    const answer = data as { url?: string; redirect?: boolean } | null;
    return answer?.url && answer.redirect ? null : GOOGLE_UNREACHED;
  }

  async function onClick() {
    setPending(true);
    setError(null);
    // Every way the trip can fail to start ends with the button usable again.
    const failure = await start().catch(() => GOOGLE_UNREACHED);
    if (failure === null) {
      // On its way to Google: the button stays as it is, for a while.
      patience.current = setTimeout(() => setPending(false), GOOGLE_TRIP_PATIENCE_MS);
      return;
    }
    setPending(false);
    setError(failure);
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
 * account Shoko refuses): says why, by the code in the URL, in words for someone who is
 * signed in and was confirming a change. Only the code is read; the URL's own description
 * is never shown.
 */
export function GoogleConfirmationRefused() {
  const code = useSearchParams().get("error");
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (code) place.current?.scrollIntoView({ block: "center" });
  }, [code]);
  const error = googleConfirmationError(code);
  if (!error) return null;
  return (
    <div ref={place} className="max-w-2xl">
      <Notice tone="error" title={error.title}>
        {error.detail}
      </Notice>
    </div>
  );
}
