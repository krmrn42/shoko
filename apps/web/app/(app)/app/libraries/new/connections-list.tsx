"use client";

import { Button, Select, buttonClass } from "@shoko/ui";
import { ActionForm } from "../../_components/action";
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

/**
 * D25, issue #30: the organization's connections with the three actions the flow needs:
 * add libraries from one, reconnect, remove. The minimal list; the full screen (typed
 * confirmation, the libraries a removal stops) is issue #29. State is words and weight.
 */
export function ConnectionsList({ connections }: { connections: ConnectionItem[] }) {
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
            <li key={connection.id} className="space-y-3 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="font-semibold">
                  {connection.providerLabel}: {connection.displayName}
                </p>
                <p className={lapsed ? "text-sm font-semibold" : "text-sm text-muted"}>
                  {STATUS[connection.status]}
                </p>
              </div>
              <p className="text-sm text-muted">
                Connected by {connection.connectedBy}. {connection.libraries}{" "}
                {connection.libraries === 1 ? "library" : "libraries"}.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                {connection.configured ? (
                  <a href={start} className={buttonClass(lapsed ? "primary" : "secondary", "sm")}>
                    {lapsed ? "Reconnect" : "Add libraries"}
                  </a>
                ) : null}
                <ActionForm
                  action={removeConnectionAction.bind(null, connection.id)}
                  className="flex flex-wrap items-center gap-2"
                  label={`Remove the connection to ${connection.displayName}`}
                >
                  {({ pending }) => (
                    <>
                      <Select
                        name="libraries"
                        defaultValue="keep"
                        aria-label={`What happens to the libraries of ${connection.displayName}`}
                      >
                        <option value="keep">
                          Keep its libraries searchable (they stop syncing)
                        </option>
                        <option value="delete">Delete its libraries too</option>
                      </Select>
                      <Button type="submit" size="sm" disabled={pending}>
                        {pending ? "Removing" : "Remove"}
                      </Button>
                    </>
                  )}
                </ActionForm>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="max-w-prose text-sm text-muted">
        Removing a connection withdraws Shoko&apos;s authorization at the provider and deletes the
        tokens Shoko holds for it.
      </p>
    </section>
  );
}
