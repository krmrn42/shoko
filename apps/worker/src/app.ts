import { Hono, type Context } from "hono";
import type { JWTVerifyGetKey } from "jose";
import { z } from "zod";
import { MAX_FILE_BYTES } from "@shoko/billing";
import type { Config } from "@shoko/config";
import type { Logger } from "@shoko/config/logger";
import { createConnector, type Connector, type SourceType } from "@shoko/connectors";
import type { Database } from "@shoko/db";
import { createJobs, type SyncJob } from "@shoko/jobs";
import type { LibraryIndex } from "@shoko/search";
import { isAuthorizedWorkerCall } from "./auth";
import { deleteLibrary } from "./delete-library";
import { runSyncSlice, type SliceOutcome } from "./sync/engine";
import { runTick } from "./tick";

/** One sync slice request (D14). Enqueued by the web app, the tick, or the previous slice. */
export const syncRequestSchema = z.object({
  organizationId: z.string().min(1),
  libraryId: z.string().uuid(),
  syncRunId: z.string().uuid().optional(),
  slice: z.number().int().positive().optional(),
  trigger: z.enum(["initial", "scheduled", "manual"]).default("manual"),
});
export type SyncRequest = z.infer<typeof syncRequestSchema>;

const deleteRequestSchema = z.object({
  organizationId: z.string().min(1),
  libraryId: z.string().uuid(),
});

export interface WorkerAppDeps {
  config: Config;
  db: Database;
  logger: Logger;
  /** Null when no search backend is configured: sync and delete answer 503. */
  index: LibraryIndex | null;
  connectorFor?: (type: SourceType) => Connector;
  enqueue?: (job: SyncJob) => Promise<void>;
  /** OIDC signing keys (tests). */
  oidcKeys?: JWTVerifyGetKey;
  now?: () => number;
}

/** `x-shoko-async: 1` (local direct calls): answer 202 at once, work in the background. */
const ASYNC_HEADER = "x-shoko-async";

export function createWorkerApp(deps: WorkerAppDeps) {
  const { config, db, logger, index } = deps;
  const app = new Hono();
  const connectorFor =
    deps.connectorFor ??
    ((type: SourceType) => createConnector(type, { githubToken: config.githubToken }));
  const enqueue = deps.enqueue ?? createJobs({ config }).enqueueSync;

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

  const requireCaller = async (c: Context, next: () => Promise<void>) => {
    if (!(await isAuthorizedWorkerCall(config, c.req.header("authorization"), deps.oidcKeys))) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  };
  app.use("/sync", requireCaller);
  app.use("/internal/*", requireCaller);

  /** Runs `work` inline, or in the background when the caller asked for async. */
  const run = async <T>(
    c: Context,
    label: string,
    work: () => Promise<T>,
    respond: (r: T) => Response,
  ) => {
    if (c.req.header(ASYNC_HEADER) === "1") {
      void work().catch((error: unknown) =>
        logger.error(`${label} failed in background`, { error }),
      );
      return c.json({ accepted: true }, 202);
    }
    return respond(await work());
  };

  app.post("/sync", async (c) => {
    const parsed = syncRequestSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json({ error: "invalid_request", issues: parsed.error.issues }, 400);
    }
    if (!index) return c.json({ error: "search_index_not_configured" }, 503);
    const req = parsed.data;
    return run(
      c,
      "sync",
      () =>
        runSyncSlice(
          {
            db,
            logger,
            index,
            connectorFor,
            enqueue,
            encryptionKeys: config.tokenEncryption ? [config.tokenEncryption] : [],
            sliceBudgetMs: config.worker.sliceBudgetMs,
            maxFileBytes: MAX_FILE_BYTES,
            ...(deps.now ? { now: deps.now } : {}),
          },
          req,
        ),
      (outcome: SliceOutcome) => {
        // A continuation that finds the lease taken is retried by Cloud Tasks; a fresh
        // request is satisfied by the sync already running.
        const status = outcome.outcome === "locked" && req.syncRunId ? 409 : 200;
        return c.json(outcome, status);
      },
    );
  });

  app.post("/internal/tick", async (c) => {
    const result = await runTick({
      db,
      logger,
      enqueue,
      sliceBudgetMs: config.worker.sliceBudgetMs,
      ...(deps.now ? { now: deps.now } : {}),
    });
    logger.info("tick", { ...result });
    return c.json(result);
  });

  app.post("/internal/delete-library", async (c) => {
    const parsed = deleteRequestSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json({ error: "invalid_request", issues: parsed.error.issues }, 400);
    }
    if (!index) return c.json({ error: "search_index_not_configured" }, 503);
    return run(
      c,
      "delete-library",
      () => deleteLibrary({ db, index, ...(deps.now ? { now: deps.now } : {}) }, parsed.data),
      (outcome) => {
        // `locked`: a sync slice is finishing; Cloud Tasks retries. `not_marked`: refused.
        const status = outcome === "locked" || outcome === "not_marked" ? 409 : 200;
        return c.json({ outcome }, status);
      },
    );
  });

  app.onError((error, c) => {
    logger.error("unhandled error", { error, path: c.req.path });
    return c.json({ error: "internal_error" }, 500);
  });

  return app;
}
