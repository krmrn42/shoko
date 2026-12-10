"use client";

import { useId, useState, useTransition } from "react";
import { Button, Checkbox, ConfirmDialog, Input, Label, buttonClass } from "@shoko/ui";
import { removeConnectionAction } from "../actions";

export interface ConnectionItem {
  id: string;
  provider: string;
  providerLabel: string;
  displayName: string;
  /** "Linear: Acme", with the person at the provider when two connections share it. */
  title: string;
  status: "active" | "needs_reauth" | "suspended" | "removed";
  /** "Alice as alice@acme, 3 Nov 2026" */
  connectedBy: string;
  /** The libraries read through it, by name. */
  libraries: string[];
  /** This server has a client for the provider, so it can authorize again. */
  configured: boolean;
  /** Its grant belongs to another of Shoko's clients than this server's. */
  otherClient: boolean;
  /** Shoko can ask the provider to withdraw the authorization (it has a way to). */
  revocable: boolean;
}

/** State is words and weight, never colour. */
const STATUS: Record<ConnectionItem["status"], (label: string) => string> = {
  active: () => "Connected",
  needs_reauth: () => "Needs reconnecting",
  suspended: (label) => `Suspended at ${label}`,
  removed: () => "Removed from Shoko",
};

const count = (n: number) => `${n} ${n === 1 ? "library" : "libraries"}`;

/**
 * What removing does at the provider, said so it is true for every provider (review of PR
 * #58): Shoko always deletes its tokens; it can only ask the provider to withdraw the
 * authorization, where the provider has a way to be asked, and the provider may not
 * confirm. `after` is shown when the removal is recorded: reading has stopped by then, the
 * deleting and asking are a queued job of the worker, so they are said as under way.
 */
function atProvider(connection: Pick<ConnectionItem, "providerLabel" | "revocable">) {
  const where = `your ${connection.providerLabel} account's settings for connected apps`;
  return connection.revocable
    ? {
        before: `Shoko deletes the tokens it holds for this connection and asks ${connection.providerLabel} to withdraw its authorization.`,
        after: `Shoko no longer reads through it. It is now deleting the tokens it holds and asking ${connection.providerLabel} to withdraw the authorization, which can take a while. To be sure it is gone, check ${where}.`,
      }
    : {
        before: `Shoko deletes the tokens it holds for this connection. ${connection.providerLabel} gives Shoko no way to withdraw the authorization there: remove Shoko in ${where}.`,
        after: `Shoko no longer reads through it and is now deleting the tokens it holds. To withdraw the authorization at ${connection.providerLabel}, remove Shoko in ${where}.`,
      };
}

/**
 * D25, issue #29: the organization's connections: which account, who connected it and
 * when, its state, how many libraries read through it, and what can be done with it: add
 * libraries from it, reconnect it, connect a removed one again, remove it. It stays usable
 * when the plan has no room for another library: repairing and removing are not adding.
 */
