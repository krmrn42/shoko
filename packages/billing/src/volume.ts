/**
 * One volume limit per team (D33, issue #374): the text a team stores, and the text it
 * updates in a period. Every text a sync embeds is an update except a first import:
 * - a document already indexed, written again (re-embedded) because it changed, counts whole;
 * - a new document (no manifest row) counts too, except the part of it that raises the
 *   scope's stored total above the highest it reached in the period (#393). That part is the
 *   first import. So a renamed or moved document (on GitHub its id is its path), one deleted
 *   and added back, or a library deleted and added back is an update, and what a scope embeds
 *   in a period is at most its highest stored total plus its updates limit. (The highest
 *   stored total counts text a failed batch embedded and did not store: paid for, its retry
 *   is an update. See `capToLimits` in the worker for the invariant.)
 * Deletions are not updates. Updates are our largest cost (`kb/billing-model.md`), and before
 * this nothing bounded them on a paid plan (#350).
 *
 * | Plan | Text stored | Updates a period | Period |
 * |---|---|---|---|
 * | Free | 100 MB over D6's per-person pool | 100 MB over the same pool | UTC calendar month |
 * | Team (#379) | 1 GB per organization | 1 GB per organization | the subscription's |
 * | Metered paid (D5) | the spending limit, as today | `METERED_UPDATES_RULE` | the subscription's |
 *
 * Past the updates limit a changed document keeps its indexed version, searchable, and
 * waits: the next full sync (at most a day, D14a) offers it again, and it goes in once the
 * period resets or the limit rises. The Free and metered limits are counted always and
 * enforced only once their switch is on (below): metered's is on since #350 (rule A), Free's
 * is not yet (#381); Team's applies as soon as #379 creates it.
 *
 * The count lives in `counters` (no migration), one row per scope and period: the scope is
 * the free pool (`free:` and `freePoolKey`) on Free, the organization on a paid plan. So does
 * the highest stored total of the period (`storedPeakCounter`).
 */
import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { schema } from "@shoko/db";
import { PAID_PLANS_ON_SALE } from "@shoko/config/paid-plans";
import { peekCounter } from "@shoko/db/counters";
import { BYTES_PER_GB, FREE_TIER, formatBytes } from "./units";
import { billingWindow, usageDay, type BillingWindow } from "./pricing";
import { freePoolKey, freePoolLibraries, type PoolLibrary } from "./free-allowance";
import type { BillingState, DbOrTx } from "./limits";

/** The plans the volume limit knows: today's two, and Team once #379 creates it. */
export type VolumePlan = "free" | "team" | "metered";

/** D33: Team's volume, stored and updated a period: 1 GB. */
export const TEAM_VOLUME_BYTES = 1 * BYTES_PER_GB;

/**
 * Metered paid (D5) until #379 replaces it; the owner's answer on #350, part 2, was A:
 * - `"larger-of-1gb-and-stored"` (A, decided 2026-12-06): the larger of 1 GB and the most text
 *   the organization stored in the period;
 * - `"1gb"` (B, not chosen): 1 GB whatever it stores.
 */
export type MeteredUpdatesRule = "larger-of-1gb-and-stored" | "1gb";

export interface VolumeSwitches {
  /**
   * Free's updates limit is enforced. Off: counted, never refused. Switched on only by the
   * PR that also states it in the terms, the pricing page and help (#381), and changes D6.
   */
  freeUpdatesEnforced: boolean;
  /**
   * Metered paid's updates limit is enforced. Off: counted, never refused. On since #350,
   * whose PR states it in the terms, the pricing page, help and Billing, and in D5 and N7; it
   * is what lets paid plans be on sale (`PAID_PLANS_ON_SALE`), so switching it off closes
   * Checkout in the same change.
   */
  meteredUpdatesEnforced: boolean;
  meteredUpdatesRule: MeteredUpdatesRule;
}

/** What production runs. Each switch is one line; see `VolumeSwitches`. */
export const VOLUME_SWITCHES: VolumeSwitches = {
  freeUpdatesEnforced: false,
  meteredUpdatesEnforced: true,
  meteredUpdatesRule: "larger-of-1gb-and-stored",
};

export interface VolumeAmounts {
  /** Most text stored, in bytes; null when the spending limit decides it (metered, D5). */
  storedBytes: number | null;
  /** Most text updated in a period, in bytes. */
  updatesBytes: number;
  /** False: updates are counted, never refused. */
  updatesEnforced: boolean;
}

