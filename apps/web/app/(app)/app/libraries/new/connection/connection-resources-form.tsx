"use client";

import { Checkbox, Field, Select } from "@shoko/ui";
import { ActionForm, SubmitButton } from "../../../_components/action";
import { createConnectionLibrariesAction } from "../../actions";

const FREQUENCIES = [
  { value: "daily", label: "Daily" },
  { value: "hourly", label: "Hourly" },
  { value: "live", label: "Every 5 minutes" },
];

interface Resource {
  id: string;
  name: string;
  /** The name its library gets. */
  library: string;
  added: boolean;
}

/**
 * D25: a ticked resource becomes a library read through the connection. The server checks
 * the whole selection again (`createConnectionLibraries`) and adds all of it or none.
 */
export function ConnectionResourcesForm({
  flow,
  resources,
  frequencies,
  plan,
  room,
}: {
  flow: string;
  resources: Resource[];
  frequencies: string[];
  plan: "free" | "paid";
  /** How many more libraries the plan holds; null when it has no such limit. */
  room: number | null;
}) {
  return (
    <ActionForm
      action={createConnectionLibrariesAction}
      className="max-w-3xl space-y-8"
      label="Add libraries"
    >
      {({ fieldErrors, pending }) => (
        <>
          <input type="hidden" name="flow" value={flow} />
          {fieldErrors.resources ? (
            <p role="alert" className="border-2 border-line px-4 py-3 text-sm font-semibold">
              Error. {fieldErrors.resources}
            </p>
          ) : null}
          {/* min-w-0: a fieldset is otherwise as wide as its longest name. */}
          <fieldset className="min-w-0">
            <legend className="mb-2 text-lg font-semibold">What to index</legend>
            <ul className="divide-y divide-line/15 border-y border-line">
              {resources.map((resource) => (
                <li key={resource.id}>
                  <label className="flex items-start gap-3 py-2.5">
                    {resource.added ? (
                      <Checkbox className="mt-0.5" checked disabled readOnly />
                    ) : (
                      <Checkbox className="mt-0.5" name="resource" value={resource.id} />
                    )}
                    {/* Wrapped, never cut: the end of a long name is what tells two apart. */}
                    <span className="min-w-0 flex-1 font-mono text-sm break-words">
                      {resource.library}
                    </span>
                    {resource.added ? <span className="shrink-0 text-xs">Added</span> : null}
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          {plan === "paid" ? (
            <Field
              label="How often to sync"
              htmlFor="f-syncFrequency"
              hint="For everything added now. Change it per library later."
              error={fieldErrors.syncFrequency}
            >
              <Select id="f-syncFrequency" name="syncFrequency" defaultValue="daily">
                {FREQUENCIES.map((f) => (
                  <option key={f.value} value={f.value} disabled={!frequencies.includes(f.value)}>
                    {f.label}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <div className="space-y-3">
            {room !== null ? (
              <p className="text-sm text-muted">
                The free plan has room for {room} more {room === 1 ? "library" : "libraries"},
                synced once a day.
              </p>
            ) : null}
            <SubmitButton pending={pending} pendingLabel="Adding">
              Add libraries
            </SubmitButton>
            <p className="max-w-prose text-sm text-muted">
              Each library can be read by everyone in this organization. Change who can read it on
              the library&apos;s page. The first syncs start right away.
            </p>
          </div>
        </>
      )}
    </ActionForm>
  );
}