export function ConnectionsList({
  connections,
  canAdd,
}: {
  connections: ConnectionItem[];
  /** The plan has room for another library, so "Add libraries" leads somewhere. */
  canAdd: boolean;
}) {
  // What a removal did stays on the page until the next visit: the row it was about is
  // gone, and a message that fades would leave nothing to read (issue #29).
  const [removed, setRemoved] = useState<string[]>([]);
  if (connections.length === 0 && removed.length === 0) return null;
  return (
    <section aria-labelledby="connections-heading" className="space-y-3">
      <h2 id="connections-heading" className="text-lg font-semibold">
        Connections
      </h2>
      <div role="status" className="space-y-2">
        {removed.map((line) => (
          <p key={line} className="bg-wash px-4 py-3 text-sm">
            <span className="font-semibold">Done.</span> {line}
          </p>
        ))}
      </div>
      {connections.length > 0 ? (
        <ul className="divide-y divide-rule border-y border-rule">
          {connections.map((connection) => (
            <ConnectionRow
              key={connection.id}
              connection={connection}
              canAdd={canAdd}
              onRemoved={(line) => setRemoved((lines) => [...lines, line])}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function ConnectionRow({
  connection,
  canAdd,
  onRemoved,
}: {
  connection: ConnectionItem;
  canAdd: boolean;
  onRemoved: (line: string) => void;
}) {
  const start = `/api/connections/${connection.provider}/start?connection=${connection.id}`;
  const name = connection.title;
  const stopped = connection.status !== "active";
  // One primary action per row: the one that makes the connection work again.
  const action = !connection.configured
    ? null
    : connection.status === "needs_reauth"
      ? { label: "Reconnect", primary: true }
      : connection.status === "removed"
        ? { label: "Connect again", primary: true }
        : connection.status === "active" && connection.otherClient
          ? { label: "Authorize again", primary: false }
          : connection.status === "active" && canAdd
            ? { label: "Add libraries", primary: false }
            : null;
  return (
    <li
      id={`connection-${connection.id}`}
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4"
    >
      <div className="min-w-0 space-y-1">
        <p className="font-semibold break-words">{name}</p>
        <p className="text-sm">
          <span className={stopped ? "font-semibold" : "text-muted"}>
            {STATUS[connection.status](connection.providerLabel)}.
          </span>{" "}
          <span className="text-muted">
            {connection.status === "removed"
              ? `${count(connection.libraries.length)} kept, not syncing. Connect the same account again to sync ${connection.libraries.length === 1 ? "it" : "them"}.`
              : `${count(connection.libraries.length)}. Connected by ${connection.connectedBy}.`}
          </span>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {action ? (
          <a
            href={start}
            className={buttonClass(action.primary ? "primary" : "secondary", "sm")}
            aria-label={`${action.label}: ${name}`}
          >
            {action.label}
          </a>
        ) : null}
        {connection.status === "removed" ? null : (
          <RemoveConnection connection={connection} name={name} onRemoved={onRemoved} />
        )}
      </div>
    </li>
  );
}

/**
 * Remove, after a dialog that says what it does at the provider and to the libraries,
 * names those libraries, offers to delete them as well, and (when there are any) asks for
 * the account's name, as deleting a library asks for the library's.
 */
function RemoveConnection({
  connection,
  name,
  onRemoved,
}: {
  connection: ConnectionItem;
  name: string;
  onRemoved: (line: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [libraries, setLibraries] = useState<"keep" | "delete">("keep");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const inputId = useId();
  const listId = useId();
  const n = connection.libraries.length;
  const has = n > 0;

  const close = () => {
    setAsking(false);
    setTyped("");
    setError(null);
    setLibraries("keep");
  };
  const remove = () =>
    startTransition(async () => {
      const choice = has ? libraries : "keep";
      const result = await removeConnectionAction(connection.id, choice, typed);
      if (!result.ok) return setError(result.fieldErrors?.confirmation ?? result.error);
      const affected = result.data.libraries;
      close();
      onRemoved(
        `Removed ${name}. ${
          affected === 0
            ? ""
            : choice === "delete"
              ? `${count(affected)} ${affected === 1 ? "is" : "are"} being deleted. `
              : `${count(affected)} stopped syncing and ${affected === 1 ? "stays" : "stay"} searchable. `
        }${atProvider(connection).after}`,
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
        onClose={close}
        onConfirm={remove}
        title={`Remove ${name}?`}
        description={`${atProvider(connection).before} ${
          has
            ? n === 1
              ? "Its library stops syncing, shows why, and stays searchable until you delete it."
              : `Its ${n} libraries stop syncing, show why, and stay searchable until you delete them.`
            : "No library is read through it."
        } To use it again you would authorize again.`}
        confirmLabel="Remove connection"
        pending={pending}
        confirmDisabled={has && typed.trim() !== connection.displayName}
      >
        {has ? (
          <div className="space-y-4">
            <div>
              <p id={listId} className="text-sm font-semibold">
                {n === 1
                  ? "The library that stops syncing"
                  : `The ${n} libraries that stop syncing`}
              </p>
              <ul
                aria-labelledby={listId}
                className="mt-1 max-h-24 overflow-y-auto border-y border-rule py-1 font-mono text-sm"
              >
                {connection.libraries.map((library) => (
                  <li key={library} className="py-0.5 break-words">
                    {library}
                  </li>
                ))}
              </ul>
            </div>
            <label className="flex items-start gap-3 text-sm">
              <Checkbox
                className="mt-0.5"
                checked={libraries === "delete"}
                onChange={(event) => setLibraries(event.target.checked ? "delete" : "keep")}
              />
              <span>
                {n === 1
                  ? "Also delete its library. Agents stop seeing it at once; this cannot be undone."
                  : `Also delete its ${n} libraries. Agents stop seeing them at once; this cannot be undone.`}
              </span>
            </label>
            <div className="space-y-1.5">
              <Label htmlFor={inputId}>
                Type <span className="font-mono break-words">{connection.displayName}</span> to
                confirm
              </Label>
              <Input
                id={inputId}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={error ? true : undefined}
              />
            </div>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm font-semibold">
            Error. {error}
          </p>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
