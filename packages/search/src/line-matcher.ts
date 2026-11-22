/**
 * App-side line matching for grep (security reviews M1 and N4).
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
 * - A bounded queue behind them; when it is full, `GrepBusyError` asks the agent to retry.
 * - Every job has an absolute deadline. The worker stops between lines at the deadline;
 *   if it is stuck inside one line, the pool terminates it at the deadline (plus a few ms)
 *   and starts a fresh one. Matches stream back per chunk, so whatever was found before
 *   the deadline is returned (`stopped: true`) either way.
 * - A queued job whose deadline passes is answered `stopped` without running.
 *
 * The event loop only posts messages and collects results. Patterns are bounded by
 * program size (`MAX_PROGRAM_SIZE`, regex.ts) and lines by `maxLineChars`, which caps
 * the cost of one line and so how long a worker can be stuck before termination.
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
  type WorkerMessage,
} from "./line-matcher-worker";
import { PatternError } from "./regex";

export { firstMatch, type LineMatch };

/** Every worker is busy and the queue is full. The agent should retry shortly. */
export class GrepBusyError extends SearchError {
  constructor() {
    super("The server is busy with other grep calls. Retry in a few seconds.");
    this.name = "GrepBusyError";
  }
}

export interface MatchResult {
  matches: LineMatch[];
  /** maxMatches was reached and another matching line existed. */
  more: boolean;
  /** The deadline passed before every line was checked; matches are those found so far. */
  stopped: boolean;
  /** Lines longer than `maxLineChars` that were matched only in their first part. */
  clippedLines: number;
}

export interface MatchLinesInput {
  texts: string[];
  source: string;
  flags: string;
  maxMatches: number;
  maxLineChars: number;
  /** `Date.now()` by which the result must be back. */
  deadline: number;
}

export interface LineMatcherPool {
  match(input: MatchLinesInput): Promise<MatchResult>;
  /** Terminate every worker (tests, shutdown). Pending jobs resolve `stopped`. */
  close(): Promise<void>;
  readonly size: number;
  /** Workers started over the pool's life (terminated ones are replaced). */
  readonly started: number;
}

export interface LineMatcherPoolOptions {
  size?: number;
  /**
   * Jobs that may wait for a worker. Default 64: one organization alone may submit 12 at
   * once (2 greps x 6 libraries), a queued job holds no memory its grep call does not hold
   * anyway, and it leaves the queue by its deadline at the latest.
   */
  maxQueue?: number;
  /** Grace after the deadline before a worker still matching is terminated. */
  killGraceMs?: number;
}