/** The two limits of a plan (D33). `largestStoredBytes`: the most stored in the period. */
export function volumeAmounts(
  plan: VolumePlan,
  input: { largestStoredBytes: number },
  switches: VolumeSwitches = VOLUME_SWITCHES,
): VolumeAmounts {
  switch (plan) {
    case "free":
      return {
        storedBytes: FREE_TIER.maxStoredBytes,
        updatesBytes: FREE_TIER.maxStoredBytes,
        updatesEnforced: switches.freeUpdatesEnforced,
      };
    case "team":
      return {
        storedBytes: TEAM_VOLUME_BYTES,
        updatesBytes: TEAM_VOLUME_BYTES,
        updatesEnforced: true,
      };
    case "metered":
      return {
        storedBytes: null,
        updatesBytes:
          switches.meteredUpdatesRule === "1gb"
            ? TEAM_VOLUME_BYTES
            : Math.max(TEAM_VOLUME_BYTES, input.largestStoredBytes),
        updatesEnforced: switches.meteredUpdatesEnforced,
      };
  }
}

/** The volume plan of an organization's billing state. Team arrives with #379. */
export function volumePlan(billing: Pick<BillingState, "plan">): VolumePlan {
  return billing.plan === "paid" ? "metered" : "free";
}

/**
 * The updates period: the subscription's on a paid plan, the UTC calendar month on Free.
 *
 * Review of #417, L1: past the subscription's period end, before Stripe's renewal webhook
 * has written the next period, the next period has already begun at that end (Stripe's
 * periods are contiguous). It is counted from there, under the key the webhook's period will
 * have, so a late webhook never opens a second count; its end is estimated from the last
 * period's length until the webhook says. (`billingWindow` falls back to the calendar month
 * there, which is right for the bill but would restart the count.)
 */
export function updatesPeriod(
  billing: Pick<BillingState, "plan" | "row">,
  now: Date,
): BillingWindow {
  const row = billing.plan === "paid" ? billing.row : null;
  const start = row?.currentPeriodStart;
  const end = row?.currentPeriodEnd;
  if (start && end && start <= now && end <= now && end > start) {
    const length = end.getTime() - start.getTime();
    const passed = Math.floor((now.getTime() - end.getTime()) / length);
    const from = end.getTime() + passed * length;
    return { start: new Date(from), end: new Date(from + length) };
  }
  return billingWindow(now, row ? { start: start ?? null, end: end ?? null } : null);
}

export interface UpdatesCounter {
  /** `counters.key`: one row per scope and period. */
  key: string;
  /** Long enough that the row's window never restarts inside the period. */
  windowMs: number;
}

export function updatesCounter(scope: string, period: BillingWindow): UpdatesCounter {
  return {
    key: `volume-updates:${scope}:${period.start.toISOString()}`,
    windowMs: period.end.getTime() - period.start.getTime(),
  };
}

/**
 * #393: the highest stored total a scope reached in the period, kept as a `counters` row's
 * count beside the updates count. The engine raises it under the storage lock, so it starts
 * at the scope's stored total at the period's first check.
 */
export function storedPeakCounter(scope: string, period: BillingWindow): UpdatesCounter {
  return {
    key: `volume-stored-peak:${scope}:${period.start.toISOString()}`,
    windowMs: period.end.getTime() - period.start.getTime(),
  };
}

export interface VolumeLimits {
  plan: VolumePlan;
  stored: {
    /** Null: the spending limit decides (metered, D5). */
    limitBytes: number | null;
    usedBytes: number;
    /** Free: the pool holds more than one organization of the same person (D6). */
    shared: boolean;
  };
  updates: {
    limitBytes: number;
    usedBytes: number;
    /** False: counted, never refused (`VOLUME_SWITCHES`). */
    enforced: boolean;
    /** Metered under rule A: the limit rises with the most text stored in the period. */
    risesWithStored: boolean;
    /** Free: shared by the free organizations of the same person (D6), like `stored`. */
    shared: boolean;
    period: BillingWindow;
    counter: UpdatesCounter;
    /**
     * #393: the highest stored total recorded for the scope in the period (0 before its first
     * check). New text below it is an update; above it, a first import.
     */
    storedPeak: { recordedBytes: number; counter: UpdatesCounter };
  };
}

/** Bytes the organization's libraries store now (not being deleted). */
async function organizationStoredBytes(db: DbOrTx, organizationId: string): Promise<number> {
  const L = schema.libraries;
  const [row] = await db
    .select({ bytes: sql<string>`coalesce(sum(${L.storedBytes}), 0)::text` })
    .from(L)
    .where(and(eq(L.organizationId, organizationId), isNull(L.deletionRequestedAt)));
  return Number(row?.bytes ?? 0);
}

/** The most the organization stored on any day of the period so far (`usage_days`). */
async function peakStoredBytes(
  db: DbOrTx,
  organizationId: string,
  period: BillingWindow,
  now: Date,
): Promise<number> {
  const U = schema.usageDays;
  const [row] = await db
    .select({ bytes: sql<string>`coalesce(max(${U.storedBytes}), 0)::text` })
    .from(U)
    .where(
      and(
        eq(U.organizationId, organizationId),
        gte(U.day, usageDay(period.start)),
        lte(U.day, usageDay(now)),
      ),
    );
  return Number(row?.bytes ?? 0);
}

