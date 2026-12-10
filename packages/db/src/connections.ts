import { and, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "./client";
import { connections, libraries } from "./schema";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * D25, issue #30: everything that reads a connection's tokens to act on them, or replaces
 * them, takes this lock first, inside its transaction: the worker's refresh (so concurrent
 * sync slices refresh once and the rotated refresh token is never overwritten by an older
 * one), the worker's revocation, and web's callback when it stores a new authorization.
 * Held until the transaction ends; always re-read the row after taking it.
 */
export async function lockConnection(tx: Pick<Tx, "execute">, connectionId: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`connection:${connectionId}`}, 0))`,
  );
}

/**
 * D25: the connection needs reconnecting, and so does every library read through it (not
 * one being deleted), with `message` (the provider's reconnect text). Only for the
 * provider's own answer: `invalid_grant` or a refused token (the worker), or its signed
 * notice that the authorization was withdrawn (web, Linear's webhook, issue #35). Call it
 * inside a transaction holding `lockConnection`, after re-reading the row.
 */
export async function markNeedsReauth(
  tx: Pick<Tx, "update">,
  connection: { id: string; organizationId: string },
  message: string,
): Promise<void> {
  await tx
    .update(connections)
    .set({ status: "needs_reauth", lastError: message, refreshAttemptedAt: null })
    .where(
      and(
        eq(connections.id, connection.id),
        eq(connections.organizationId, connection.organizationId),
      ),
    );
  await tx
    .update(libraries)
    .set({ status: "error", lastError: message })
    .where(
      and(
        eq(libraries.connectionId, connection.id),
        eq(libraries.organizationId, connection.organizationId),
        isNull(libraries.deletionRequestedAt),
      ),
    );
}
