import { and, asc, eq, gte, lte, ne, sql } from "drizzle-orm";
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

/**
 * What an organization may do, from its `subscriptions` row (D5, D6, D18). An
 * organization without a row, or without Stripe configured, is on the free plan.
 */
export type SubscriptionRow = typeof schema.subscriptions.$inferSelect;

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
  db: Database,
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
  db: Database,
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
 * Limits for one sync slice. Free: 100 MB, three libraries, daily sync. Paid: no size
 * limit except the monthly spending limit, turned into a byte allowance for this library.
 */
export interface OrgLimits {
  plan: "free" | "paid";
  /** Max total stored bytes for the organization if this library grows, or null. */
  maxOrgBytes: number | null;
  /** Stored bytes of the organization's other libraries. */
  otherLibrariesBytes: number;
  /** User-facing reason when `maxOrgBytes` is hit. */
  capMessage: string;
  /** Null when this library may sync; otherwise why not. */
  blocked: string | null;
}

export const FREE_CAP_MESSAGE = `Your organization reached the free plan's ${formatBytes(FREE_TIER.maxStoredBytes)} of indexed text. Shoko indexed what fit and stopped. Upgrade, or remove libraries, to index the rest.`;

export const FREE_OVER_LIMIT_MESSAGE = `Your organization has more than the free plan's ${formatBytes(FREE_TIER.maxStoredBytes)} indexed, so its libraries do not sync. Everything indexed stays searchable. Upgrade, or delete libraries until the total is under ${formatBytes(FREE_TIER.maxStoredBytes)}, to sync again.`;

export const SUSPENDED_MESSAGE = `Payment failed more than ${PAST_DUE_GRACE_DAYS} days ago, so libraries do not sync. Everything indexed stays searchable. Update the card in Billing to sync again.`;

export function ceilingMessage(ceilingCents: number): string {
  return `This library would take your organization over its monthly spending limit of $${(ceilingCents / 100).toFixed(2)}. Shoko indexed what fit and stopped. Raise the limit in Billing to index the rest.`;
}

export async function loadOrgLimits(
  db: Database,
  organizationId: string,
  libraryId: string,
  now: Date = new Date(),
): Promise<OrgLimits> {
  const billing = await loadBillingState(db, organizationId, now);
  const L = schema.libraries;
  const libs = await db
    .select({ id: L.id, storedBytes: L.storedBytes, syncFrequency: L.syncFrequency })
    .from(L)
    .where(and(eq(L.organizationId, organizationId), ne(L.status, "deleting")))
    .orderBy(asc(L.createdAt), asc(L.id));
  const others = libs.filter((l) => l.id !== libraryId);
  const otherLibrariesBytes = others.reduce((s, l) => s + l.storedBytes, 0);
  const totalBytes = libs.reduce((s, l) => s + l.storedBytes, 0);

  if (billing.plan === "free") {
    const position = libs.findIndex((l) => l.id === libraryId);
    const blocked =
      position >= FREE_TIER.maxLibraries
        ? `The free plan includes ${FREE_TIER.maxLibraries} libraries, and this is library number ${position + 1}. Upgrade, or delete a library, to sync it.`
        : totalBytes > FREE_TIER.maxStoredBytes
          ? FREE_OVER_LIMIT_MESSAGE
          : null;
    return {
      plan: "free",
      maxOrgBytes: FREE_TIER.maxStoredBytes,
      otherLibrariesBytes,
      capMessage: FREE_CAP_MESSAGE,
      blocked,
    };
  }

  const blocked = billing.syncSuspended ? SUSPENDED_MESSAGE : null;
  const ceiling = billing.row?.spendCeilingCents ?? null;
  if (ceiling == null) {
    return { plan: "paid", maxOrgBytes: null, otherLibrariesBytes, capMessage: "", blocked };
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
    capMessage: ceilingMessage(ceiling),
    blocked,
  };
}
