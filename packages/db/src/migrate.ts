import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { loadLocalEnvFiles } from "@shoko/config";
import { createDb } from "./client";

/** packages/db/migrations; override with MIGRATIONS_DIR (the worker image sets its own). */
export const migrationsFolder =
  process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL("../migrations", import.meta.url));

/** Apply every pending migration in packages/db/migrations. Idempotent. */
export async function runMigrations(url: string): Promise<void> {
  const db = createDb({ url, max: 1 });
  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await db.$client.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  loadLocalEnvFiles();
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set");
    process.exit(1);
  }
  await runMigrations(url);
  console.info(JSON.stringify({ level: "info", msg: "migrations applied" }));
}
