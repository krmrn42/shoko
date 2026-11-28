import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { getConfig } from "@shoko/config";
import { createLogger, type Logger } from "@shoko/config/logger";
import * as schema from "./schema/index";

export type Schema = typeof schema;
export type Database = NodePgDatabase<Schema> & { $client: pg.Pool };

export interface CreateDbOptions {
  url: string;
  /** Pool size per process. Neon pooled endpoint + Cloud Run: keep it small (hosting doc 2). */
  max?: number;
  /** Where a lost idle connection is reported. Default: a `db` logger at `info`. */
  logger?: Logger;
}

export function createDb({ url, max = 5, logger }: CreateDbOptions): Database {
  const pool = new pg.Pool({ connectionString: url, max, idleTimeoutMillis: 30_000 });
  guardConnectionErrors(pool, logger ?? createLogger("db"));
  return drizzle({ client: pool, schema }) as Database;
}

/**
 * Issue #109: `pg` reports a connection the server ended (Neon suspending, a pooler's idle
 * timeout, the network) as an `error` event, and an `error` event nobody listens to ends the
 * Node process: Cloud Run then answers 503 for every request in flight on that instance.
 *
 * - An idle client: the pool has already dropped it and opens a new one for the next query;
 *   it emits `error` on itself, logged here once, with the message only (pg attaches the
 *   client, and with it the connection parameters, to the error).
 * - A checked-out client (a transaction between two statements): the error also reaches the
 *   query that is running, or the next one fails with "not queryable", and the pool drops
 *   the client on release. The request that held it fails and is logged where it is
 *   handled, so the client's own event needs only a listener, not a second log line.
 */
function guardConnectionErrors(pool: pg.Pool, logger: Logger): void {
  pool.on("error", (error) => {
    logger.warn("idle database connection lost; the pool opens a new one", {
      error: error.message,
    });
  });
  pool.on("connect", (client) => {
    client.on("error", () => {});
  });
}

let shared: Database | undefined;

/** Process-wide database handle, created lazily from `@shoko/config`. */
export function getDb(): Database {
  if (!shared) {
    const { database, logLevel } = getConfig();
    shared = createDb({
      url: database.url,
      max: database.poolMax,
      logger: createLogger("db", logLevel),
    });
  }
  return shared;
}

export async function closeDb(): Promise<void> {
  if (shared) {
    const pool = shared.$client;
    shared = undefined;
    await pool.end();
  }
}
