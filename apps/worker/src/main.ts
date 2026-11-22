import { serve } from "@hono/node-server";
import { getConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { closeDb, getDb } from "@shoko/db";
import { createWorkerApp } from "./app";
import { resolveLibraryIndex } from "./library-index";

const config = getConfig();
const logger = createLogger("worker", config.logLevel);
const db = getDb();
const app = createWorkerApp({
  config,
  db,
  logger,
  index: resolveLibraryIndex(config, db, logger),
});
const port = Number(process.env.PORT ?? 3102);

const server = serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
  logger.info("listening", { port: info.port });
});

const shutdown = (signal: string) => {
  logger.info("shutting down", { signal });
  server.close(() => void closeDb().finally(() => process.exit(0)));
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
