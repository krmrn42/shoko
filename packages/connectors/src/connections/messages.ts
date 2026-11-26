/**
 * What a library says when its connection stopped working (D25, issue #30). One text per
 * cause, written by the worker on every library of the connection and recognised again by
 * the reconnect, which clears exactly these and nothing a sync wrote for another reason.
 */

/** The provider refused the grant: revoked there, expired, or never refreshed in time. */
export function reconnectMessage(providerLabel: string): string {
  return `${providerLabel} no longer accepts Shoko's authorization for this connection (it was withdrawn there or it expired), so Shoko stopped syncing this library and reads nothing from it. What was indexed stays searchable. To sync it again, press Reconnect and authorize the same ${providerLabel} account.`;
}

/** An owner or admin removed the connection in Shoko and kept its libraries. */
export function connectionRemovedMessage(providerLabel: string): string {
  return `The ${providerLabel} connection this library was read through was removed from Shoko, so Shoko stopped syncing it and holds no authorization for it any more. What was indexed stays searchable until you delete the library. To sync it again, connect the same ${providerLabel} account from Add library.`;
}

/** The provider suspended the connection (GitHub does this to an installation). */
export function connectionSuspendedMessage(providerLabel: string): string {
  return `The ${providerLabel} connection this library is read through is suspended at ${providerLabel}, so Shoko stopped syncing it. What was indexed stays searchable. Once it is unsuspended, the next sync continues.`;
}

/** Why a library of a connection in this state cannot sync; null while the connection works. */
export function connectionStoppedMessage(
  status: "active" | "needs_reauth" | "suspended" | "removed",
  providerLabel: string,
): string | null {
  switch (status) {
    case "active":
      return null;
    case "needs_reauth":
      return reconnectMessage(providerLabel);
    case "removed":
      return connectionRemovedMessage(providerLabel);
    case "suspended":
      return connectionSuspendedMessage(providerLabel);
  }
}

/** The server has no client for this provider (configuration), so nothing can be read. */
export function providerNotConfiguredMessage(providerLabel: string): string {
  return `This Shoko server is not set up for ${providerLabel} right now, so the library was not synced. Shoko will try again on the next sync.`;
}

/** Every text above for one provider, to tell a connection failure from any other error. */
export function connectionFailureMessages(providerLabel: string): string[] {
  return [reconnectMessage(providerLabel), connectionRemovedMessage(providerLabel)];
}
