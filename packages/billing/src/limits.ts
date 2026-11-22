import { and, asc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import {
  BILLING_DAYS_PER_MONTH,
  FREE_TIER,
  PAST_DUE_GRACE_DAYS,
  effectiveFrequency,
  formatBytes,
  type SyncFrequency,
} from "./units";
import {
  billingWindow,
  ceilingAllowanceBytes,
  closedDays,
  dailyUnits,
  remainingDays,
  type BillingWindow,
} from "./pricing";
import { freePoolLibraries } from "./free-allowance";

/**
 * What an organization may do, from its `subscriptions` row (D5, D6, D18). An
 * organization without a row, or without Stripe configured, is on the free plan.
 */
export type SubscriptionRow = typeof schema.subscriptions.$inferSelect;

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
/**
 * A database handle or an open transaction: the sync engine re-reads the limits inside a
 * transaction that holds the pool's storage lock (second security review N10).
 */
export type DbOrTx = Database | Tx;

export interface BillingState {
  /** The plan in force now. */
  plan: "free" | "paid";
  row: SubscriptionRow | null;
  /** Paid, but payment has failed for longer than the grace period: nothing syncs. */
  syncSuspended: boolean;
  /** When syncing stops if the failed payment is not fixed (past due only). */
  graceEndsAt: Date | null;
}

const GRACE_MS = PAST_DUE_GRACE_DAYS * 24 * 60 * 60_000;

export function isPaidRow(row: Pick<SubscriptionRow, "plan" | "state"> | null | undefined) {
  return row?.plan === "paid" && (row.state === "active" || row.state === "past_due");
}

export function billingStateFromRow(row: SubscriptionRow | null, now: Date): BillingState {
  const paid = isPaidRow(row);
  const graceEndsAt =
    paid && row?.state === "past_due" && row.pastDueSince
      ? new Date(row.pastDueSince.getTime() + GRACE_MS)
      : null;
  return {
    plan: paid ? "paid" : "free",
    row,
    syncSuspended: graceEndsAt !== null && graceEndsAt <= now,
    graceEndsAt,
  };
}

export async function loadBillingState(
  db: DbOrTx,
  organizationId: string,
  now: Date = new Date(),
): Promise<BillingState> {
  const [row] = await db
    .select()
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.organizationId, organizationId));
  return billingStateFromRow(row ?? null, now);
}

export async function isPaid(db: Database, organizationId: string): Promise<boolean> {
  return (await loadBillingState(db, organizationId)).plan === "paid";
}

/** The window a paid organization's projection uses: its Stripe period, else the calendar month. */
export function windowFor(row: SubscriptionRow | null, now: Date): BillingWindow {
  return billingWindow(
    now,
    row ? { start: row.currentPeriodStart, end: row.currentPeriodEnd } : null,
  );
}

/** Weighted GB-days of the days already closed in the window. */
export async function accruedUnits(
  db: DbOrTx,
  organizationId: string,
  window: BillingWindow,
  now: Date,
): Promise<number> {
  const { firstDay, lastDay } = closedDays(window, now);
  if (lastDay < firstDay) return 0;
  const U = schema.usageDays;
  const [row] = await db
    .select({ units: sql<string>`coalesce(sum(${U.weightedGbDays}), 0)::text` })
    .from(U)
    .where(and(eq(U.organizationId, organizationId), gte(U.day, firstDay), lte(U.day, lastDay)));
  return Number(row?.units ?? 0);
}

/**
 * Limits for one sync slice. Free: 100 MB and three libraries, shared by every free
 * organization the same person created (security review H2), daily sync. Paid: no size
 * limit except the monthly spending limit, turned into a byte allowance for this library;
 * nothing syncs once a failed payment is past its grace period.
 *
 * At `maxOrgBytes` a sync does not stop: the engine skips what does not fit, still applies
 * deletions and changes that do not grow, and the library ends `limit_reached` with
 * `capMessage(notAdded)`. `blocked` stops the sync before it starts.
 */
export interface OrgLimits {
  plan: "free" | "paid";
  /** Max total stored bytes (this library plus `otherLibrariesBytes`), or null. */
  maxOrgBytes: number | null;
  /** Stored bytes of the other libraries counted against the same limit. */
  otherLibrariesBytes: number;
  /**
   * User-facing message for a sync that left `notAdded` new or grown documents out because
   * of `maxOrgBytes` (the library ends `limit_reached`).
   */
  capMessage: (notAdded: number) => string;
  /** Null when this library may sync; otherwise why not. */
  blocked: string | null;
}

