import { Hono, type Context } from "hono";
import type { JWTVerifyGetKey } from "jose";
import { z } from "zod";
import { canSendEmail, sendEmail, type EmailMessage } from "@shoko/auth/email";
import {
  freeIdentityKey,
  freeOwnerOf,
  MAX_FILE_BYTES,
  reportFinalDays,
  reportUsage,
  type MeterSink,
  type ReportResult,
} from "@shoko/billing";
import { createStripeClient, stripeMeterSink } from "@shoko/billing/stripe";
import type { Config } from "@shoko/config";
import type { Logger } from "@shoko/config/logger";
import {
  connectionProviders,
  createConnector,
  type Connector,
  type GithubAppClient,
  type HttpDeps,
  type SourceType,
} from "@shoko/connectors";
import type { Database } from "@shoko/db";
import { createJobs, type SyncJob } from "@shoko/jobs";
import {
  DEFAULT_MAX_BATCH_TOKENS,
  EMBEDDED_TOKENS_PER_COUNTED_BYTE,
  type LibraryIndex,
} from "@shoko/search";
import { isAuthorizedWorkerCall } from "./auth";
import { createConnections } from "./connections";
import { createGithubAccess, githubAppFromConfig } from "./github-access";
import { embeddingPolicy } from "./library-index";
import { deleteLibrary } from "./delete-library";
import { runSyncSlice, type EmbeddingPolicy, type SliceOutcome } from "./sync/engine";
import { runTick } from "./tick";
import { freeEmbedBudget } from "./free-budget";
import { isPaid } from "./sync/limits";

/** One sync slice request (D14). Enqueued by the web app, the tick, or the previous slice. */
export const syncRequestSchema = z.object({
  organizationId: z.string().min(1),
  libraryId: z.string().uuid(),
  syncRunId: z.string().uuid().optional(),
  slice: z.number().int().positive().optional(),
  trigger: z.enum(["initial", "scheduled", "manual"]).default("manual"),
  notBefore: z.string().datetime().optional(),
  /** D14a: a full re-sync (complete listing, deletions caught) instead of a delta. */
  full: z.boolean().optional(),
});
export type SyncRequest = z.infer<typeof syncRequestSchema>;

const deleteRequestSchema = z.object({
  organizationId: z.string().min(1),
  libraryId: z.string().uuid(),
});

const revokeRequestSchema = z.object({
  organizationId: z.string().min(1),
  connectionId: z.string().uuid(),
});

export interface WorkerAppDeps {
  config: Config;
  db: Database;
  logger: Logger;
  /** Null when no search backend is configured: sync and delete answer 503. */
  index: LibraryIndex | null;
  connectorFor?: (type: SourceType) => Connector;
  enqueue?: (job: SyncJob) => Promise<void>;
  enqueueDeletion?: (job: { organizationId: string; libraryId: string }) => Promise<void>;
  /** D13 stamping and checks; defaults to the configured embedding provider. */
  embedding?: EmbeddingPolicy;
  /** D24: the GitHub App client (tests; null: not configured); default from config. */
  githubApp?: GithubAppClient | null;
  /** D25: how the worker calls connection providers (tests pass the fake's fetch). */
  connectionsHttp?: HttpDeps;
  enqueueRevocation?: (job: { organizationId: string; connectionId: string }) => Promise<void>;
  /** OIDC signing keys (tests). */
  oidcKeys?: JWTVerifyGetKey;
  /** Where daily usage goes (D18). Defaults to the Stripe meter when Stripe is configured. */
  meterSink?: MeterSink | null;
  /**
   * Issue #277: how the spending-limit email is sent. Defaults to Resend when RESEND_API_KEY
   * is set (locally, the console); null: the tick sends none.
   */
  sendEmail?: ((message: EmailMessage) => Promise<void>) | null;
  now?: () => number;
}

