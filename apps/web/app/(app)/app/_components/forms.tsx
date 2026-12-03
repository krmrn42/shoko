"use client";

import { useId, type ReactNode } from "react";
import { Field, Select } from "@shoko/ui";
import type { FormAction } from "@/lib/dashboard/result";
import { ActionForm, SubmitButton, TextField } from "./action";

/** One text field and a button on one line (wraps on phones). */
export function InlineTextForm<T>({
  action,
  name,
  label,
  submitLabel,
  defaultValue,
  placeholder,
  hint,
  maxLength = 80,
  resetOnSuccess = false,
  primary = false,
  type = "text",
  success,
}: {
  action: FormAction<T>;
  name: string;
  label: ReactNode;
  submitLabel: string;
  defaultValue?: string;
  placeholder?: string;
  hint?: ReactNode;
  maxLength?: number;
  resetOnSuccess?: boolean;
  primary?: boolean;
  type?: string;
  success?: string;
}) {
  // Unique per form: two of these on one page may share a field name (Settings has two
  // "name" fields), and a label must point at its own input.
  const id = useId();
  return (
    <ActionForm
      action={action}
      resetOnSuccess={resetOnSuccess}
      success={success}
      className="flex flex-wrap items-start gap-3"
      label={submitLabel}
    >
      {({ fieldErrors, pending }) => (
        <>
          <div className="min-w-field flex-1">
            <TextField
              name={name}
              id={id}
              label={label}
              defaultValue={defaultValue}
              placeholder={placeholder}
              hint={hint}
              maxLength={maxLength}
              type={type}
              autoComplete="off"
              required
              error={fieldErrors[name]}
            />
          </div>
          <SubmitButton
            pending={pending}
            variant={primary ? "primary" : "secondary"}
            className="mt-label"
          >
            {submitLabel}
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}

/** One select and a button. Renders nothing when there is nothing to choose. */
export function InlineSelectForm<T>({
  action,
  name,
  label,
  submitLabel,
  options,
  emptyText,
}: {
  action: FormAction<T>;
  name: string;
  label: ReactNode;
  submitLabel: string;
  options: Array<{ value: string; label: string; group?: string }>;
  /** Shown instead of the form when there is nothing left to choose. */
  emptyText?: ReactNode;
}) {
  if (options.length === 0) {
    return emptyText ? <p className="text-sm text-muted">{emptyText}</p> : null;
  }
  const groups = [...new Set(options.map((o) => o.group ?? ""))];
  return (
    <ActionForm action={action} className="flex flex-wrap items-start gap-3" label={submitLabel}>
      {({ fieldErrors, pending }) => (
        <>
          <div className="min-w-field flex-1">
            <Field label={label} htmlFor={`select-${name}`} error={fieldErrors[name]}>
              <Select id={`select-${name}`} name={name} required>
                {groups.length > 1
                  ? groups.map((g) => (
                      <optgroup key={g} label={g}>
                        {options
                          .filter((o) => (o.group ?? "") === g)
                          .map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                      </optgroup>
                    ))
                  : options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
              </Select>
            </Field>
          </div>
          <SubmitButton pending={pending} variant="secondary" className="mt-label">
            {submitLabel}
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}

/** Destructive action gated on typing an exact value (a name or email). */
export function TypedConfirmForm<T>({
  action,
  expected,
  submitLabel,
  pendingLabel = "Deleting",
}: {
  action: FormAction<T>;
  expected: string;
  submitLabel: string;
  pendingLabel?: string;
}) {
  return (
    <ActionForm action={action} className="max-w-form space-y-4" label={submitLabel}>
      {({ fieldErrors, pending }) => (
        <>
          <TextField
            name="confirmation"
            id={`confirm-${submitLabel.replace(/\s+/g, "-").toLowerCase()}`}
            label={
              <>
                Type <span className="font-mono">{expected}</span> to confirm
              </>
            }
            autoComplete="off"
            spellCheck={false}
            required
            error={fieldErrors.confirmation}
          />
          <SubmitButton pending={pending} variant="danger" pendingLabel={pendingLabel}>
            {submitLabel}
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}
