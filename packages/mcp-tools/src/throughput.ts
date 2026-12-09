/**
 * Agent throughput per team (issue #376, D33: "Free throughput is limited at N operations a
 * day per team"). Past N, the team's calls are paced, never refused for the day.
 *
 * - **An operation** is a tool call that reaches its handler, successful or not: after the
 *   per-second buckets and the grep limit (`server.ts`), which stay as burst protection.
 * - **The count** is per organization per UTC day in Postgres (`counters`, key
 *   `tool-calls:<day>:<organization>`), so every mcp instance shares it.
 * - **N** is the plan's (`plan_limits.daily_operations`): a setting changed by updating a row,
 *   never by a deploy of code. Unset (null, or no row for the plan) means no daily limit:
 *   the count is then written without being waited for, and nothing else changes. Each
 *   instance reads an organization's plan at most once a minute.
 * - **Past N**, the team's calls are paced to `plan_limits.paced_operations_per_minute` per
 *   UTC minute, all its agents and people together (`tool-pace:<minute>:<organization>`,
 *   shared by every instance). A call within the pace runs and its result ends with a note;
 *   a call above it does not run and is answered at once with the note and the seconds to
 *   the next minute (at most 60). No request is held open: one team's waiting calls would
 *   take the service from every other team. A call that did not run is not counted.
 * - **Postgres failing** never fails or holds a call: it runs as if N were unset, and the
 *   failure is reported.
 */
import { sql } from "drizzle-orm";
import type { Database } from "@shoko/db";
import { consumeCounter, refundCounter } from "@shoko/db/counters";

/** The longest a paced call is told to wait: the rest of the UTC minute. */
export const PACED_MAX_WAIT_SECONDS = 60;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Longer than the window's key lasts, so a key's window never restarts; the next has its own. */
const DAY_WINDOW_MS = DAY_MS + 2 * 60 * MINUTE_MS;
const PACE_WINDOW_MS = 2 * MINUTE_MS;
/** How long an instance keeps an organization's plan before reading it again. */
const PLAN_CACHE_MS = MINUTE_MS;
/** Plans kept per instance; past it the cache starts again (each entry is re-read in a minute anyway). */
const PLAN_CACHE_MAX = 10_000;
/** The day's count is never refused, only read. */
const UNBOUNDED = Number.MAX_SAFE_INTEGER;

interface PlanThroughput {
  /** N; null: no daily limit. */
  dailyOperations: number | null;
  pacedPerMinute: number;
}

const NO_LIMIT: PlanThroughput = { dailyOperations: null, pacedPerMinute: 0 };

export type Admission =
  /** Run the tool; `note`, when set, goes at the end of its result. */
  | { run: true; note: string | null }
  /** Do not run it: answer with `message`. */
  | { run: false; message: string };

const RUN: Admission = { run: true, note: null };

/** Paced calls since the last report: those that ran with the note, and those told to wait. */
export interface PacedCalls {
  ran: number;
  waited: number;
}

export interface ThroughputOptions {
  now?: () => number;
  /** A failed read or write in Postgres (the call ran anyway). */
  onError?: (error: unknown) => void;
  /**
   * Called with the paced calls counted since the last call: at the first paced call, then at
   * the first one a minute or more after the last call. Counts only, no organization.
   */
  onPaced?: (paced: PacedCalls) => void;
}

export interface ThroughputLimiter {
  /** Count one operation of `organizationId` and say whether and how it runs. Never throws. */
  admit(db: Database, organizationId: string): Promise<Admission>;
}

/**
 * The plan in force and its throughput, in one statement. The plan is `isPaidRow`'s
 * (`@shoko/billing`): paid while a paid subscription is active or past due, free otherwise
 * and without a subscription. A new plan (Team, #379) adds its row to `plan_limits` and its
 * rule here; apps/mcp/test/throughput.test.ts checks this agrees with `isPaidRow`.
 */