/**
 * Worker threads for grep: one fewer than the CPUs Node may use, at least 1 and at most 4.
 * One CPU stays with the event loop (HTTP, MCP framing, turbopuffer I/O), and 4 bounds the
 * CPU grep can take on a large host: an organization runs at most 2 greps at once, each
 * fanning out to at most 6 libraries, and the deadline bounds each job anyway.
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

interface Job {
  id: number;
  input: MatchLinesInput;
  matches: LineMatch[];
  clippedLines: number;
  resolve: (r: MatchResult) => void;
  reject: (e: unknown) => void;
  timer: NodeJS.Timeout | null;
  slot: Slot | null;
  settled: boolean;
}

interface Slot {
  worker: Worker | null;
  job: Job | null;
}

export function createLineMatcherPool(options: LineMatcherPoolOptions = {}): LineMatcherPool {
  const size = options.size ?? poolSize();
  const maxQueue = options.maxQueue ?? 64;
  const killGraceMs = options.killGraceMs ?? 10;
  const slots: Slot[] = Array.from({ length: size }, () => ({ worker: null, job: null }));
  const queue: Job[] = [];
  let nextId = 1;
  let started = 0;

  const finish = (job: Job, stopped: boolean, more = false) => {
    if (job.settled) return;
    job.settled = true;
    if (job.timer) clearTimeout(job.timer);
    job.resolve({ matches: job.matches, more, stopped, clippedLines: job.clippedLines });
  };

  const fail = (job: Job, error: unknown) => {
    if (job.settled) return;
    job.settled = true;
    if (job.timer) clearTimeout(job.timer);
    job.reject(error);
  };

  /** Stop the slot's worker (stuck, crashed or closing); a new one starts on demand. */
  const discard = (slot: Slot) => {
    const w = slot.worker;
    slot.worker = null;
    slot.job = null;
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
      if (msg.type === "error") {
        slot.job = null;
        fail(job, new PatternError(`Invalid regular expression: ${msg.message}`));
        dispatch();
        return;
      }
      job.matches.push(...msg.matches);
      job.clippedLines = Math.max(job.clippedLines, msg.clippedLines);
      if (msg.type === "done") {
        slot.job = null;
        finish(job, msg.stopped, msg.more);
        dispatch();
      }
    });
    const onDeath = (error: unknown) => {
      if (slot.worker !== worker) return;
      const job = slot.job;
      discard(slot);
      if (job) fail(job, error instanceof Error ? error : new Error(String(error)));
      dispatch();
    };
    worker.on("error", onDeath);
    worker.on("exit", (code) => onDeath(new Error(`grep worker exited with code ${code}`)));
    return worker;
  };

  const run = (slot: Slot, job: Job) => {
    slot.job = job;
    job.slot = slot;
    const { texts, source, flags, maxMatches, maxLineChars, deadline } = job.input;
    try {
      slot.worker ??= spawn(slot);
      slot.worker.postMessage({
        id: job.id,
        texts,
        source,
        flags,
        maxMatches,
        maxLineChars,
        deadline,
      } satisfies MatchJob & { id: number });
    } catch (error) {
      discard(slot);
      fail(job, error);
    }
  };

  function dispatch() {
    for (const slot of slots) {
      if (slot.job) continue;
      const job = queue.shift();
      if (!job) return;
      run(slot, job);
    }
  }

  const onDeadline = (job: Job) => {
    if (job.settled) return;
    if (job.slot) {
      // Still matching inside one line: cut the worker off, keep what it sent.
      discard(job.slot);
      finish(job, true);
      dispatch();
      return;
    }
    const at = queue.indexOf(job);
    if (at !== -1) queue.splice(at, 1);
    finish(job, true);
  };

  return {
    size,
    get started() {
      return started;
    },

    match(input) {
      if (input.texts.length === 0)
        return Promise.resolve({ matches: [], more: false, stopped: false, clippedLines: 0 });
      if (Date.now() >= input.deadline)
        return Promise.resolve({ matches: [], more: false, stopped: true, clippedLines: 0 });
      const idle = slots.find((s) => !s.job);
      if (!idle && queue.length >= maxQueue) return Promise.reject(new GrepBusyError());
      return new Promise<MatchResult>((resolve, reject) => {
        const job: Job = {
          id: nextId++,
          input,
          matches: [],
          clippedLines: 0,
          resolve,
          reject,
          timer: null,
          slot: null,
          settled: false,
        };
        job.timer = setTimeout(
          () => onDeadline(job),
          Math.max(0, input.deadline - Date.now()) + killGraceMs,
        );
        if (idle) run(idle, job);
        else queue.push(job);
      });
    },

    async close() {
      for (const job of queue.splice(0)) finish(job, true);
      await Promise.all(
        slots.map(async (slot) => {
          const job = slot.job;
          const w = slot.worker;
          discard(slot);
          if (job) finish(job, true);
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
 * One time budget for all the libraries of one grep call (N4). The clock starts when the
 * first library's chunks are ready to match, so turbopuffer's latency does not eat it;
 * every later library gets what is left.
 */
export interface GrepBudget {
  /** The absolute deadline (`Date.now()` based), started on first call. */
  deadline(): number;
}

export function createGrepBudget(ms: number): GrepBudget {
  let at: number | null = null;
  return {
    deadline() {
      at ??= Date.now() + ms;
      return at;
    },
  };
}