/** `x-shoko-async: 1` (local direct calls): answer 202 at once, work in the background. */
const ASYNC_HEADER = "x-shoko-async";
const MAX_LOCAL_DELAY_MS = 15 * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Upsert batch size for the sync engine. Under an embedding rate limit, one batch needs at
 * most one minute of the account's token budget, so a batch finishes within the embedder's
 * wait budget and every batch that finishes is recorded (progress across slices). The
 * window counts `estimateTokens`, and a counted byte sends at most
 * `EMBEDDED_TOKENS_PER_COUNTED_BYTE` of it, title, path and overlap included (#400).
 * Null: the engine's default (4 MB).
 */
export function syncBatchBytes(config: Config): number | null {
  const e = config.embedding;
  if (e.provider !== "voyage") return null;
  const perMinute = Math.min(
    e.tokensPerMinute ?? Infinity,
    e.requestsPerMinute ? e.requestsPerMinute * DEFAULT_MAX_BATCH_TOKENS : Infinity,
  );
  if (!Number.isFinite(perMinute)) return null;
  return Math.max(4096, Math.floor(perMinute / EMBEDDED_TOKENS_PER_COUNTED_BYTE));
}

export function createWorkerApp(deps: WorkerAppDeps) {
  const { config, db, logger, index } = deps;
  const app = new Hono();
  const connectorFor = deps.connectorFor ?? ((type: SourceType) => createConnector(type));
  // D25. Without the fake provider's configuration (production) this map has no `fake`.
  // The schema guarantees that a `fake` library is read through a connection of the fake
  // provider and no other (`libraries_fake_connection_ck` with
  // `libraries_connection_provider_fk`), so its sync stops in `resolveAccess` ("not set
  // up") before any connector exists, and the fake connector's base URL only ever comes
  // from this map: never from the library's row, never from another provider's settings.
  const providers = connectionProviders(config);
  // D24: GitHub libraries are read with installation tokens minted per slice.
  const githubAccess = createGithubAccess({
    db,
    logger,
    app: deps.githubApp !== undefined ? deps.githubApp : githubAppFromConfig(config),
    ...(deps.now ? { now: deps.now } : {}),
  });
  // D25: libraries read through a connection get its access token, refreshed when due.
  // Only this service decrypts connection tokens.
  const connections = createConnections({
    db,
    logger,
    providers,
    encryptionKeys: config.tokenEncryption ? [config.tokenEncryption] : [],
    encryptionKey: config.tokenEncryption,
    ...(deps.connectionsHttp ? { http: deps.connectionsHttp } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });
  const resolveAccess: typeof githubAccess = async (library) =>
    (await connections.resolveAccess(library)) ?? githubAccess(library);
  const jobs = createJobs({ config });
  // H2: free-plan syncs go to TASKS_QUEUE_FREE when it is set, continuations included.
  const enqueue =
    deps.enqueue ??
    (async (job: SyncJob) =>
      jobs.enqueueSync({
        ...job,
        plan: job.plan ?? ((await isPaid(db, job.organizationId)) ? "paid" : "free"),
      }));
  const reserveFreeEmbedBytes = freeEmbedBudget(
    db,
    {
      dailyBytes: config.freeDailyEmbedBytes,
      // F4: one warning a day when free indexing pauses for everyone.
      onExhausted: (day) =>
        logger.warn("free daily embedding budget used up; free syncs pause until 00:00 UTC", {
          alert: "free-embed-budget-exhausted",
          day,
          dailyBytes: config.freeDailyEmbedBytes,
        }),
    },
    deps.now,
  );
  // F4: per-person free budgets belong to the creator's address identity.
  const identityKey = freeIdentityKey(config.tokenEncryption?.key);
  const freeOwnerFor = (organizationId: string) => freeOwnerOf(db, organizationId, identityKey);
  const enqueueDeletion = deps.enqueueDeletion ?? jobs.enqueueLibraryDeletion;
  const enqueueRevocation = deps.enqueueRevocation ?? jobs.enqueueConnectionRevocation;
  const embedding = deps.embedding ?? embeddingPolicy(config);
  const batchBytes = syncBatchBytes(config);
  const meterSink =
    deps.meterSink !== undefined
      ? deps.meterSink
      : config.stripe
        ? stripeMeterSink(createStripeClient(config.stripe.secretKey), config.stripe.meterEventName)
        : null;

  const send =
    deps.sendEmail !== undefined
      ? deps.sendEmail
      : canSendEmail(config)
        ? (message: EmailMessage) => sendEmail(config, message)
        : null;
  if (!send) logger.info("spending-limit emails are off: RESEND_API_KEY is not set");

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
    notBefore?: string,
  ) => {
    if (c.req.header(ASYNC_HEADER) === "1") {
      // Cloud Tasks delays a scheduled task itself; a direct local call waits here.
      const delay = notBefore
        ? Math.min(MAX_LOCAL_DELAY_MS, Date.parse(notBefore) - Date.now())
        : 0;
      const start = () => (delay > 0 ? sleep(delay).then(work) : work());
      void start().catch((error: unknown) =>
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
            resolveAccess,
            accessRefused: connections.accessRefused,
            sliceBudgetMs: config.worker.sliceBudgetMs,
            maxFileBytes: MAX_FILE_BYTES,
            embedding,
            reserveFreeEmbedBytes,
            freeOwnerFor,
            ...(batchBytes ? { batchBytes } : {}),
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
      req.notBefore,
    );
  });

  app.post("/internal/tick", async (c) => {
    const result = await runTick({
      db,
      logger,
      enqueue,
      enqueueDeletion,
      enqueueRevocation,
      connections,
      sliceBudgetMs: config.worker.sliceBudgetMs,
      ...(send ? { budgetAlerts: { send, webUrl: config.web.publicUrl } } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    });
    // D18: report closed days to the Stripe meter. Only with Stripe configured; a failure
    // never fails the tick, the next tick retries.
    let usageReport: ReportResult | null = null;
    if (meterSink) {
      try {
        const at = { logger, ...(deps.now ? { now: new Date(deps.now()) } : {}) };
        usageReport = await reportUsage(db, meterSink, at);
        // I-7: the days up to a subscription's end, its final partial day included.
        const final = await reportFinalDays(db, meterSink, at);
        usageReport = {
          reported: usageReport.reported + final.reported,
          empty: usageReport.empty + final.empty,
          failed: usageReport.failed + final.failed,
        };
      } catch (error) {
        logger.error("usage report failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    logger.info("tick", { ...result, usageReport });
    return c.json({ ...result, usageReport });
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
        // `retry`: the namespace reappeared after deletion; Cloud Tasks and the tick retry.
        const status =
          outcome === "retry" ? 503 : outcome === "locked" || outcome === "not_marked" ? 409 : 200;
        // One result line per deletion request, ids only (never names or paths).
        logger.info("library deletion", {
          organizationId: parsed.data.organizationId,
          libraryId: parsed.data.libraryId,
          outcome,
        });
        return c.json({ outcome }, status);
      },
    );
  });

  app.post("/internal/revoke-connection", async (c) => {
    const parsed = revokeRequestSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json({ error: "invalid_request", issues: parsed.error.issues }, 400);
    }
    return run(
      c,
      "revoke-connection",
      () => connections.revoke(parsed.data),
      (outcome) => {
        // `retry`: the provider could not be reached; Cloud Tasks and the tick ask again.
        // `not_marked`: not a removed connection of that organization; refused.
        const status = outcome === "retry" ? 503 : outcome === "not_marked" ? 409 : 200;
        // One result line per request, ids only (never a token or an account name).
        logger.info("connection revocation", {
          organizationId: parsed.data.organizationId,
          connectionId: parsed.data.connectionId,
          outcome,
        });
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