async function readPlan(db: Database, organizationId: string): Promise<PlanThroughput> {
  const { rows } = await db.execute<{
    daily_operations: number | null;
    paced_operations_per_minute: number;
  }>(sql`
    SELECT daily_operations, paced_operations_per_minute
      FROM plan_limits
     WHERE plan = COALESCE(
             (SELECT s.plan FROM subscriptions s
               WHERE s.organization_id = ${organizationId}
                 AND s.plan = 'paid' AND s.state IN ('active', 'past_due')),
             'free'::plan)`);
  const row = rows[0];
  if (!row || row.daily_operations === null) return NO_LIMIT;
  return {
    dailyOperations: Number(row.daily_operations),
    pacedPerMinute: Number(row.paced_operations_per_minute),
  };
}

const fmt = (n: number) => n.toLocaleString("en-US");

/** "14 h", "1 h 1 min", "45 min": the time to `end`, rounded up to the minute. */
function timeLeft(from: number, end: number): string {
  const minutes = Math.max(1, Math.ceil((end - from) / MINUTE_MS));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

/** Agent-facing (shoko-docs): what happened, until when, and what to do. */
function pacedNote(plan: PlanThroughput, at: number): string {
  const nextDay = Math.floor(at / DAY_MS) * DAY_MS + DAY_MS;
  return `Shoko: your team has passed its daily throughput of ${fmt(plan.dailyOperations!)} operations (tool calls), so its calls are slowed to ${fmt(plan.pacedPerMinute)} a minute until 00:00 UTC, in ${timeLeft(at, nextDay)}.`;
}

/** One per process: the plan cache and the report clock are this instance's. */
export function createThroughputLimiter(options: ThroughputOptions = {}): ThroughputLimiter {
  const now = options.now ?? Date.now;
  const report = (error: unknown) => options.onError?.(error);
  const plans = new Map<string, { plan: PlanThroughput; until: number }>();

  let paced: PacedCalls = { ran: 0, waited: 0 };
  let reportedAt = -Infinity;
  const countPaced = (outcome: keyof PacedCalls) => {
    paced[outcome]++;
    const t = now();
    if (options.onPaced && t - reportedAt >= MINUTE_MS) {
      const counts = paced;
      paced = { ran: 0, waited: 0 };
      reportedAt = t;
      options.onPaced(counts);
    }
  };

  async function planOf(db: Database, organizationId: string, at: number) {
    const cached = plans.get(organizationId);
    if (cached && cached.until > at) return cached.plan;
    try {
      const plan = await readPlan(db, organizationId);
      if (plans.size >= PLAN_CACHE_MAX) plans.clear();
      plans.set(organizationId, { plan, until: at + PLAN_CACHE_MS });
      return plan;
    } catch (error) {
      report(error);
      return NO_LIMIT;
    }
  }

  return {
    async admit(db, organizationId) {
      const at = now();
      const plan = await planOf(db, organizationId, at);
      const iso = new Date(at).toISOString();
      const day = {
        key: `tool-calls:${iso.slice(0, 10)}:${organizationId}`,
        windowMs: DAY_WINDOW_MS,
      };
      const count = () =>
        consumeCounter(db, { ...day, max: UNBOUNDED, now: new Date(at) }).catch(
          (error: unknown) => {
            report(error);
            return null;
          },
        );

      if (plan.dailyOperations === null) {
        // Nothing depends on the count: never wait for it.
        void count();
        return RUN;
      }
      const taken = await count();
      if (!taken || taken.count <= plan.dailyOperations) return RUN;

      const note = pacedNote(plan, at);
      const pace = await consumeCounter(db, {
        key: `tool-pace:${iso.slice(0, 16)}:${organizationId}`,
        windowMs: PACE_WINDOW_MS,
        max: plan.pacedPerMinute,
        now: new Date(at),
      }).catch((error: unknown) => {
        report(error);
        return null;
      });
      if (!pace || pace.allowed) {
        countPaced("ran");
        return {
          run: true,
          note: `${note} The result above is complete. Make fewer, more targeted calls; if the slowdown blocks your task, tell your user.`,
        };
      }
      // It does not run, so it is not an operation.
      await refundCounter(db, { ...day, resetAt: taken.resetAt }).catch(report);
      countPaced("waited");
      const wait = Math.ceil((Math.floor(at / MINUTE_MS) * MINUTE_MS + MINUTE_MS - at) / 1000);
      return {
        run: false,
        message: `${note} This call did not run: retry it in ${Math.min(Math.max(wait, 1), PACED_MAX_WAIT_SECONDS)} s.`,
      };
    },
  };
}
