import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { getConfig } from "@shoko/config";
import * as schema from "./schema/index";

export type Schema = typeof schema;
export type Database = NodePgDatabase<Schema> & { $client: pg.Pool };

export interface CreateDbOptions {
  url: string;
  /** Pool size per process. Neon pooled endpoint + Cloud Run: keep it small (hosting doc 2). */
  max?: number;
}

export function createDb({ url, max = 5 }: CreateDbOptions): Database {
  const pool = new pg.Pool({ connectionString: url, max, idleTimeoutMillis: 30_000 });
  return drizzle({ client: pool, schema }) as Database;
}

let shared: Database | undefined;

/** Process-wide database handle, created lazily from `@shoko/config`. */
export function getDb(): Database {
  if (!shared) {
    const { database } = getConfig();
    shared = createDb({ url: database.url, max: database.poolMax });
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
