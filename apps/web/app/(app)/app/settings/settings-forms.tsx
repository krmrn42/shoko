"use client";

import { Checkbox } from "@shoko/ui";
import type { FormAction } from "@/lib/dashboard/result";
import { ActionForm, SubmitButton, TextField } from "../_components/action";

export function PasswordForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      resetOnSuccess
      className="max-w-xl space-y-5"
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
            Sign out my other browsers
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
 * ask for. Setting one adds a second way to sign in; Google keeps working.
 */
export function SetPasswordForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      resetOnSuccess
      className="max-w-xl space-y-5"
      label="Set a password"
    >
      {({ fieldErrors, pending }) => (
        <>
          <p className="text-sm">
            You sign in with Google, so this account has no password. Set one to also sign in with
            your email address.
          </p>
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
          <SubmitButton pending={pending} variant="secondary" pendingLabel="Setting">
            Set password
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}
