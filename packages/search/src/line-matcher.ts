/**
 * App-side line matching for grep (security reviews M1 and N4, third review F3).
 *
 * turbopuffer finds the chunks with its own linear-time (Rust) regex engine; this module
 * re-runs the pattern on each line of those chunks to get line numbers, with RE2 (re2js, a
 * pure-JavaScript port: linear time, no native code, bundles as is).
 *
 * Linear is not cheap: RE2's time is about program size times line length, and one line
 * can take seconds for a large program. Checking a deadline between lines on the
 * request's thread (M1's approach) therefore still froze the process for 10-25 s (N4).
 * So the matching runs in a small shared pool of worker threads:
 *
 * - `poolSize()` threads (one fewer than the CPUs, 1 to 4), started on first use and kept.
 * - Every job (one library of one grep call) belongs to an organization. Each organization
 *   has its own queue, and the dispatcher takes turns between the organizations that have
 *   work: one time slice per organization per turn (F3: with one FIFO queue, a few
 *   organizations' slow greps made every other tenant's grep wait out its deadline).
 * - Jobs run in time slices of `sliceMs` (50 ms): the worker stops between lines at the end
 *   of a slice and the job goes to the back of its organization's queue. So a trivial grep
 *   waits for at most one slice per other busy organization, not for whole slow jobs.
 * - One grep call has ONE budget of worker time (`GrepBudget`, `regexTimeoutMs` = 1.5 s)
 *   across all its libraries, charged for the time its slices actually run; waiting for a
 *   worker costs nothing. The libraries of one call run one at a time (a call holds at most
 *   one worker), so the budget is exact: a slice ends between lines when the budget runs
 *   out, or the pool terminates the worker at the end of the budget (plus `killGraceMs`)
 *   if it is stuck inside one line, and starts a fresh one. Matches stream back per chunk,
 *   so what was found is returned (`stopped: true`) either way.
 * - Waiting is capped separately: a job that has waited `maxWaitMs` (4 s) in all for a
 *   worker is answered `busy` with what it found so far, without running further.
 * - Bounded queues: at most `maxJobsPerOrg` (12) unfinished jobs per organization and
 *   `maxJobs` (256) in all; past either, `GrepBusyError` asks the agent to retry.
 * - Each organization may use `orgWorkMs` (30 s) of worker time per `orgWindowMs` (one
 *   minute, sliding); past it, its new grep calls get `GrepQuotaError` with a retry time.
 *
 * All of it is per process (per instance), like the MCP layer's rate limits. The event
 * loop only posts messages and collects results. Patterns are bounded by program size
 * (`MAX_PROGRAM_SIZE`, regex.ts) and lines by `maxLineChars`, which caps the cost of one
 * line and so how long a slice can overrun its end before the next check.
 */
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import type { RE2JS } from "re2js";
import { SearchError } from "./errors";
import {
  compileLineRegex,
  firstMatch,
  WORKER_MARKER,
  type LineMatch,
  type MatchJob,
  type TextPosition,
  type WorkerMessage,
} from "./line-matcher-worker";
import { PatternError } from "./regex";

export { firstMatch, type LineMatch };

/** The pool cannot take the job now (queues full). The agent should retry shortly. */
export class GrepBusyError extends SearchError {
  constructor(message = "The server is busy with other grep calls. Retry in a few seconds.") {
    super(message);
    this.name = "GrepBusyError";
  }
}

/** The organization used its worker time for the window. The agent should retry later. */
export class GrepQuotaError extends SearchError {
  constructor(
    readonly retryAfterSeconds: number,
    limitMs: number,
    windowMs: number,
  ) {
    const per = windowMs === 60_000 ? "per minute" : `per ${windowMs / 1000} s`;
    super(
      `Your organization's grep calls have used their matching time on this server for now (${limitMs / 1000} s ${per}). Retry in ${retryAfterSeconds} s, and prefer specific patterns narrowed with glob or library.`,
    );
    this.name = "GrepQuotaError";
  }
}

export interface MatchResult {
  matches: LineMatch[];
  /** maxMatches was reached and another matching line existed. */
  more: boolean;
  /** Not every line was checked; matches are those found so far (see `busy` for why). */
  stopped: boolean;
  /**
   * With `stopped`: the job waited `maxWaitMs` for a worker (the server was busy), rather
   * than using up the call's time budget.
   */
  busy: boolean;
  /** Lines longer than `maxLineChars` that were matched only in their first part. */
  clippedLines: number;
}

