import { sql } from "drizzle-orm";
import type { Database } from "./client";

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
