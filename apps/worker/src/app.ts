import { Hono } from "hono";
import { z } from "zod";
import type { Config } from "@shoko/config";
import type { Logger } from "@shoko/config/logger";
import type { Database } from "@shoko/db";
import { isAuthorizedWorkerCall } from "./auth";

/** One sync slice request (D14). Enqueued by the web app (Cloud Tasks) or the tick. */
export const syncRequestSchema = z.object({
  organizationId: z.string().min(1),
  libraryId: z.string().uuid(),
  syncRunId: z.string().uuid().optional(),
  trigger: z.enum(["initial", "scheduled", "manual"]).default("manual"),
});
export type SyncRequest = z.infer<typeof syncRequestSchema>;

export interface WorkerAppDeps {
  config: Config;
  db: Database;
  logger: Logger;
}

export function createWorkerApp({ config, logger }: WorkerAppDeps) {
  const app = new Hono();

  app.use("*", async (c, next) => {
    const started = performance.now();
    await next();
    logger.info("request", {
      httpRequest: {
        requestMethod: c.req.method,
        requestUrl: c.req.path,
        status: c.res.status,
        latency: `${((performance.now() - started) / 1000).toFixed(3)}s`,
      },
    });
  });

  app.get("/health", (c) => c.json({ status: "ok", service: "worker" }));

  app.use("/sync", async (c, next) => {
    if (!(await isAuthorizedWorkerCall(config, c.req.header("authorization")))) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  });

  /**
   * STUB. The search+ingestion agent replaces the body: load the library and cursor, run
   * one slice (fetch, chunk, embed, index), save the cursor, re-enqueue if not finished.
   */
  app.post("/sync", async (c) => {
    const body = await c.req.json().catch(() => undefined);
    const parsed = syncRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "invalid_request", issues: parsed.error.issues }, 400);
    }
    logger.info("sync accepted (stub)", {
      libraryId: parsed.data.libraryId,
      organizationId: parsed.data.organizationId,
      trigger: parsed.data.trigger,
    });
    return c.json({ accepted: true, libraryId: parsed.data.libraryId }, 202);
  });

  app.onError((error, c) => {
    logger.error("unhandled error", { error, path: c.req.path });
    return c.json({ error: "internal_error" }, 500);
  });

  return app;
}
