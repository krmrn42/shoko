"use client";

import { Checkbox } from "@shoko/ui";
import type { FormAction } from "@/lib/dashboard/result";
import { ActionForm, SubmitButton, TextField } from "../_components/action";

export function PasswordForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      resetOnSuccess
      className="max-w-form space-y-5"
      label="Change password"
    >
      {({ fieldErrors, pending }) => (
        <>
          <TextField
            name="current"
            id="password-current"
            type="password"
            label="Current password"
            autoComplete="current-password"
            required
            error={fieldErrors.current}
          />
          <TextField
            name="next"
            id="password-next"
            type="password"
            label="New password"
            hint="At least 10 characters."
            autoComplete="new-password"
            minLength={10}
            required
            error={fieldErrors.next}
          />
          <label className="flex items-center gap-3 text-sm">
            <Checkbox name="signOutOthers" defaultChecked />
            Also sign out my other browsers when the password changes
          </label>
          <SubmitButton pending={pending} variant="secondary" pendingLabel="Changing">
            Change password
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}

/**
 * Issue #62: an account made through Google has no password, so there is no current one to
 * ask for. A session alone may not set one: the link goes to the account's address, and
 * choosing the password there signs the account out everywhere. Google keeps working.
 */
export function SetPasswordForm({
  action,
  email,
  google,
}: {
  action: FormAction;
  email: string;
  /** Whether a Google account is linked (an account can have neither for a while). */
  google: boolean;
}) {
  return (
    <ActionForm action={action} className="max-w-form space-y-5" label="Set a password">
      {({ pending }) => (
        <>
          <p className="text-sm">
            {google
              ? "You sign in with Google, so this account has no password."
              : "This account has no password."}{" "}
            To sign in with your email address, we email a link to {email}; you choose the password
            there. That signs you out everywhere, and the link works once, for 1 hour.
          </p>
          <SubmitButton pending={pending} variant="secondary" pendingLabel="Sending">
            Email me a link to set a password
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}