/**
 * `loadVolumeLimits` (limits.ts) for a billing state already read, with the free pool's
 * libraries (the engine's limit check needs them too, and runs under a lock: read them once).
 */
export async function resolveVolume(
  db: DbOrTx,
  organizationId: string,
  billing: BillingState,
  now: Date,
  switches: VolumeSwitches = VOLUME_SWITCHES,
): Promise<{ volume: VolumeLimits; pool: PoolLibrary[] | null }> {
  const plan = volumePlan(billing);
  const period = updatesPeriod(billing, now);
  let pool: PoolLibrary[] | null = null;
  let scope: string;
  let storedUsed: number;
  let shared = false;
  let largestStored: number;
  if (plan === "free") {
    // D6: the free allowance, and so its updates, belong to the person who created the
    // organization, shared by every free organization they created.
    pool = await freePoolLibraries(db, organizationId);
    // Its own namespace: a pool of one organization without a recorded creator is keyed
    // `org:<id>` too, and must not share a count with that organization's paid periods.
    scope = `free:${await freePoolKey(db, organizationId)}`;
    storedUsed = pool.reduce((s, l) => s + l.storedBytes, 0);
    shared = new Set(pool.map((l) => l.organizationId)).size > 1;
    largestStored = storedUsed;
  } else {
    scope = `org:${organizationId}`;
    storedUsed = await organizationStoredBytes(db, organizationId);
    largestStored = Math.max(storedUsed, await peakStoredBytes(db, organizationId, period, now));
  }
  const amounts = volumeAmounts(plan, { largestStoredBytes: largestStored }, switches);
  const counter = updatesCounter(scope, period);
  const { count } = await peekCounter(db, counter.key, counter.windowMs, now);
  const peakCounter = storedPeakCounter(scope, period);
  const peak = await peekCounter(db, peakCounter.key, peakCounter.windowMs, now);
  return {
    volume: {
      plan,
      stored: { limitBytes: amounts.storedBytes, usedBytes: storedUsed, shared },
      updates: {
        limitBytes: amounts.updatesBytes,
        usedBytes: count,
        enforced: amounts.updatesEnforced,
        risesWithStored:
          plan === "metered" && switches.meteredUpdatesRule === "larger-of-1gb-and-stored",
        shared,
        period,
        counter,
        storedPeak: { recordedBytes: peak.count, counter: peakCounter },
      },
    },
    pool,
  };
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** "1 January 2027": the day a period ends, in UTC. */
export function formatResetDay(at: Date): string {
  return at.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

const documents = (n: number) => `${n} document${n === 1 ? "" : "s"}`;

function whoseUpdates(volume: VolumeLimits): string {
  switch (volume.plan) {
    case "free":
      return "the free plan's";
    case "team":
      return "the Team plan's";
    case "metered":
      return "your paid plan's";
  }
}

/**
 * The sync's message when the updates limit held `held` documents back, for whoever opens the
 * library (an owner or a member). It says what this limit held back (named so, apart from
 * what the storage cap's paragraph beside it did not add), then what an update is (#393: also
 * new text that replaces text deleted in the period, such as renamed files or a library
 * deleted and added back), what stays searchable, and when the held documents go in: by
 * themselves after the reset, or sooner where there is a way and who can take it (on Free, an
 * owner: only owners change billing; only while paid plans are on sale, #350). It promises nothing about documents another limit left
 * out: the storage cap's message, beside it, says what that one needs.
 */
export function updatesHeldMessage(
  volume: VolumeLimits,
  held: number,
  onSale = PAID_PLANS_ON_SALE,
): string {
  const u = volume.updates;
  const reset = formatResetDay(u.period.end);
  const period = volume.plan === "free" ? "this month" : "this billing period";
  const shared = u.shared ? " across the free organizations created by the same person" : "";
  const rises = u.risesWithStored
    ? ` The limit is the larger of ${formatBytes(TEAM_VOLUME_BYTES)} and the most text your organization stored ${period}.`
    : "";
  // #350: no upgrade is offered while paid plans are not on sale.
  const sooner =
    volume.plan === "free"
      ? onSale
        ? ", or sooner once an owner upgrades in Settings, Billing"
        : ""
      : u.risesWithStored
        ? ", or sooner once the limit rises with the text your organization stores"
        : "";
  return `The updates limit held back ${documents(held)}: ${whoseUpdates(volume)} updates are used up, ${formatBytes(u.usedBytes)} of ${formatBytes(u.limitBytes)} so far ${period}${shared}.${rises} Updates are changed documents, and new text that replaces text deleted ${period}, such as renamed or moved files or a library deleted and added back. Of the documents held back, changed ones stay searchable as they were; the others are not searchable yet. Deletions are applied. The documents held back go in by themselves within a day after the limit resets on ${reset}${sooner}.`;
}