const notAdded = (n: number) => `${n} new or grown document${n === 1 ? "" : "s"}`;
const STILL_APPLIED =
  "Everything already indexed stays searchable, and deletions and changes that fit are still applied.";

export function freeCapMessage(notAddedCount: number, shared = false): string {
  return `The free plan's ${formatBytes(FREE_TIER.maxStoredBytes)} of indexed text is full ${shared ? "across the free organizations created by the same person" : "for your organization"}, so this sync did not add ${notAdded(notAddedCount)}. ${STILL_APPLIED} To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams, or upgrade to a paid plan. The next sync adds what fits.`;
}

export const SUSPENDED_MESSAGE = `Payment failed more than ${PAST_DUE_GRACE_DAYS} days ago, so libraries do not sync. Everything indexed stays searchable. Update the card in Billing to sync again.`;

export function ceilingMessage(ceilingCents: number, notAddedCount: number): string {
  return `Adding more to this library would take your organization over its monthly spending limit of $${(ceilingCents / 100).toFixed(2)}, so this sync did not add ${notAdded(notAddedCount)}. ${STILL_APPLIED} Raise the limit in Billing, or delete a library or narrow this one, to index the rest. The next sync adds what fits.`;
}

export async function loadOrgLimits(
  db: DbOrTx,
  organizationId: string,
  libraryId: string,
  now: Date = new Date(),
): Promise<OrgLimits> {
  const billing = await loadBillingState(db, organizationId, now);

  if (billing.plan === "free") {
    // The allowance is shared by every free organization the same person created, so
    // position and bytes are counted across that pool (security review H2).
    const pool = await freePoolLibraries(db, organizationId);
    const position = pool.findIndex((l) => l.id === libraryId);
    const shared = new Set(pool.map((l) => l.organizationId)).size > 1;
    const blocked =
      position >= FREE_TIER.maxLibraries
        ? `The free plan includes ${FREE_TIER.maxLibraries} libraries${shared ? " across the free organizations created by the same person" : ""}, and this is library number ${position + 1}. Upgrade, or delete a library, to sync it.`
        : null;
    return {
      plan: "free",
      maxOrgBytes: FREE_TIER.maxStoredBytes,
      otherLibrariesBytes: pool
        .filter((l) => l.id !== libraryId)
        .reduce((s, l) => s + l.storedBytes, 0),
      capMessage: (n) => freeCapMessage(n, shared),
      blocked,
    };
  }

  const L = schema.libraries;
  const libs = await db
    .select({ id: L.id, storedBytes: L.storedBytes, syncFrequency: L.syncFrequency })
    .from(L)
    .where(and(eq(L.organizationId, organizationId), isNull(L.deletionRequestedAt)))
    .orderBy(asc(L.createdAt), asc(L.id));
  const others = libs.filter((l) => l.id !== libraryId);
  const otherLibrariesBytes = others.reduce((s, l) => s + l.storedBytes, 0);

  const blocked = billing.syncSuspended ? SUSPENDED_MESSAGE : null;
  const ceiling = billing.row?.spendCeilingCents ?? null;
  if (ceiling == null) {
    return { plan: "paid", maxOrgBytes: null, otherLibrariesBytes, capMessage: () => "", blocked };
  }

  // Projected invoice for the period: closed days so far, plus every remaining day at
  // today's sizes. If the period ends before today closes, today belongs to the next
  // period, which starts empty.
  const window = windowFor(billing.row, now);
  let days = remainingDays(window, now);
  let accrued = 0;
  if (days === 0) days = BILLING_DAYS_PER_MONTH;
  else accrued = await accruedUnits(db, organizationId, window, now);
  const self = libs.find((l) => l.id === libraryId);
  const frequency: SyncFrequency = effectiveFrequency(true, self?.syncFrequency ?? "daily");
  const allowance = ceilingAllowanceBytes({
    ceilingCents: ceiling,
    accruedUnits: accrued,
    otherDailyUnits: others.reduce((s, l) => s + dailyUnits(l.storedBytes, l.syncFrequency), 0),
    remainingDays: days,
    frequency,
  });
  return {
    plan: "paid",
    maxOrgBytes: otherLibrariesBytes + allowance,
    otherLibrariesBytes,
    capMessage: (n) => ceilingMessage(ceiling, n),
    blocked,
  };
}