export interface MatchLinesInput {
  texts: string[];
  source: string;
  flags: string;
  maxMatches: number;
  maxLineChars: number;
  /** The worker-time budget of the grep call this job belongs to (shared by its libraries). */
  budget: GrepBudget;
  /**
   * The organization the call runs for: its queue, its turn and its worker-time window. From
   * the authenticated principal, never from tool input; scripts and tests use a fixed key.
   */
  organization: string;
}

export interface LineMatcherPool {
  match(input: MatchLinesInput): Promise<MatchResult>;
  /** Terminate every worker (tests, shutdown). Pending jobs resolve `stopped`. */
  close(): Promise<void>;
  readonly size: number;
  /** Workers started over the pool's life (terminated ones are replaced). */
  readonly started: number;
}

/**
 * Defaults, sized for the MCP layer's limits: an organization runs at most 2 greps at once
 * per instance (`DEFAULT_GREP_CONCURRENCY_PER_ORG`), each fanning out to at most 6
 * libraries, and each call has a 1.5 s budget of worker time.
 */
export const LINE_MATCHER_DEFAULTS = {
  /**
   * Time slice. A slow pattern's line takes 50-70 ms on a laptop, so a slice is one or two
   * such lines; an ordinary library (300 chunks of prose) takes 10-40 ms, one slice. A
   * trivial grep therefore waits about 50-100 ms per other busy organization.
   */
  sliceMs: 50,
  /**
   * Total time one job may wait for a worker (all its waits added up). Past it the job is
   * answered `busy`. With the 1.5 s budget, a call's matching takes at most about 5.5 s
   * of wall time however busy the instance is.
   */
  maxWaitMs: 4000,
  /** Unfinished (queued or running) jobs per organization: 2 greps x 6 libraries. */
  maxJobsPerOrg: 12,
  /**
   * Unfinished jobs in all, a memory backstop. One organization holds at most 12, so
   * filling it takes 22 organizations each at their limit on one instance; Cloud Run's
   * 80 concurrent requests per instance bound it as well (80 x 6 = 480 jobs).
   */
  maxJobs: 256,
  /**
   * Worker time per organization per sliding window. A legitimate organization's worst
   * burst is 2 concurrent greps that both use their whole 1.5 s budget: 3 s; even counted
   * the old way (2 greps x 6 libraries x 1.5 s each) it is 18 s, well inside 30 s. An
   * ordinary grep costs 10-40 ms per library, so 30 s is several hundred greps a minute,
   * above the per-organization rate limit (5 calls per second). An organization that
   * keeps a 1-worker instance busy with slow patterns is held to half of it.
   */
  orgWorkMs: 30_000,
  orgWindowMs: 60_000,
  /** Grace after the call's budget runs out before a worker stuck inside a line is terminated. */
  killGraceMs: 10,
} as const;

export interface LineMatcherPoolOptions {
  size?: number;
  /** See `LINE_MATCHER_DEFAULTS` for each default and why. */
  sliceMs?: number;
  maxWaitMs?: number;
  maxJobsPerOrg?: number;
  maxJobs?: number;
  orgWorkMs?: number;
  orgWindowMs?: number;
  killGraceMs?: number;
}

/**
 * Worker threads for grep: one fewer than the CPUs Node may use, at least 1 and at most 4.
 * One CPU stays with the event loop (HTTP, MCP framing, turbopuffer I/O), and 4 bounds the
 * CPU grep can take on a large host.
 */
export function poolSize(cpus = availableParallelism()): number {
  return Math.max(1, Math.min(4, cpus - 1));
}

/** Compile a pattern from `compileGrepPattern` for RE2. Throws PatternError. */
export function compileLinePattern(source: string, flags: string): RE2JS {
  try {
    return compileLineRegex(source, flags);
  } catch (error) {
    throw new PatternError(`Invalid regular expression: ${(error as Error).message}`);
  }
}

/**
 * The worker script: the TypeScript source next to this file when running from source
 * (tsx, vitest), `line-matcher-worker.mjs` next to the bundle when bundled (apps/mcp
 * emits it as a second esbuild entry).
 */
function workerUrl(): URL {
  const here = import.meta.url;
  return new URL(
    here.endsWith(".ts") ? "./line-matcher-worker.ts" : "./line-matcher-worker.mjs",
    here,
  );
}

interface OrgState {
  key: string;
  /** Jobs waiting for a worker, oldest first. */
  queue: Job[];
  /** In `ring` (it has queued jobs). */
  inRing: boolean;
  /** Unfinished jobs (queued or running). */
  unfinished: number;
  /** Worker ms charged per whole second, `[second, ms]`, oldest first. */
  usage: Array<[number, number]>;
}

