"use client";

import { useMemo, useState } from "react";
import { Checkbox, Field, Input, Select } from "@shoko/ui";
import { ActionForm, SubmitButton, TextField } from "../../../_components/action";
import { createGithubLibraryAction } from "../../actions";

const FREQUENCIES = [
  { value: "daily", label: "Daily" },
  { value: "hourly", label: "Hourly" },
  { value: "live", label: "Every 5 minutes" },
];

interface Installation {
  id: string;
  account: string;
  truncated: boolean;
  repositories: Array<{ id: string; fullName: string; private: boolean; defaultBranch: string }>;
}

export function GithubLibraryForm({
  flow,
  githubLogin,
  installations,
  initialInstallation,
  frequencies,
  plan,
  groups,
}: {
  flow: string;
  githubLogin: string;
  installations: Installation[];
  initialInstallation: string;
  frequencies: string[];
  plan: "free" | "paid";
  groups: Array<{ id: string; name: string }>;
}) {
  const [installationId, setInstallationId] = useState(initialInstallation);
  const [filter, setFilter] = useState("");
  const installation = installations.find((i) => i.id === installationId) ?? installations[0]!;
  const repositories = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return installation.repositories.filter((r) => !f || r.fullName.toLowerCase().includes(f));
  }, [installation, filter]);
  const [repositoryId, setRepositoryId] = useState("");
  const repository = installation.repositories.find((r) => r.id === repositoryId);

  return (
    <ActionForm
      action={createGithubLibraryAction}
      className="space-y-10"
      label="Add a GitHub repository"
    >
      {({ fieldErrors, pending }) => (
        <>
          <input type="hidden" name="flow" value={flow} />
          <fieldset className="max-w-xl space-y-5">
            <legend className="mb-3 text-lg font-semibold">Repository</legend>
            <p className="text-sm text-muted">Signed in to GitHub as {githubLogin}.</p>
            <Field
              label="Installation"
              htmlFor="f-installationId"
              error={fieldErrors.installationId}
            >
              <Select
                id="f-installationId"
                name="installationId"
                value={installation.id}
                onChange={(e) => {
                  setInstallationId(e.target.value);
                  setRepositoryId("");
                }}
              >
                {installations.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.account}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Find a repository" htmlFor="f-filter">
              <Input
                id="f-filter"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <Field
              label="Repository"
              htmlFor="f-repositoryId"
              error={fieldErrors.repositoryId}
              hint={
                installation.truncated
                  ? "Showing the first 1,000 repositories. Use the search to find others."
                  : undefined
              }
            >
              <Select
                id="f-repositoryId"
                name="repositoryId"
                value={repositoryId}
                onChange={(e) => setRepositoryId(e.target.value)}
                required
              >
                <option value="" disabled>
                  Choose a repository
                </option>
                {repositories.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.fullName}
                    {r.private ? " (private)" : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <TextField
              key={repositoryId}
              name="ref"
              label="Branch (optional)"
              placeholder={repository ? repository.defaultBranch : "default branch"}
              hint="Empty: the repository's default branch."
              autoComplete="off"
              spellCheck={false}
              error={fieldErrors.ref}
            />
          </fieldset>

          <fieldset className="max-w-xl space-y-5">
            <legend className="mb-3 text-lg font-semibold">Settings</legend>
            <TextField
              name="name"
              label="Name (optional)"
              hint="What agents see. Defaults to the repository name."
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
                  <option key={f.value} value={f.value} disabled={!frequencies.includes(f.value)}>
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
      )}
    </ActionForm>
  );
}
