/**
 * @shoko/jobs: how the web app and the worker ask for background work (D14).
 *
 * - Production: a Cloud Tasks HTTP task on the `sync-jobs` queue, pushed to the private
 *   worker with an OIDC token for `TASKS_INVOKER_SA` (audience = the worker URL). Task
 *   names are deterministic, so a double click or a repeated continuation is accepted once.
 * - Local and CI (Cloud Tasks not configured): a direct call to `WORKER_URL` with the
 *   shared secret and `x-shoko-async: 1`, which makes the worker answer 202 at once and
 *   run the work in the background.
 *
 * Both resolve once the job is accepted, never when it finishes.
 */
import { getConfig, type Config } from "@shoko/config";

export interface SyncJob {
  organizationId: string;
  libraryId: string;
  trigger: "initial" | "scheduled" | "manual";
  /** Set when continuing an existing run (next slice). */
  syncRunId?: string;
  /**
   * With `syncRunId`: the slice number this job runs (1-based). The worker drops a
   * delivery whose slice already completed, so duplicate deliveries are harmless.
   */
  slice?: number;
  /**
   * ISO time before which the job should not run (the embedding provider asked the sync
   * to wait). Cloud Tasks schedules the task for then; a direct local call passes it to the
   * worker, which waits before starting.
   */
  notBefore?: string;
  /**
   * The organization's plan (security review H2). Free-plan syncs go to the queue named by
   * TASKS_QUEUE_FREE when it is set, so they never hold up paid ones. Not sent to the worker.
   */
  plan?: "free" | "paid";
}

export interface LibraryDeletionJob {
  organizationId: string;
  libraryId: string;
}

export interface ConnectionRevocationJob {
  organizationId: string;
  connectionId: string;
}

export interface JobsDeps {
  config: Pick<Config, "worker" | "cloudTasks">;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  /** OAuth access token for the Cloud Tasks API (Application Default Credentials). */
  getAccessToken?: () => Promise<string>;
  now?: () => number;
}

export class JobEnqueueError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "JobEnqueueError";
  }
}

/** Cloud Tasks task ids: letters, digits, hyphens, underscores; at most 500 characters. */
function taskId(...parts: Array<string | number>): string {
  return parts
    .map((p) => String(p).replace(/[^A-Za-z0-9_-]/g, "_"))
    .join("-")
    .slice(0, 500);
}

const MINUTE = 60_000;

export function syncTaskId(job: SyncJob, now: number): string {
  if (job.syncRunId) {
    // Continuations: one per slice per 10 minutes (the reaper may re-enqueue a stalled
    // slice later; Cloud Tasks refuses a recently used name, so the bucket varies it).
    return taskId("sync", job.syncRunId, `s${job.slice ?? 0}`, Math.floor(now / (10 * MINUTE)));
  }
  return taskId("sync", job.libraryId, job.trigger, Math.floor(now / MINUTE));
}

let cachedAuth:
  { getAccessToken(): Promise<string | null | undefined | { token?: string | null }> } | undefined;

async function adcAccessToken(): Promise<string> {
  if (!cachedAuth) {
    const { GoogleAuth } = await import("google-auth-library");
    cachedAuth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
  }
  const token = await cachedAuth.getAccessToken();
  const value = typeof token === "string" ? token : token?.token;
  if (!value) throw new JobEnqueueError("no Google access token available for Cloud Tasks");
  return value;
}

export function createJobs(deps: JobsDeps) {
  const fetchImpl = deps.fetch ?? ((input, init) => fetch(input, init));
  const now = deps.now ?? Date.now;
  const { worker, cloudTasks } = deps.config;

  async function push(
    path: string,
    payload: object,
    id: string,
    scheduleTime?: string,
    queue?: string,
  ): Promise<void> {
    const url = `${worker.url}${path}`;
    if (cloudTasks) {
      const parent = `projects/${cloudTasks.project}/locations/${cloudTasks.location}/queues/${queue ?? cloudTasks.queue}`;
      const token = await (deps.getAccessToken ?? adcAccessToken)();
      const res = await fetchImpl(`https://cloudtasks.googleapis.com/v2/${parent}/tasks`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          task: {
            name: `${parent}/tasks/${id}`,
            ...(scheduleTime ? { scheduleTime } : {}),
            // Cloud Tasks' maximum; the worker's own request timeout cuts in first.
            dispatchDeadline: "1800s",
            httpRequest: {
              httpMethod: "POST",
              url,
              headers: { "content-type": "application/json" },
              body: Buffer.from(JSON.stringify(payload)).toString("base64"),
              oidcToken: {
                serviceAccountEmail: cloudTasks.serviceAccount,
                audience: worker.oidcAudience,
              },
            },
          },
        }),
        signal: AbortSignal.timeout(15_000),
      });
      // 409: a task with this name exists or ran recently, i.e. the job is already accepted.
      if (res.ok || res.status === 409) return;
      const detail = (await res.text()).slice(0, 300);
      throw new JobEnqueueError(`Cloud Tasks refused the task (${res.status}): ${detail}`);
    }

    if (!worker.sharedSecret) {
      throw new JobEnqueueError("neither Cloud Tasks nor WORKER_SHARED_SECRET is configured");
    }
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${worker.sharedSecret}`,
          "content-type": "application/json",
          "x-shoko-async": "1",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new JobEnqueueError(`the worker at ${worker.url} is not reachable`, { cause: error });
    }
    if (!res.ok) {
      throw new JobEnqueueError(`the worker refused the job (${res.status})`);
    }
    await res.body?.cancel();
  }

  return {
    /** Ask the worker to sync a library. Resolves once the job is accepted, not finished. */
    async enqueueSync(job: SyncJob): Promise<void> {
      const { plan, ...payload } = job;
      const queue = plan === "free" ? (cloudTasks?.freeQueue ?? undefined) : undefined;
      await push("/sync", payload, syncTaskId(job, now()), job.notBefore, queue);
    },
    /**
     * Ask the worker to delete a library's index and then its rows. The caller has already
     * marked the library as deleting.
     */
    async enqueueLibraryDeletion(job: LibraryDeletionJob): Promise<void> {
      await push(
        "/internal/delete-library",
        { organizationId: job.organizationId, libraryId: job.libraryId },
        taskId("delete", job.libraryId, Math.floor(now() / (10 * MINUTE))),
      );
    },
    /**
     * D25: ask the worker to revoke a removed connection's tokens at the provider and
     * delete them. The caller has already marked the connection as removed.
     */
    async enqueueConnectionRevocation(job: ConnectionRevocationJob): Promise<void> {
      await push(
        "/internal/revoke-connection",
        { organizationId: job.organizationId, connectionId: job.connectionId },
        // One per 5 minutes: the tick re-sends a revocation the provider did not confirm.
        taskId("revoke", job.connectionId, Math.floor(now() / (5 * MINUTE))),
      );
    },
  };
}

/** Ask the worker to sync a library. Resolves once the job is accepted, not finished. */
export async function enqueueSync(job: SyncJob): Promise<void> {
  await createJobs({ config: getConfig() }).enqueueSync(job);
}

/**
 * Ask the worker to delete a library's index and then its rows. The caller has already
 * marked the library as deleting.
 */
export async function enqueueLibraryDeletion(job: LibraryDeletionJob): Promise<void> {
  await createJobs({ config: getConfig() }).enqueueLibraryDeletion(job);
}

/** D25: ask the worker to revoke and delete a removed connection's tokens. */
export async function enqueueConnectionRevocation(job: ConnectionRevocationJob): Promise<void> {
  await createJobs({ config: getConfig() }).enqueueConnectionRevocation(job);
}
