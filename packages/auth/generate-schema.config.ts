/**
 * Config entry for Better Auth's CLI (`pnpm auth:schema`). It builds the real auth
 * instance with placeholder settings so the CLI sees exactly the plugins we run.
 */
import { parseConfig } from "@shoko/config";
import { createDb } from "@shoko/db";
import { createAuth } from "./src/server";

const config = parseConfig({
  DATABASE_URL: "postgres://placeholder@localhost:5432/placeholder",
  BETTER_AUTH_SECRET: "placeholder-secret-placeholder-secret-0000",
  API_KEY_PEPPER: "placeholder-pepper-placeholder-pepper-0000",
  WORKER_SHARED_SECRET: "placeholder-worker-secret",
});

export const auth = createAuth({ config, db: createDb({ url: config.database.url }) });
