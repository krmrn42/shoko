import { and, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { finishOrganizationDeletion } from "@shoko/access";
import type { Logger } from "@shoko/config/logger";
import {
  ConnectorError,
  connectionRemovedMessage,
  connectionSuspendedMessage,
  SOURCES,
  OAuthFlowError,
  openToken,
  pastedKeyLibraryMessage,
  providerNotConfiguredMessage,
  reconnectMessage,
  refreshAccessToken,
  revokeToken,
  sealToken,
  type ConnectionProvider,
  type EncryptionKey,
  type HttpDeps,
  type RevokeOutcome,
} from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import { lockConnection, markNeedsReauth as stopConnection } from "@shoko/db/connections";
import type { LibraryAccessResult } from "./github-access";

/**
 * D25, issue #30: the only place a connection's tokens are decrypted and used. Web
 * encrypts them at the callback and never reads them back; this module, in the worker
 * (private ingress), hands a slice its access token, refreshes, and revokes.
 *
 * Refresh. At the start of every slice (`resolveAccess`): a token that expires within 5
 * minutes is refreshed first. Per connection that is serialised by `lockConnection` in a
 * transaction: the slice that gets the lock re-reads the row, and one that waited finds
 * the token already fresh. The new access token and the rotated refresh token are written
 * in that same transaction, before the access token is used. Losing the provider's answer
 * (crash, timeout) is the dangerous case, because the provider has already rotated:
 * `refresh_attempted_at` is committed before the request and cleared with the answer, so
 * the tick (`refreshDue`) sees an attempt without an answer and retries with the same
 * refresh token while the provider's reuse window (Atlassian 10 minutes, Linear 30) is
 * open. The tick also refreshes a connection whose refresh token would expire unused.
 *
 * Needs reconnecting. Only the provider's own answer moves a connection there: the token
 * endpoint's `invalid_grant`, or a 401 to a token Shoko just renewed or checked
 * (`accessRefused`). Then the connection becomes `needs_reauth` and every library of it
 * fails with one message that names the Reconnect button. Nothing falls back to any other
 * credential; what was indexed stays searchable.
 *
 * Everything else says nothing about the grant and changes no state (reviewer L1, PR #45):
 * a ciphertext that does not open (a wrong or rotated `TOKEN_ENCRYPTION_KEY` on this
 * worker), a missing key, a database or network failure, a provider that is down, limits
 * (429) or forbids (403), or that refuses Shoko's own client. The slice fails as "try again
 * later", loudly in the log, and the stored tokens are used again next time. A token past
 * its expiry that cannot be refreshed is still offered to the provider, whose answer
 * decides.
 *
 * The class behind that rule: no configuration mistake on Shoko's side may be read as a
 * withdrawn grant. So the provider's answer counts only when Shoko asked as the client the
 * grant was issued to (`connections.client_id`, issue #52, reviewer L4): a provider
 * answers `invalid_grant` to a refresh token of another client, however valid that client
 * is. A worker configured with another client presents nothing (no refresh, no token
 * handed to a connector, no revocation), fails as "try again later" and logs
 * `connection-client-mismatch`. Every row has a client (migration 0017): one from before
 * the column holds `UNRECORDED_CLIENT`, was moved to `needs_reauth`, and gets its client
 * with the next authorization.
 *
 * An access token the provider ended early (a 401 although Shoko's clock says it is
 * valid) is renewed and checked in `accessRefused`, which answers `"renewed"`: the engine
 * carries on with the same run, and the library shows no error (issue #52).
 *
 * Revocation (`revoke`). Only for a connection an owner or admin removed (`removed`): the
 * tokens are revoked at the provider and the ciphertexts deleted. A provider that cannot
 * be reached is retried by the job and the tick, at most `REVOKE_ATTEMPTS` times within
 * `REVOKE_WINDOW_MS` of the removal; after that, or at once when retrying cannot help, the
 * ciphertexts are deleted anyway and a warning is logged. A worker with another client
 * than the grant's asks the provider nothing and uses up no attempt: the tokens wait for
 * the right client, for `REVOKE_FOREIGN_CLIENT_WINDOW_MS` at most.
 */

/** Refresh when the access token has less than this left (issue #30). */
export const REFRESH_MARGIN_MS = 5 * 60_000;
/** The tick refreshes a connection whose refresh token expires within this. */
export const KEEP_ALIVE_MARGIN_MS = 7 * 24 * 60 * 60_000;
/** A refresh attempt without an answer for this long was interrupted. */
const INTERRUPTED_AFTER_MS = 60_000;
export const REVOKE_ATTEMPTS = 3;
export const REVOKE_WINDOW_MS = 60 * 60_000;
/**
 * While this worker is known to hold another client than the grant's, a removed
 * connection's tokens are kept this long for the right client to revoke them: an attempt
 * with the wrong client is not an attempt. After it they are deleted unrevoked, like any
 * revocation that cannot be confirmed (a client changed for good must not keep tokens, and
 * an organization's deletion, waiting for ever).
 */
export const REVOKE_FOREIGN_CLIENT_WINDOW_MS = 7 * 24 * 60 * 60_000;

const C = schema.connections;
const L = schema.libraries;

type Library = typeof schema.libraries.$inferSelect;
type Connection = typeof schema.connections.$inferSelect;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type ConnectionRevocation =
  /** The provider confirmed; the ciphertexts are deleted. */
  | "revoked"
  /** The provider has no revoke endpoint; the ciphertexts are deleted. */
  | "not_supported"
  /** The provider did not confirm; the ciphertexts are deleted all the same. */
  | "deleted_unrevoked"
  /** The provider could not be reached; the tokens are kept for another attempt. */
  | "retry"
  /** The connection holds no tokens any more. */
  | "nothing_to_do"
  /** Not a removed connection of that organization: nothing is touched. */
  | "not_marked"
  | "gone";

export interface ConnectionsDeps {
  db: Database;
  logger: Logger;
  providers: ReadonlyMap<string, ConnectionProvider>;
  /** Keys that may have sealed a stored token (rotation). */
  encryptionKeys: EncryptionKey[];
  /** The key new tokens are sealed with; null: this worker cannot refresh. */
  encryptionKey: EncryptionKey | null;
  http?: HttpDeps;
  now?: () => number;
}

export type Connections = ReturnType<typeof createConnections>;

export function createConnections(deps: ConnectionsDeps) {
  const { db, logger } = deps;
  const now = deps.now ?? Date.now;
  const http = deps.http ?? {};

  const labelOf = (connection: Pick<Connection, "provider">) =>
    deps.providers.get(connection.provider)?.label ?? connection.provider;

  /** What a library of a connection in this state fails with; null while it is usable. */
  function refusal(connection: Connection): ConnectorError | null {
    const label = labelOf(connection);
    switch (connection.status) {
      case "active":
        return null;
      case "needs_reauth":
        return new ConnectorError("auth", reconnectMessage(label), { detail: "needs_reauth" });
      case "removed":
        return new ConnectorError("config", connectionRemovedMessage(label), {
          detail: "connection removed",
        });
      case "suspended":
        return new ConnectorError("forbidden", connectionSuspendedMessage(label), {
          detail: "connection suspended",
        });
    }
  }

  /**
   * A stored token does not decrypt on this worker: a wrong or rotated key here, never a
   * withdrawn grant. Nothing changes; the next slice with the right key reads on.
   */
  const unreadable = (connection: Connection) => {
    logger.error("connection token does not decrypt with this worker's key", {
      alert: "connection-token-unreadable",
      connectionId: connection.id,
      organizationId: connection.organizationId,
      provider: connection.provider,
      keyId: connection.tokenKeyId,
    });
    return new ConnectorError(
      "unavailable",
      "Shoko could not read this connection's stored authorization right now, so the library was not synced. Nothing was changed; Shoko will try again on the next sync.",
      { detail: "token ciphertext does not open" },
    );
  };

  /**
   * This worker is configured with another client than the one the grant was issued to:
   * nothing of the grant is presented (the provider would refuse it, and that refusal
   * would say nothing about the grant). Null when the worker may present it.
   */
  const foreignClient = (
    connection: Connection,
    provider: ConnectionProvider,
  ): ConnectorError | null => {
    if (connection.clientId === provider.client.id) return null;
    logger.error("connection was authorized with another OAuth client than this worker's", {
      alert: "connection-client-mismatch",
      connectionId: connection.id,
      organizationId: connection.organizationId,
      provider: connection.provider,
      issuedTo: connection.clientId,
      configured: provider.client.id,
    });
    return new ConnectorError(
      "unavailable",
      "Shoko could not use this connection's stored authorization right now, so the library was not synced. Nothing was changed; Shoko will try again on the next sync.",
      { detail: "connection issued to another OAuth client" },
    );
  };

  const unavailable = (label: string, detail: string) =>
    new ConnectorError(
      "unavailable",
      `${label} could not renew Shoko's access right now, so the library was not synced. Shoko will try again on the next sync.`,
      { detail },
    );

  async function load(library: Pick<Library, "connectionId" | "organizationId">) {
    const [connection] = await db
      .select()
      .from(C)
      .where(and(eq(C.id, library.connectionId!), eq(C.organizationId, library.organizationId)))
      .limit(1);
    if (!connection) {
      // The composite foreign key makes this unreachable; refuse rather than guess.
      throw new ConnectorError(
        "config",
        "This library's connection does not belong to this organization. Add it again from Add library.",
        { detail: "no connections row" },
      );
    }
    return connection;
  }

  const open = (connection: Connection, kind: "access" | "refresh"): string | null => {
    const ciphertext =
      kind === "access" ? connection.accessTokenCiphertext : connection.refreshTokenCiphertext;
    if (!ciphertext || !connection.tokenKeyId) return null;
    return openToken(ciphertext, connection.id, kind, connection.tokenKeyId, deps.encryptionKeys);
  };

  /** The connection and all its libraries stop, with the reconnect message. */
  async function markNeedsReauth(tx: Tx, connection: Connection, reason: string) {
    const message = reconnectMessage(labelOf(connection));
    await stopConnection(tx, connection, message);
    logger.warn("connection needs reconnecting", {
      connectionId: connection.id,
      organizationId: connection.organizationId,
      provider: connection.provider,
      reason,
    });
    return new ConnectorError("auth", message, { detail: reason });
  }

  const expiring = (connection: Connection) =>
    connection.accessExpiresAt !== null &&
    connection.accessExpiresAt.getTime() <= now() + REFRESH_MARGIN_MS;

  /**
   * The access token to read with, refreshed first when it is about to expire (or when
   * `force`). Throws the `ConnectorError` the library fails with.
   */
  async function accessToken(connectionId: string, force = false): Promise<string> {
    // Without the lock first: the common case is a token with time left.
    const [seen] = await db.select().from(C).where(eq(C.id, connectionId)).limit(1);
    if (!seen) throw new ConnectorError("config", "This library's connection no longer exists.");
    const refused = refusal(seen);
    if (refused) throw refused;
    const provider = deps.providers.get(seen.provider);
    if (!provider) {
      throw new ConnectorError("unavailable", providerNotConfiguredMessage(seen.provider), {
        detail: `no client configured for provider ${seen.provider}`,
      });
    }
    const foreign = foreignClient(seen, provider);
    if (foreign) throw foreign;
    if (!force && !expiring(seen)) {
      try {
        const token = open(seen, "access");
        if (token) return token;
      } catch {
        throw unreadable(seen);
      }
    }
    if (seen.refreshTokenCiphertext) {
      // Committed before the provider is asked: an attempt without an answer is visible.
      await db
        .update(C)
        .set({ refreshAttemptedAt: new Date(now()) })
        .where(and(eq(C.id, connectionId), eq(C.status, "active")));
    }

    const outcome = await db.transaction(async (tx): Promise<string | ConnectorError> => {
      await lockConnection(tx, connectionId);
      const [connection] = await tx.select().from(C).where(eq(C.id, connectionId)).limit(1);
      if (!connection) return new ConnectorError("config", "This connection no longer exists.");
      const stopped = refusal(connection);
      if (stopped) return stopped;
      // Reconnected through another client while this waited for the lock.
      const foreign = foreignClient(connection, provider);
      if (foreign) return foreign;

      let current: string | null;
      let refreshToken: string | null;
      try {
        current = open(connection, "access");
        refreshToken = open(connection, "refresh");
      } catch {
        return unreadable(connection);
      }
      // Another slice refreshed while this one waited for the lock.
      if (!force && current && !expiring(connection)) {
        await tx.update(C).set({ refreshAttemptedAt: null }).where(eq(C.id, connectionId));
        return current;
      }
      if (!refreshToken) {
        // Nothing to renew with. Shoko's clock is not the provider's answer: the token is
        // offered as it is, and a 401 comes back through `accessRefused`.
        if (current) return current;
        return unavailable(provider.label, "connection holds no token");
      }
      if (!deps.encryptionKey) return unavailable(provider.label, "no TOKEN_ENCRYPTION_KEY");

      let tokens;
      try {
        tokens = await refreshAccessToken(provider, refreshToken, http);
      } catch (error) {
        if (!(error instanceof OAuthFlowError)) throw error;
        if (error.reason === "invalid_grant") {
          return markNeedsReauth(tx, connection, `refresh ${error.detail ?? "invalid_grant"}`);
        }
        // The provider is down, or refuses Shoko's client: the grant may be fine. The
        // attempt stays on record, so the tick retries with the same refresh token.
        logger.warn("connection refresh failed", {
          connectionId,
          provider: provider.id,
          reason: error.reason,
          detail: error.detail,
        });
        return unavailable(provider.label, `refresh ${error.reason}`);
      }
      const at = new Date(now());
      const rotated = tokens.refreshToken ?? refreshToken;
      const ttl = tokens.refreshExpiresInMs ?? provider.refreshTokenTtlMs;
      await tx
        .update(C)
        .set({
          accessTokenCiphertext: sealToken(
            tokens.accessToken,
            connectionId,
            "access",
            deps.encryptionKey,
          ),
          refreshTokenCiphertext: sealToken(rotated, connectionId, "refresh", deps.encryptionKey),
          tokenKeyId: deps.encryptionKey.keyId,
          // The provider accepted this client for the grant: it is the grant's client.
          clientId: provider.client.id,
          accessExpiresAt:
            tokens.expiresInMs === null ? null : new Date(at.getTime() + tokens.expiresInMs),
          // A provider that did not rotate keeps the old token's deadline.
          ...(tokens.refreshToken
            ? { refreshExpiresAt: ttl === null ? null : new Date(at.getTime() + ttl) }
            : {}),
          lastRefreshedAt: at,
          refreshAttemptedAt: null,
          lastError: null,
        })
        .where(eq(C.id, connectionId));
      return tokens.accessToken;
    });
    if (outcome instanceof ConnectorError) throw outcome;
    return outcome;
  }

  /**
   * `SyncDeps.resolveAccess` for libraries read through a connection; null for every
   * other library. The provider's own settings (its base URL) override the library's.
   */
  async function resolveAccess(library: Library): Promise<LibraryAccessResult | null> {
    if (!library.connectionId) {
      // A source that is read only through a connection, without one: added with a
      // pasted key before its connector moved to authorization (Linear, migration 0026).
      // Nothing is asked of the source, and no other credential is tried.
      const source = SOURCES.find((s) => s.type === library.sourceType);
      if (source?.connect === "authorization") {
        throw new ConnectorError("config", pastedKeyLibraryMessage(source.label), {
          detail: "library without its connection",
        });
      }
      return null;
    }
    const connection = await load(library);
    const credential = await accessToken(connection.id);
    return {
      credential,
      config: {
        ...library.sourceConfig,
        ...deps.providers.get(connection.provider)?.connectorConfig,
      },
    };
  }

  /**
   * `SyncDeps.accessRefused`: the source answered 401 to a token Shoko believed valid.
   * Renew it once (when there is a refresh token) and ask the provider who the token
   * belongs to. Refused again: the connection needs reconnecting. Accepted: the token was
   * merely ended early, and the answer is `"renewed"`: the same sync carries on with the
   * token `resolveAccess` now returns. Otherwise the error the slice fails with; null for
   * a library that is not read through a connection.
   */
  async function accessRefused(library: Library): Promise<ConnectorError | "renewed" | null> {
    if (!library.connectionId) return null;
    try {
      const connection = await load(library);
      const token = await accessToken(connection.id, true);
      // `accessToken` throws for a provider without a client, so there is one here.
      const provider = deps.providers.get(connection.provider);
      if (!provider) return unavailable(connection.provider, "no client configured");
      try {
        await provider.identity(token, http);
      } catch (error) {
        if (!(error instanceof OAuthFlowError)) throw error;
        if (error.reason !== "token_refused") {
          return unavailable(provider.label, `identity ${error.reason}`);
        }
        return await db.transaction(async (tx) => {
          await lockConnection(tx, connection.id);
          const [current] = await tx.select().from(C).where(eq(C.id, connection.id)).limit(1);
          // Reconnected or removed meanwhile: that state decides, not this stale answer.
          if (!current || current.status !== "active" || !holds(current, token)) {
            return (
              (current && refusal(current)) ??
              unavailable(provider.label, "connection changed during the check")
            );
          }
          return markNeedsReauth(tx, current, `identity ${error.detail ?? "refused"}`);
        });
      }
      return "renewed";
    } catch (error) {
      if (error instanceof ConnectorError) return error;
      throw error;
    }
  }

  /** Whether the row still holds the access token that was just refused. */
  function holds(current: Connection, token: string): boolean {
    try {
      return open(current, "access") === token;
    } catch {
      return false;
    }
  }

  /**
   * The tick's part: retry refreshes whose answer was lost, and refresh connections whose
   * refresh token would expire unused within `KEEP_ALIVE_MARGIN_MS`.
   */
  async function refreshDue(
    limit = 20,
  ): Promise<{ refreshed: number; failed: number; needsReauth: number }> {
    const at = now();
    const due = await db
      .select({ id: C.id })
      .from(C)
      .where(
        and(
          eq(C.status, "active"),
          isNotNull(C.refreshTokenCiphertext),
          or(
            lt(C.refreshAttemptedAt, new Date(at - INTERRUPTED_AFTER_MS)),
            and(
              isNull(C.refreshAttemptedAt),
              lt(C.refreshExpiresAt, new Date(at + KEEP_ALIVE_MARGIN_MS)),
            ),
          ),
        ),
      )
      .orderBy(sql`${C.refreshAttemptedAt} ASC NULLS LAST`, C.refreshExpiresAt)
      .limit(limit);
    const result = { refreshed: 0, failed: 0, needsReauth: 0 };
    for (const { id } of due) {
      try {
        await accessToken(id, true);
        result.refreshed++;
      } catch (error) {
        if (!(error instanceof ConnectorError)) {
          logger.error("connection keep-alive failed", { connectionId: id, error });
          result.failed++;
        } else if (error.kind === "auth") result.needsReauth++;
        else result.failed++;
      }
    }
    return result;
  }

  /** Revoke a removed connection's tokens at the provider and delete them. */
  async function revoke(req: {
    organizationId: string;
    connectionId: string;
  }): Promise<ConnectionRevocation> {
    const outcome = await db.transaction(async (tx): Promise<ConnectionRevocation> => {
      await lockConnection(tx, req.connectionId);
      const [connection] = await tx.select().from(C).where(eq(C.id, req.connectionId)).limit(1);
      if (!connection) return "gone";
      if (connection.organizationId !== req.organizationId || connection.status !== "removed") {
        return "not_marked";
      }
      let result: ConnectionRevocation = "nothing_to_do";
      if (connection.accessTokenCiphertext || connection.refreshTokenCiphertext) {
        const answer = await revokeAtProvider(connection);
        const removedAt = connection.removedAt?.getTime() ?? 0;
        // A wrong client on this worker: nothing was asked of the provider, so nothing is
        // counted. The tick asks again until the right client is back, within the window.
        if (answer === "foreign_client" && removedAt > now() - REVOKE_FOREIGN_CLIENT_WINDOW_MS) {
          return "retry";
        }
        const attempts = connection.revokeAttempts + 1;
        if (
          answer === "retry" &&
          attempts < REVOKE_ATTEMPTS &&
          removedAt > now() - REVOKE_WINDOW_MS
        ) {
          await tx.update(C).set({ revokeAttempts: attempts }).where(eq(C.id, connection.id));
          return "retry";
        }
        await tx
          .update(C)
          .set({
            accessTokenCiphertext: null,
            refreshTokenCiphertext: null,
            tokenKeyId: null,
            accessExpiresAt: null,
            refreshExpiresAt: null,
            refreshAttemptedAt: null,
            revokeAttempts: attempts,
          })
          .where(eq(C.id, connection.id));
        result = answer === "revoked" || answer === "not_supported" ? answer : "deleted_unrevoked";
        if (result === "deleted_unrevoked") {
          logger.warn("connection tokens deleted without the provider confirming the revocation", {
            alert: "connection-revoke-unconfirmed",
            connectionId: connection.id,
            organizationId: connection.organizationId,
            provider: connection.provider,
            attempts,
          });
        }
      }
      // The row goes once nothing reads through it; kept libraries keep it (as `removed`).
      await tx.execute(sql`
        DELETE FROM ${C} c
         WHERE c.id = ${connection.id} AND c.status = 'removed'
           AND NOT EXISTS (SELECT 1 FROM ${L} l WHERE l.connection_id = c.id)`);
      return result;
    });
    if (outcome !== "retry" && outcome !== "not_marked") {
      await finishOrganizationDeletion(db, req.organizationId);
    }
    return outcome;
  }

  /** Both tokens, the refresh token first; the worst answer counts. */
  async function revokeAtProvider(
    connection: Connection,
  ): Promise<RevokeOutcome | "foreign_client"> {
    const provider = deps.providers.get(connection.provider);
    // No client on this worker, or (below) a token its key does not open: a failure on
    // Shoko's side, so worth another attempt within the bounds, like an unreachable provider.
    if (!provider) return "retry";
    // Another client's revocation is answered 200 and revokes nothing (RFC 7009).
    if (foreignClient(connection, provider)) return "foreign_client";
    if (!provider.revokeUrl) return "not_supported";
    const answers: RevokeOutcome[] = [];
    for (const kind of ["refresh", "access"] as const) {
      let token: string | null;
      try {
        token = open(connection, kind);
      } catch {
        answers.push("retry");
        continue;
      }
      if (token) answers.push(await revokeToken(provider, token, `${kind}_token`, http));
    }
    if (answers.includes("retry")) return "retry";
    return answers.includes("failed") ? "failed" : "revoked";
  }

  return { resolveAccess, accessRefused, refreshDue, revoke };
}

/**
 * The tick's housekeeping for connections (no provider is called here): mark the
 * connections of organizations being deleted as removed, find removed connections that
 * still hold tokens (their revocation is sent, or sent again), delete flows whose state or
 * result expired, and delete removed connections nothing references any more.
 */
export async function connectionHousekeeping(
  db: Database,
  at: Date,
  options: { organizationsBeingDeleted: string[]; resendAfterMs: number; limit: number },
): Promise<{
  revocations: Array<{ organizationId: string; connectionId: string }>;
  flowsDeleted: number;
  connectionsDeleted: number;
}> {
  const revocations: Array<{ organizationId: string; connectionId: string }> = [];
  for (const organizationId of options.organizationsBeingDeleted) {
    const marked = await db
      .update(C)
      .set({ status: "removed", removedAt: at, revokeAttempts: 0 })
      .where(and(eq(C.organizationId, organizationId), sql`${C.status} <> 'removed'`))
      .returning({ id: C.id });
    for (const row of marked) revocations.push({ organizationId, connectionId: row.id });
  }
  const sent = new Set(revocations.map((r) => r.connectionId));
  const stuck = await db
    .select({ id: C.id, organizationId: C.organizationId })
    .from(C)
    .where(
      and(
        eq(C.status, "removed"),
        or(isNotNull(C.accessTokenCiphertext), isNotNull(C.refreshTokenCiphertext)),
        lt(C.removedAt, new Date(at.getTime() - options.resendAfterMs)),
      ),
    )
    .limit(options.limit);
  for (const row of stuck) {
    if (!sent.has(row.id)) {
      revocations.push({ organizationId: row.organizationId, connectionId: row.id });
    }
  }
  const flows = await db
    .delete(schema.connectionFlows)
    .where(lt(schema.connectionFlows.expiresAt, at))
    .returning({ id: schema.connectionFlows.id });
  const { rows } = await db.execute<{ id: string }>(sql`
    DELETE FROM ${C} c
     WHERE c.status = 'removed'
       AND c.access_token_ciphertext IS NULL AND c.refresh_token_ciphertext IS NULL
       AND NOT EXISTS (SELECT 1 FROM ${L} l WHERE l.connection_id = c.id)
    RETURNING c.id`);
  return { revocations, flowsDeleted: flows.length, connectionsDeleted: rows.length };
}
