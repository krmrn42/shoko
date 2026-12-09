"use client";

import { useId, useState } from "react";
import { Button, Checkbox, Field, Input, Label, Select } from "@shoko/ui";
import { ActionForm, SubmitButton } from "../../../_components/action";
import { createConnectionLibrariesAction } from "../../actions";

const FREQUENCIES = [
  { value: "daily", label: "Daily" },
  { value: "hourly", label: "Hourly" },
  { value: "live", label: "Every 5 minutes" },
];

/** A filter is worth its space only when the list does not fit on a screen. */
const FILTER_FROM = 8;

interface Resource {
  id: string;
  name: string;
  /** The name its library gets. */
  library: string;
  /** That name unshortened; differs only when it is over the 140-character cap. */
  full: string;
  added: boolean;
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const libraries = (n: number) => `${n} ${n === 1 ? "library" : "libraries"}`;
const more = (n: number) => `${n} more ${n === 1 ? "library" : "libraries"}`;

/**
 * D25, issue #29: the checklist of what a connection can read. A ticked row becomes a
 * library read through the connection. The server checks the whole selection again
 * (`createConnectionLibraries`) and adds all of it or none; what is said here about the
 * plan's room is the same rule, told before the person presses the button.
 */
export function ConnectionResourcesForm({
  flow,
  resources,
  noun,
  account,
  frequencies,
  plan,
  room,
}: {
  flow: string;
  resources: Resource[];
  /** What the provider calls a row: "space", "spaces". */
  noun: { one: string; many: string };
  account: string;
  frequencies: string[];
  plan: "free" | "paid";
  /** How many more libraries the plan holds; null when it has no such limit. */
  room: number | null;
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState("");
  const filterId = useId();
  const countId = useId();
  const rowId = useId();

  const needle = filter.trim().toLowerCase();
  const shown = resources.filter(
    (r) => !needle || `${r.full} ${r.library} ${r.name}`.toLowerCase().includes(needle),
  );
  const open = shown.filter((r) => !r.added);
  const over = room !== null && selected.size > room;

  const toggle = (id: string, on: boolean) =>
    setSelected((before) => {
      const next = new Set(before);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  // "All" and "none" act on what the filter shows, so "filter, then select all" works.
  const setShown = (on: boolean) =>
    setSelected((before) => {
      const next = new Set(before);
      for (const r of open) {
        if (on) next.add(r.id);
        else next.delete(r.id);
      }
      return next;
    });

  return (
    <ActionForm
      action={createConnectionLibrariesAction}
      className="max-w-text space-y-8"
      label="Add libraries"
    >
      {({ fieldErrors, pending }) => (
        <>
          <input type="hidden" name="flow" value={flow} />
          {fieldErrors.resources ? (
            <p role="alert" className="border-2 border-fg px-4 py-3 text-sm font-semibold">
              Error. {fieldErrors.resources}
            </p>
          ) : null}
          {/* min-w-0: a fieldset is otherwise as wide as its longest name. */}
          <fieldset className="min-w-0">
            <legend className="mb-3 text-lg font-semibold">
              {capital(noun.many)} in {account}
            </legend>
            <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              {resources.length >= FILTER_FROM ? (
                <div className="w-full max-w-narrow space-y-1.5">
                  <Label htmlFor={filterId}>Filter by name</Label>
                  <Input
                    id={filterId}
                    type="search"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
              ) : null}
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setShown(true)}
                  disabled={open.length === 0 || open.every((r) => selected.has(r.id))}
                >
                  {needle ? "Select all shown" : "Select all"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setShown(false)}
                  disabled={!open.some((r) => selected.has(r.id))}
                >
                  {needle ? "Select none shown" : "Select none"}
                </Button>
              </div>
            </div>
            <ul className="divide-y divide-rule border-y border-rule">
              {resources.map((resource, index) => (
                // Filtered-out rows stay in the form (hidden), so their ticks are sent.
                <li key={resource.id} hidden={!shown.includes(resource)}>
                  <label className="flex items-start gap-3 py-3">
                    {resource.added ? (
                      <Checkbox className="mt-0.5" checked disabled readOnly />
                    ) : (
                      <Checkbox
                        className="mt-0.5"
                        name="resource"
                        value={resource.id}
                        checked={selected.has(resource.id)}
                        onChange={(event) => toggle(resource.id, event.target.checked)}
                        // The name is the whole name and nothing else; what is said about
                        // a name over the cap is a description.
                        aria-labelledby={`${rowId}-${index}-name`}
                        aria-describedby={
                          resource.full !== resource.library ? `${rowId}-${index}-note` : undefined
                        }
                      />
                    )}
                    {/* The whole name, wrapped, never cut on screen. A name over the cap on
                        library names is shown in full, with the name its library gets
                        said beside it, so neither eye nor screen reader meets a cut name
                        without the whole one. */}
                    <span className="min-w-0 flex-1 text-sm break-words">
                      <span id={`${rowId}-${index}-name`} className="font-mono">
                        {resource.full}
                      </span>
                      {resource.full !== resource.library ? (
                        <span
                          id={`${rowId}-${index}-note`}
                          className="mt-1 block text-xs text-muted"
                        >
                          Longer than a library name may be (140 characters). The library is named{" "}
                          <span className="font-mono">{resource.library}</span>
                        </span>
                      ) : null}
                    </span>
                    {resource.added ? (
                      <span className="shrink-0 text-xs font-semibold">Added</span>
                    ) : null}
                  </label>
                </li>
              ))}
            </ul>
            {shown.length === 0 ? (
              <p className="mt-3 text-sm text-muted">
                No {noun.one} matches &quot;{filter.trim()}&quot;.
              </p>
            ) : null}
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
          ) : (
            // #377: nothing to choose on the free plan.
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Sync</p>
              <p className="text-sm">Every 5 minutes</p>
            </div>
          )}
          <div className="space-y-3">
            <p
              id={countId}
              role="status"
              className={over ? "text-sm font-semibold" : "text-sm text-muted"}
            >
              {selected.size} selected.{" "}
              {room === null
                ? null
                : over
                  ? `The free plan has room for ${more(room)}: untick ${selected.size - room}. Nothing is added until the selection fits.`
                  : `The free plan has room for ${more(room)}, synced every 5 minutes.`}
            </p>
            <SubmitButton
              pending={pending}
              pendingLabel="Adding"
              disabled={selected.size === 0 || over}
              aria-describedby={countId}
            >
              {selected.size > 0 ? `Add ${libraries(selected.size)}` : "Add libraries"}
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
