"use client";

import { useState } from "react";
import type { SourceDefinition } from "@shoko/connectors";
import { Checkbox, Field, Notice, Select, buttonClass, cn } from "@shoko/ui";
import { ActionForm, SubmitButton, TextField } from "../../_components/action";
import { createLibraryAction } from "../actions";

const FREQUENCIES = [
  { value: "daily", label: "Daily" },
  { value: "hourly", label: "Hourly" },
  { value: "live", label: "Every 5 minutes" },
];

export function AddLibraryForm({
  sources,
  initialSource,
  frequencies,
  plan,
  groups,
  githubApp,
}: {
  sources: SourceDefinition[];
  initialSource: string | null;
  frequencies: string[];
  plan: "free" | "paid";
  groups: Array<{ id: string; name: string }>;
  /** D24: whether this server can run the GitHub App flow, and a message from the last try. */
  githubApp: { available: boolean; error: string | null };
}) {
  const [type, setType] = useState<string | null>(
    sources.some((s) => s.type === initialSource) ? initialSource : null,
  );
  const source = sources.find((s) => s.type === type) ?? null;

  return (
    <ActionForm action={createLibraryAction} className="space-y-10" label="Add a library">
      {({ fieldErrors, pending }) => (
        <>
          <fieldset className="space-y-3">
            <legend className="mb-3 text-lg font-semibold">Source</legend>
            {fieldErrors.sourceType ? (
              <p role="alert" className="text-sm font-semibold">
                Error: {fieldErrors.sourceType}
              </p>
            ) : null}
            <div className="grid gap-2 sm:grid-cols-2">
              {sources.map((s) => (
                <label
                  key={s.type}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 border px-4 py-3",
                    "focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-fg",
                    type === s.type
                      ? "border-2 border-fg bg-fg text-bg"
                      : "border-line hover:bg-wash",
                  )}
                >
                  <input
                    type="radio"
                    name="sourceType"
                    value={s.type}
                    checked={type === s.type}
                    onChange={() => setType(s.type)}
                    className="mt-1.5 size-3.5 shrink-0 accent-current"
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-semibold">{s.label}</span>
                    <span
                      className={cn("block text-xs", type === s.type ? "text-bg" : "text-muted")}
                    >
                      {s.summary}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {source?.connect === "github_app" ? (
            <GithubAppPanel {...githubApp} />
          ) : source ? (
            <>
              <fieldset className="max-w-xl space-y-5">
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
                    hint={
                      field.help ?? (field.kind === "list" ? "Separate with commas." : undefined)
                    }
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
                    hint={
                      <>{source.credential.help} Stored encrypted. You will not see it again.</>
                    }
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    required
                    error={fieldErrors.credential}
                  />
                ) : null}
              </fieldset>

              <fieldset className="max-w-xl space-y-5">
                <legend className="mb-3 text-lg font-semibold">Settings</legend>
                <TextField
                  name="name"
                  label="Name (optional)"
                  hint="What agents see. Defaults to the repository or source name."
                  maxLength={80}
                  error={fieldErrors.name}
                />
                <Field
                  label="Sync"
                  htmlFor="f-syncFrequency"
                  hint={plan === "free" ? "The free plan syncs once a day." : undefined}
                  error={fieldErrors.syncFrequency}
                >
                  <Select id="f-syncFrequency" name="syncFrequency" defaultValue="daily">
                    {FREQUENCIES.map((f) => (
                      <option
                        key={f.value}
                        value={f.value}
                        disabled={!frequencies.includes(f.value)}
                      >
                        {f.label}
                        {frequencies.includes(f.value) ? "" : " (paid plan)"}
                      </option>
                    ))}
                  </Select>
                </Field>
              </fieldset>

              <fieldset className="max-w-xl space-y-3">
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

              <div className="flex flex-wrap items-center gap-4 border-t border-line pt-6">
                <SubmitButton pending={pending} pendingLabel="Adding">
                  Add library
                </SubmitButton>
                <p className="text-sm text-muted">The first sync starts right away.</p>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted">Choose a source to continue.</p>
          )}
        </>
      )}
    </ActionForm>
  );
}

/**
 * D24: GitHub repositories other than public ones are added through the Shoko GitHub App.
 * Plain links (GET): the routes check the session and role, and nothing is linked until the
 * person's GitHub authorization comes back.
 */
function GithubAppPanel({ available, error }: { available: boolean; error: string | null }) {
  return (
    <section className="max-w-xl space-y-5" aria-labelledby="github-app-heading">
      <h2 id="github-app-heading" className="text-lg font-semibold">
        Connect through the Shoko GitHub App
      </h2>
      {error ? (
        <p role="alert" className="border-2 border-fg px-4 py-3 text-sm font-semibold">
          {error}
        </p>
      ) : null}
      {available ? (
        <>
          <p className="text-sm">
            Install the app on your GitHub account or organization and choose which repositories it
            may read. Shoko gets read-only access to their contents and metadata, nothing else, and
            no token is pasted or stored. Then pick a repository here.
          </p>
          <div className="flex flex-wrap gap-3">
            <a href="/api/github/install" className={buttonClass("primary")}>
              Install the Shoko GitHub App
            </a>
            <a href="/api/github/authorize" className={buttonClass("secondary")}>
              Choose from installed
            </a>
          </div>
          <p className="text-sm text-muted">
            GitHub asks you to authorize the app, so Shoko can see which installations and
            repositories your GitHub account can access. You can only add repositories you can see
            yourself. To stop access, uninstall the app on GitHub.
          </p>
        </>
      ) : (
        <Notice title="This Shoko server is not set up for the GitHub App yet.">
          Public repositories can still be added as a public GitHub repository.
        </Notice>
      )}
    </section>
  );
}
