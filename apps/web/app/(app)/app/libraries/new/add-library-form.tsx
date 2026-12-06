"use client";

import type { SourceDefinition } from "@shoko/connectors";
import { Checkbox, Field, Select } from "@shoko/ui";
import { ActionForm, SubmitButton, TextField } from "../../_components/action";
import { createLibraryAction } from "../actions";

const FREQUENCIES = [
  { value: "daily", label: "Daily" },
  { value: "hourly", label: "Hourly" },
  { value: "live", label: "Every 5 minutes" },
];

/**
 * The form of one source that still connects with a pasted token (Jira, Confluence,
 * Notion, Linear, until issues #32 to #35). Reached from its tile in the gallery. GitHub
 * never comes here (D25).
 */
export function AddLibraryForm({
  source,
  frequencies,
  plan,
  groups,
}: {
  source: SourceDefinition;
  frequencies: string[];
  plan: "free" | "paid";
  groups: Array<{ id: string; name: string }>;
}) {
  return (
    <ActionForm action={createLibraryAction} className="space-y-10" label={`Add ${source.label}`}>
      {({ fieldErrors, pending }) => (
        <>
          <input type="hidden" name="sourceType" value={source.type} />
          {fieldErrors.sourceType ? (
            <p role="alert" className="text-sm font-semibold">
              Error: {fieldErrors.sourceType}
            </p>
          ) : null}
          <fieldset className="max-w-form space-y-5">
            <legend className="mb-3 text-lg font-semibold">What to read</legend>
            {source.fields.length === 0 && !source.credential ? (
              <p className="text-sm text-muted">Nothing to fill in.</p>
            ) : null}
            {source.fields.map((field) => (
              <TextField
                key={`${source.type}-${field.key}`}
                name={`field:${field.key}`}
                id={`f-${field.key}`}
                label={field.required ? field.label : `${field.label} (optional)`}
                placeholder={field.placeholder}
                hint={field.help ?? (field.kind === "list" ? "Separate with commas." : undefined)}
                type={field.kind === "email" ? "email" : field.kind === "url" ? "url" : "text"}
                autoComplete="off"
                spellCheck={false}
                required={field.required}
                error={fieldErrors[field.key]}
              />
            ))}
            {source.credential ? (
              <TextField
                key={`${source.type}-credential`}
                name="credential"
                label={source.credential.label}
                placeholder={source.credential.placeholder}
                hint={<>{source.credential.help} Stored encrypted. You will not see it again.</>}
                type="password"
                autoComplete="off"
                spellCheck={false}
                required
                error={fieldErrors.credential}
              />
            ) : null}
          </fieldset>

          <fieldset className="max-w-form space-y-5">
            <legend className="mb-3 text-lg font-semibold">Settings</legend>
            <TextField
              name="name"
              label="Name (optional)"
              hint="What agents see. Defaults to the repository or source name."
              maxLength={80}
              error={fieldErrors.name}
            />
            {plan === "paid" ? (
              <Field label="Sync" htmlFor="f-syncFrequency" error={fieldErrors.syncFrequency}>
                <Select id="f-syncFrequency" name="syncFrequency" defaultValue="daily">
                  {FREQUENCIES.map((f) => (
                    <option key={f.value} value={f.value} disabled={!frequencies.includes(f.value)}>
                      {f.label}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              // #377: nothing to choose on the free plan.
              <div className="space-y-1.5">
                <p className="text-sm font-medium">Sync</p>
                <p className="text-sm">Every 5 minutes</p>
              </div>
            )}
          </fieldset>

          <fieldset className="max-w-form space-y-3">
            <legend className="mb-1 text-lg font-semibold">Who can read it</legend>
            <p className="text-sm text-muted">
              Owners and admins can always read every library. Others read it through a group.
            </p>
            {fieldErrors.groups ? (
              <p role="alert" className="text-sm font-semibold">
                Error: {fieldErrors.groups}
              </p>
            ) : null}
            <label className="flex items-center gap-3 text-sm">
              <Checkbox name="everyone" defaultChecked />
              <span>
                <span className="font-medium">Everyone</span>{" "}
                <span className="text-muted">(every person in this organization)</span>
              </span>
            </label>
            {groups.map((g) => (
              <label key={g.id} className="flex items-center gap-3 text-sm">
                <Checkbox name="groupId" value={g.id} />
                <span className="font-medium">{g.name}</span>
              </label>
            ))}
          </fieldset>

          <div className="flex flex-wrap items-center gap-4 border-t border-rule pt-6">
            <SubmitButton pending={pending} pendingLabel="Adding">
              Add library
            </SubmitButton>
            <p className="text-sm text-muted">The first sync starts right away.</p>
          </div>
        </>
      )}
    </ActionForm>
  );
}
