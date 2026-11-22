import { serve } from "@hono/node-server";
import { getConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { closeDb, getDb } from "@shoko/db";
import { createMcpApp } from "./app";

const config = getConfig();
const logger = createLogger("mcp", config.logLevel);
const app = createMcpApp({ config, db: getDb(), logger });
const port = Number(process.env.PORT ?? 3101);

const server = serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
  logger.info("listening", { port: info.port, resource: config.mcp.resource });
});

const shutdown = (signal: string) => {
  logger.info("shutting down", { signal });
  server.close(() => void closeDb().finally(() => process.exit(0)));
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
