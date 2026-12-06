"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Button, Checkbox, Field, Input, Select } from "@shoko/ui";
import { ActionForm, SubmitButton } from "../../../_components/action";
import { createGithubLibrariesAction } from "../../actions";

const FREQUENCIES = [
  { value: "daily", label: "Daily" },
  { value: "hourly", label: "Hourly" },
  { value: "live", label: "Every 5 minutes" },
];

/** Above this many repositories an account's list gets a filter box. */
const FILTER_FROM = 9;
/** As `MAX_REPOSITORIES_PER_SUBMISSION` on the server. */
const MAX_AT_ONCE = 100;

interface Repository {
  id: string;
  fullName: string;
  private: boolean;
  archived: boolean;
  /** The id of the library that already reads it, "deleting", or null. */
  added: string | null;
}

interface Installation {
  id: string;
  account: string;
  truncated: boolean;
  repositories: Repository[];
}

/**
 * D25: one checklist per GitHub account. A ticked repository becomes a library named
 * `owner/repo` on its default branch; there is no name, branch or access field. The server
 * checks the whole selection again (`createGithubLibraries`) and adds all of it or none.
 */
export function GithubRepositoriesForm({
  flow,
  githubLogin,
  installations,
  suspended,
  frequencies,
  plan,
  room,
}: {
  flow: string;
  githubLogin: string;
  installations: Installation[];
  suspended: string[];
  frequencies: string[];
  plan: "free" | "paid";
  /** How many more libraries the plan holds; null when it has no such limit. */
  room: number | null;
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const count = selected.size;
  const limit = Math.min(room ?? MAX_AT_ONCE, MAX_AT_ONCE);
  const over = count > limit;

  const set = (keys: string[], on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });

  return (
    <ActionForm
      action={createGithubLibrariesAction}
      className="max-w-text space-y-10"
      label="Add GitHub repositories"
    >
      {({ fieldErrors, pending }) => (
        <>
          <input type="hidden" name="flow" value={flow} />
          {/* The selection is posted from state, so a ticked repository hidden by a filter
              is still sent. */}
          {[...selected].map((key) => (
            <input key={key} type="hidden" name="repository" value={key} />
          ))}
          <p className="text-sm text-muted">
            Signed in to GitHub as {githubLogin}. You see the repositories your GitHub account can
            see through the Shoko GitHub App.{" "}
            <a href="/api/github/install" className="text-fg underline">
              Add an account or change its repositories on GitHub
            </a>
            .
          </p>
          {fieldErrors.repositories ? (
            <p role="alert" className="border-2 border-fg px-4 py-3 text-sm font-semibold">
              Error. {fieldErrors.repositories}
            </p>
          ) : null}

          {installations.map((installation) => (
            <InstallationChecklist
              key={installation.id}
              installation={installation}
              selected={selected}
              set={set}
            />
          ))}

          {suspended.length > 0 ? (
            <p className="text-sm text-muted">
              Suspended on GitHub, so not listed: {suspended.join(", ")}.
            </p>
          ) : null}

          {plan === "paid" ? (
            <fieldset className="max-w-form space-y-5">
              <legend className="mb-3 text-lg font-semibold">Sync</legend>
              <Field
                label="How often"
                htmlFor="f-syncFrequency"
                hint="For every repository added now. Change it per library later."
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
            </fieldset>
          ) : (
            // #377: nothing to choose on the free plan.
            <div className="max-w-form space-y-1.5">
              <p className="text-sm font-medium">Sync</p>
              <p className="text-sm">Every 5 minutes</p>
            </div>
          )}

          <div className="space-y-3 border-t border-rule pt-6">
            <p className="text-sm" role="status">
              <span className="font-semibold tabular-nums">{count} selected.</span>{" "}
              {room !== null ? (
                <span className={over ? "font-semibold" : "text-muted"}>
                  The free plan has room for {room} more {room === 1 ? "library" : "libraries"}
                  {over ? `. Untick ${count - limit} to continue.` : ", synced every 5 minutes."}
                </span>
              ) : over ? (
                <span className="font-semibold">
                  Add up to {MAX_AT_ONCE} at a time. Untick {count - limit} to continue.
                </span>
              ) : null}
            </p>
            <div className="flex flex-wrap items-center gap-4">
              <SubmitButton pending={pending} pendingLabel="Adding" disabled={count === 0 || over}>
                {count <= 1 ? "Add library" : `Add ${count} libraries`}
              </SubmitButton>
              <p className="max-w-prose text-sm text-muted">
                Each library is named after its repository, reads the default branch, and can be
                read by everyone in this organization. Change who can read it on the library&apos;s
                page. The first syncs start right away.
              </p>
            </div>
          </div>
        </>
      )}
    </ActionForm>
  );
}

