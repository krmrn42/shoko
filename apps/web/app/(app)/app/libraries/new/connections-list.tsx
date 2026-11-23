"use client";

import { useState, useTransition } from "react";
import { Button, ConfirmDialog, buttonClass, useToast } from "@shoko/ui";
import { removeConnectionAction } from "../actions";

export interface ConnectionItem {
  id: string;
  provider: string;
  providerLabel: string;
  displayName: string;
  status: "active" | "needs_reauth" | "suspended" | "removed";
  /** "Alice as alice@acme, 3 Nov 2026" */
  connectedBy: string;
  libraries: number;
  /** This server has a client for the provider, so it can authorize again. */
  configured: boolean;
}

const STATUS: Record<ConnectionItem["status"], string> = {
  active: "Connected",
  needs_reauth: "Needs reconnecting",
  suspended: "Suspended at the provider",
  removed: "Removed",
};

const count = (n: number) => `${n} ${n === 1 ? "library" : "libraries"}`;

/**
 * D25, issue #30: the organization's connections with the actions the flow needs: add
 * libraries from one, reconnect, remove. The minimal list (the full screen is issue #29).
 * It stays usable when the plan has no room for another library: reconnecting and
 * removing are not adding. State is words and weight.
 */
export function ConnectionsList({
  connections,
  canAdd,
}: {
  connections: ConnectionItem[];
  /** The plan has room for another library, so "Add libraries" leads somewhere. */
  canAdd: boolean;
}) {
  return (
    <section aria-labelledby="connections-heading" className="space-y-3">
      <h2 id="connections-heading" className="text-lg font-semibold">
        Connections
      </h2>
      <ul className="divide-y divide-line/15 border-y border-line">
        {connections.map((connection) => {
          const start = `/api/connections/${connection.provider}/start?connection=${connection.id}`;
          const lapsed = connection.status === "needs_reauth";
          return (
            <li
              key={connection.id}
              className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4"
            >
              <div className="min-w-0 space-y-1">
                <p className="font-semibold">
                  {connection.providerLabel}: {connection.displayName}
                </p>
                <p className="text-sm">
                  <span className={lapsed ? "font-semibold" : "text-muted"}>
                    {STATUS[connection.status]}.
                  </span>{" "}
                  <span className="text-muted">
                    {count(connection.libraries)}. Connected by {connection.connectedBy}.
                  </span>
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {connection.configured && lapsed ? (
                  <a href={start} className={buttonClass("primary", "sm")}>
                    Reconnect
                  </a>
                ) : connection.configured && canAdd && connection.status === "active" ? (
                  <a href={start} className={buttonClass("secondary", "sm")}>
                    Add libraries
                  </a>
                ) : null}
                <RemoveConnection connection={connection} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Remove, after a dialog that says what it does to the libraries and at the provider, and
 * (only when the connection has libraries) asks whether to keep or delete them.
 */
function RemoveConnection({ connection }: { connection: ConnectionItem }) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [libraries, setLibraries] = useState<"keep" | "delete">("keep");
  const [pending, startTransition] = useTransition();
  const has = connection.libraries > 0;
  const name = `${connection.providerLabel}: ${connection.displayName}`;

  const remove = () =>
    startTransition(async () => {
      const result = await removeConnectionAction(connection.id, has ? libraries : "keep");
      setAsking(false);
      if (!result.ok) return toast(result.error, "error");
      const affected = result.data.libraries;
      toast(
        affected === 0
          ? `Removed ${name}. Shoko's authorization there is being withdrawn.`
          : libraries === "delete"
            ? `Removed ${name}. ${count(affected)} ${affected === 1 ? "is" : "are"} being deleted.`
            : `Removed ${name}. ${count(affected)} stopped syncing and ${affected === 1 ? "stays" : "stay"} searchable.`,
      );
    });

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => setAsking(true)}
        aria-label={`Remove the connection ${name}`}
      >
        Remove
      </Button>
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        onConfirm={remove}
        title={`Remove ${name}?`}
        description={`Shoko withdraws its authorization at ${connection.providerLabel} and deletes the tokens it holds for this connection. ${
          has
            ? `Its ${count(connection.libraries)} can no longer sync.`
            : "No library is read through it."
        } To use it again you would authorize again.`}
        confirmLabel="Remove connection"
        pending={pending}
      >
        {has ? (
          <fieldset className="space-y-2 text-sm">
            <legend className="font-semibold">Its {count(connection.libraries)}</legend>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name={`libraries-${connection.id}`}
                checked={libraries === "keep"}
                onChange={() => setLibraries("keep")}
                className="mt-1"
              />
              <span>
                Keep searchable. They stop syncing and show why; you can delete them later.
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name={`libraries-${connection.id}`}
                checked={libraries === "delete"}
                onChange={() => setLibraries("delete")}
                className="mt-1"
              />
              <span>Delete them too. Agents stop seeing them at once; this cannot be undone.</span>
            </label>
          </fieldset>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