/** The pool's view of one grep call (one `GrepBudget`). */
interface CallState {
  budget: GrepBudget;
  /** One of its jobs is on a worker; the others wait (one worker per call). */
  running: boolean;
  queued: Set<Job>;
}

interface Job {
  id: number;
  input: MatchLinesInput;
  org: OrgState;
  call: CallState;
  matches: LineMatch[];
  clippedLines: number;
  /** Where the next slice starts. */
  next: TextPosition;
  resolve: (r: MatchResult) => void;
  reject: (e: unknown) => void;
  settled: boolean;
  slot: Slot | null;
  /** `Date.now()` when the current slice was posted. */
  runStart: number;
  /** Terminates the worker if the slice outlives the call's budget. */
  runTimer: NodeJS.Timeout | null;
  queuedAt: number;
  /** Time spent waiting for a worker before the current wait. */
  waitedMs: number;
  waitTimer: NodeJS.Timeout | null;
}

interface Slot {
  worker: Worker | null;
  job: Job | null;
  /** Id of the job whose texts the worker holds (0: none), so later slices skip the copy. */
  holds: number;
}

export function createLineMatcherPool(options: LineMatcherPoolOptions = {}): LineMatcherPool {
  const d = LINE_MATCHER_DEFAULTS;
  const o = {
    sliceMs: options.sliceMs ?? d.sliceMs,
    maxWaitMs: options.maxWaitMs ?? d.maxWaitMs,
    maxJobsPerOrg: options.maxJobsPerOrg ?? d.maxJobsPerOrg,
    maxJobs: options.maxJobs ?? d.maxJobs,
    orgWorkMs: options.orgWorkMs ?? d.orgWorkMs,
    orgWindowMs: options.orgWindowMs ?? d.orgWindowMs,
    killGraceMs: options.killGraceMs ?? d.killGraceMs,
  };
  const size = options.size ?? poolSize();
  const slots: Slot[] = Array.from({ length: size }, () => ({ worker: null, job: null, holds: 0 }));
  const orgs = new Map<string, OrgState>();
  /** Organizations with queued jobs, in turn order. */
  const ring: OrgState[] = [];
  const calls = new WeakMap<GrepBudget, CallState>();
  let unfinished = 0;
  let nextId = 1;
  let started = 0;
  let lastSweep = Date.now();

  // --- Per-organization worker time (sliding window of one-second buckets) ---

  const prune = (org: OrgState, now: number) => {
    // A bucket counts while any part of its second is inside the window (rounds up).
    const oldest = Math.floor((now - o.orgWindowMs) / 1000);
    while (org.usage.length > 0 && org.usage[0]![0] < oldest) org.usage.shift();
  };

  /** Ms until the organization is back under its window budget; 0 when it is under. */
  const quotaWait = (org: OrgState, now: number): number => {
    prune(org, now);
    let used = org.usage.reduce((n, [, ms]) => n + ms, 0);
    if (used < o.orgWorkMs) return 0;
    for (const [second, ms] of org.usage) {
      used -= ms;
      if (used < o.orgWorkMs) return Math.max(1, (second + 1) * 1000 + o.orgWindowMs - now);
    }
    return 1;
  };

  const charge = (job: Job, ms: number, now: number) => {
    job.call.budget.remainingMs -= ms;
    const second = Math.floor(now / 1000);
    const last = job.org.usage.at(-1);
    if (last && last[0] === second) last[1] += ms;
    else job.org.usage.push([second, ms]);
  };

  /** Forget organizations with nothing queued and nothing in the window. */
  const sweep = (now: number) => {
    if (now - lastSweep < o.orgWindowMs) return;
    lastSweep = now;
    for (const [key, org] of orgs) {
      prune(org, now);
      if (org.unfinished === 0 && org.usage.length === 0) orgs.delete(key);
    }
  };

  // --- Queues ---

  const enqueue = (job: Job, now: number) => {
    job.queuedAt = now;
    job.org.queue.push(job);
    job.call.queued.add(job);
    if (!job.org.inRing) {
      job.org.inRing = true;
      ring.push(job.org);
    }
    job.waitTimer = setTimeout(
      () => finish(job, { stopped: true, busy: true }),
      Math.max(0, o.maxWaitMs - job.waitedMs),
    );
  };

  const unqueue = (job: Job) => {
    if (job.waitTimer) clearTimeout(job.waitTimer);
    job.waitTimer = null;
    if (!job.call.queued.delete(job)) return;
    const org = job.org;
    org.queue.splice(org.queue.indexOf(job), 1);
    if (org.queue.length === 0 && org.inRing) {
      org.inRing = false;
      ring.splice(ring.indexOf(org), 1);
    }
  };

  /**
   * The next job to run: the first organization in turn order that has a job whose call is
   * not already on a worker. That organization then goes to the back of the turn order.
   */
  const take = (): Job | null => {
    for (let i = 0; i < ring.length; i++) {
      const org = ring[i]!;
      const job = org.queue.find((j) => !j.call.running);
      if (!job) continue;
      unqueue(job);
      if (org.inRing) {
        ring.splice(ring.indexOf(org), 1);
        ring.push(org);
      }
      return job;
    }
    return null;
  };

  // --- Settling ---

  const settle = (job: Job): boolean => {
    if (job.settled) return false;
    job.settled = true;
    unqueue(job);
    if (job.runTimer) clearTimeout(job.runTimer);
    job.org.unfinished--;
    unfinished--;
    return true;
  };

  const finish = (job: Job, how: { stopped: boolean; busy?: boolean; more?: boolean }) => {
    if (!settle(job)) return;
    job.resolve({
      matches: job.matches,
      more: how.more ?? false,
      stopped: how.stopped,
      busy: how.busy ?? false,
      clippedLines: job.clippedLines,
    });
  };

  const fail = (job: Job, error: unknown) => {
    if (settle(job)) job.reject(error);
  };

  /** The call's budget is used up: its waiting jobs are answered without running. */
  const exhaust = (call: CallState) => {
    if (call.budget.remainingMs > 0) return;
    for (const job of [...call.queued]) finish(job, { stopped: true });
  };

  /** The job's current slice is over: free its slot and charge the time it ran. */
  const endSlice = (job: Job, ms: number) => {
    if (job.runTimer) clearTimeout(job.runTimer);
    job.runTimer = null;
    job.call.running = false;
    if (job.slot) job.slot.job = null;
    job.slot = null;
    charge(job, ms, Date.now());
  };

  // --- Workers ---

  /** Stop the slot's worker (stuck, crashed or closing); a new one starts on demand. */
  const discard = (slot: Slot) => {
    const w = slot.worker;
    slot.worker = null;
    slot.job = null;
    slot.holds = 0;
    if (w) {
      w.removeAllListeners();
      w.on("error", () => undefined);
      void w.terminate();
    }
  };

  const spawn = (slot: Slot): Worker => {
    const worker = new Worker(workerUrl(), {
      workerData: WORKER_MARKER,
      // Texts are at most grepMaxChunks chunks of 2,000 characters; RE2's DFA cache is
      // 8 MB. This only stops a runaway worker from taking the instance's memory.
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
    });
    started++;
    // Idle workers must not keep the process alive.
    worker.unref();
    worker.on("message", (msg: WorkerMessage) => {
      const job = slot.job;
      if (!job || job.id !== msg.id) return;
      if (msg.type === "progress") {
        job.matches.push(...msg.matches);
        job.clippedLines = msg.clippedLines;
        return;
      }
      if (msg.type === "error") {
        endSlice(job, 0);
        slot.holds = 0;
        fail(
          job,
          msg.pattern
            ? new PatternError(`Invalid regular expression: ${msg.message}`)
            : new Error(`grep worker: ${msg.message}`),
        );
        dispatch();
        return;
      }
      job.matches.push(...msg.matches);
      job.clippedLines = msg.clippedLines;
      endSlice(job, msg.elapsedMs);
      if (!msg.next) {
        slot.holds = 0;
        finish(job, { stopped: false, more: msg.more });
      } else if (job.call.budget.remainingMs <= 0) {
        finish(job, { stopped: true });
      } else {
        job.next = msg.next;
        enqueue(job, Date.now());
      }
      exhaust(job.call);
      dispatch();
    });
    const onDeath = (error: unknown) => {
      if (slot.worker !== worker) return;
      const job = slot.job;
      if (job) endSlice(job, Date.now() - job.runStart);
      discard(slot);
      if (job) {
        fail(job, error instanceof Error ? error : new Error(String(error)));
        exhaust(job.call);
      }
      dispatch();
    };
    worker.on("error", onDeath);
    worker.on("exit", (code) => onDeath(new Error(`grep worker exited with code ${code}`)));
    return worker;
  };

  /** The slice outlived the call's budget, so the worker is inside one line: cut it off. */
  const onOverrun = (job: Job) => {
    const slot = job.slot;
    if (job.settled || !slot) return;
    endSlice(job, Date.now() - job.runStart);
    discard(slot);
    finish(job, { stopped: true });
    exhaust(job.call);
    dispatch();
  };

  const run = (slot: Slot, job: Job) => {
    const now = Date.now();
    job.waitedMs += now - job.queuedAt;
    const remaining = job.call.budget.remainingMs;
    job.call.running = true;
    slot.job = job;
    job.slot = slot;
    job.runStart = now;
    job.runTimer = setTimeout(() => onOverrun(job), remaining + o.killGraceMs);
    const { texts, source, flags, maxMatches, maxLineChars } = job.input;
    try {
      slot.worker ??= spawn(slot);
      slot.worker.postMessage({
        id: job.id,
        texts: slot.holds === job.id ? null : texts,
        source,
        flags,
        maxMatches,
        maxLineChars,
        // A slice that runs to its end uses up exactly what is left of the budget.
        sliceMs: Math.min(o.sliceMs, remaining),
        start: job.next,
        found: job.matches.length,
        clippedLines: job.clippedLines,
      } satisfies MatchJob & { id: number });
      slot.holds = job.id;
    } catch (error) {
      endSlice(job, 0);
      discard(slot);
      fail(job, error);
    }
  };

  function dispatch() {
    for (const slot of slots) {
      if (slot.job) continue;
      const job = take();
      if (!job) return;
      run(slot, job);
    }
  }

  return {
    size,
    get started() {
      return started;
    },

    match(input) {
      const done = (stopped: boolean) =>
        Promise.resolve({ matches: [], more: false, stopped, busy: false, clippedLines: 0 });
      if (input.texts.length === 0) return done(false);
      const { budget } = input;
      if (budget.remainingMs <= 0) return done(true);
      const now = Date.now();
      sweep(now);
      let org = orgs.get(input.organization);
      if (!org) {
        org = { key: input.organization, queue: [], inRing: false, unfinished: 0, usage: [] };
        orgs.set(org.key, org);
      }
      let call = calls.get(budget);
      // A call that has started keeps going (its budget bounds it); new calls are checked.
      if (!call) {
        const wait = quotaWait(org, now);
        if (wait > 0)
          return Promise.reject(
            new GrepQuotaError(Math.ceil(wait / 1000), o.orgWorkMs, o.orgWindowMs),
          );
      }
      if (org.unfinished >= o.maxJobsPerOrg)
        return Promise.reject(
          new GrepBusyError(
            "Too many grep calls from your organization are waiting on this server. Wait for them to finish, then retry.",
          ),
        );
      if (unfinished >= o.maxJobs) return Promise.reject(new GrepBusyError());
      if (!call) {
        call = { budget, running: false, queued: new Set() };
        calls.set(budget, call);
      }
      const state = call;
      const owner = org;
      return new Promise<MatchResult>((resolve, reject) => {
        const job: Job = {
          id: nextId++,
          input,
          org: owner,
          call: state,
          matches: [],
          clippedLines: 0,
          next: { text: 0, line: 0 },
          resolve,
          reject,
          settled: false,
          slot: null,
          runStart: 0,
          runTimer: null,
          queuedAt: now,
          waitedMs: 0,
          waitTimer: null,
        };
        owner.unfinished++;
        unfinished++;
        enqueue(job, now);
        dispatch();
      });
    },

    async close() {
      for (const org of orgs.values())
        for (const job of [...org.queue]) finish(job, { stopped: true });
      await Promise.all(
        slots.map(async (slot) => {
          const job = slot.job;
          const w = slot.worker;
          if (job) endSlice(job, 0);
          discard(slot);
          if (job) finish(job, { stopped: true });
          if (w) await w.terminate().catch(() => undefined);
        }),
      );
    },
  };
}

let shared: LineMatcherPool | null = null;

/** The process-wide pool, created on first use. */
export function sharedLineMatcherPool(): LineMatcherPool {
  shared ??= createLineMatcherPool();
  return shared;
}

/**
 * The matching budget of one grep call, shared by all its libraries (N4): worker
 * milliseconds the call may still spend, charged by the pool for the time its slices
 * actually run. Waiting for a worker is not charged (it is capped by `maxWaitMs` instead),
 * so another organization's load cannot use up this call's budget.
 */
export interface GrepBudget {
  remainingMs: number;
}

export function createGrepBudget(ms: number): GrepBudget {
  return { remainingMs: ms };
}