function InstallationChecklist({
  installation,
  selected,
  set,
}: {
  installation: Installation;
  selected: ReadonlySet<string>;
  set: (keys: string[], on: boolean) => void;
}) {
  const [filter, setFilter] = useState("");
  const key = (r: Repository) => `${installation.id}:${r.id}`;
  const available = installation.repositories.filter((r) => r.added === null);
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return installation.repositories.filter((r) => !f || r.fullName.toLowerCase().includes(f));
  }, [installation, filter]);
  const shownAvailable = shown.filter((r) => r.added === null);
  const picked = available.filter((r) => selected.has(key(r))).length;
  const headingId = `installation-${installation.id}`;

  return (
    <fieldset aria-labelledby={headingId}>
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-rule pb-3">
        <div>
          <h2 id={headingId} className="text-lg font-semibold">
            {installation.account}
          </h2>
          <p className="text-xs text-muted tabular-nums">
            {picked} of {available.length} selected
            {installation.repositories.length > available.length
              ? `, ${installation.repositories.length - available.length} already added`
              : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={shownAvailable.length === 0}
            onClick={() => set(shownAvailable.map(key), true)}
          >
            Select all
          </Button>
          <Button size="sm" disabled={picked === 0} onClick={() => set(available.map(key), false)}>
            Select none
          </Button>
        </div>
      </div>
      {installation.repositories.length >= FILTER_FROM ? (
        <div className="pt-4">
          <Input
            aria-label={`Filter the repositories of ${installation.account}`}
            placeholder="Filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      ) : null}
      <ul className="divide-y divide-rule">
        {shown.map((r) => (
          <li key={r.id}>
            <label
              className={
                r.added === null
                  ? "flex cursor-pointer items-center gap-3 py-3 hover:bg-wash"
                  : "flex items-center gap-3 py-3"
              }
            >
              {r.added === null ? (
                <Checkbox
                  checked={selected.has(key(r))}
                  onChange={(e) => set([key(r)], e.target.checked)}
                />
              ) : (
                <Checkbox checked disabled readOnly aria-label={`${r.fullName}, already added`} />
              )}
              <span className="min-w-0 flex-1 truncate font-mono text-sm">{r.fullName}</span>
              <span className="shrink-0 text-xs text-muted">
                {[r.private ? "Private" : "Public", r.archived ? "archived" : null]
                  .filter(Boolean)
                  .join(", ")}
              </span>
              {r.added === "deleting" ? (
                <span className="w-16 shrink-0 sm:w-24 text-right text-xs">Being deleted</span>
              ) : r.added ? (
                <Link
                  href={`/app/libraries/${r.added}`}
                  className="w-16 shrink-0 sm:w-24 text-right text-xs underline"
                >
                  Added
                </Link>
              ) : (
                <span className="w-16 shrink-0 sm:w-24" aria-hidden="true" />
              )}
            </label>
          </li>
        ))}
      </ul>
      {shown.length === 0 ? (
        <p className="py-3 text-sm text-muted">No repository matches the filter.</p>
      ) : null}
      {installation.truncated ? (
        <p className="pt-3 text-sm text-muted">
          Showing the first 1,000 repositories of {installation.account}.
        </p>
      ) : null}
    </fieldset>
  );
}
