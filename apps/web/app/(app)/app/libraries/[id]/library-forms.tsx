"use client";

import { Field, Select } from "@shoko/ui";
import { PAID_PLANS_ON_SALE } from "@shoko/config/paid-plans";
import type { FormAction } from "@/lib/dashboard/result";
import { ActionForm, SubmitButton, TextField } from "../../_components/action";

const FREQUENCIES = [
  { value: "daily", label: "Daily" },
  { value: "hourly", label: "Hourly" },
  { value: "live", label: "Every 5 minutes" },
];

export function RenameForm({ action, name }: { action: FormAction; name: string }) {
  return (
    <ActionForm action={action} className="flex flex-wrap items-start gap-3" label="Rename">
      {({ fieldErrors, pending }) => (
        <>
          <div className="min-w-field flex-1">
            <TextField
              name="name"
              id="rename"
              label="Name"
              defaultValue={name}
              maxLength={140}
              required
              error={fieldErrors.name}
            />
          </div>
          <SubmitButton pending={pending} variant="secondary" className="mt-label">
            Rename
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}

export function FrequencyForm({
  action,
  current,
  allowed,
  free,
}: {
  action: FormAction;
  current: string;
  allowed: string[];
  free: boolean;
}) {
  return (
    <ActionForm action={action} className="flex flex-wrap items-start gap-3" label="Sync frequency">
      {({ fieldErrors, pending }) => (
        <>
          <div className="min-w-field flex-1">
            <Field
              label="Sync"
              htmlFor="frequency"
              hint={
                free
                  ? // #350: the paid plan is named only while it can be bought.
                    PAID_PLANS_ON_SALE
                    ? "The free plan syncs once a day. Faster syncs come with the paid plan."
                    : "The free plan syncs once a day."
                  : undefined
              }
              error={fieldErrors.syncFrequency}
            >
              <Select id="frequency" name="syncFrequency" defaultValue={current}>
                {FREQUENCIES.map((f) => (
                  <option key={f.value} value={f.value} disabled={!allowed.includes(f.value)}>
                    {f.label}
                    {allowed.includes(f.value) ? "" : " (paid plan)"}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <SubmitButton
            pending={pending}
            variant="secondary"
            className="mt-label"
            disabled={allowed.length < 2}
          >
            Save
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}

export function CredentialForm({
  action,
  label,
  help,
}: {
  action: FormAction;
  label: string;
  help: string;
}) {
  return (
    <ActionForm
      action={action}
      resetOnSuccess
      className="flex flex-wrap items-start gap-3"
      label="Replace token"
    >
      {({ fieldErrors, pending }) => (
        <>
          <div className="min-w-field flex-1">
            <TextField
              name="credential"
              id="credential"
              type="password"
              label={`New ${label.charAt(0).toLowerCase()}${label.slice(1)}`}
              hint={`${help} The saved token is never shown.`}
              autoComplete="off"
              spellCheck={false}
              required
              error={fieldErrors.credential}
            />
          </div>
          <SubmitButton
            pending={pending}
            variant="secondary"
            pendingLabel="Replacing"
            className="mt-label"
          >
            Replace token
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}

export function GrantForm({
  action,
  groups,
}: {
  action: FormAction;
  groups: Array<{ id: string; name: string }>;
}) {
  if (groups.length === 0) return null;
  return (
    <ActionForm
      action={action}
      className="flex flex-wrap items-start gap-3"
      label="Give a group access"
    >
      {({ pending }) => (
        <>
          <div className="min-w-field flex-1">
            <Field label="Give a group access" htmlFor="grant-group">
              <Select id="grant-group" name="groupId" required>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <SubmitButton pending={pending} variant="secondary" className="mt-label">
            Give access
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}

/** Typed confirmation: the button does nothing until the name matches. */
export function DeleteLibraryForm({ action, name }: { action: FormAction; name: string }) {
  return (
    <ActionForm action={action} className="max-w-form space-y-4" label="Delete library">
      {({ fieldErrors, pending }) => (
        <>
          <TextField
            name="confirmation"
            id="confirm-delete"
            label={
              <>
                Type <span className="font-mono">{name}</span> to confirm
              </>
            }
            autoComplete="off"
            spellCheck={false}
            required
            error={fieldErrors.confirmation}
          />
          <SubmitButton pending={pending} variant="danger" pendingLabel="Deleting">
            Delete library
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}
