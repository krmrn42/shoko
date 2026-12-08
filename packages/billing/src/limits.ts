import { and, asc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { PAID_PLANS_ON_SALE } from "@shoko/config/paid-plans";
import {
  BILLING_DAYS_PER_MONTH,
  FREE_TIER,
  MAX_BILLING_THRESHOLD_CENTS,
  MAX_SPEND_CEILING_CENTS,
  NONPAYMENT_DELETE_DAYS,
  NONPAYMENT_HIDE_DAYS,
  NONPAYMENT_MIN_NOTICE_DAYS,
  PAST_DUE_GRACE_DAYS,
  SPEND_CEILING_TIERS,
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
import {
  resolveVolume,
  updatesHeldMessage,
  VOLUME_SWITCHES,
  type VolumeLimits,
  type VolumeSwitches,
} from "./volume";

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
  /**
   * N7: the non-payment steps. Past due: what happens if Stripe ends the subscription
   * unpaid (`ended` false). Ended for non-payment: the steps in force (`ended` true).
   */
  nonPayment: NonPaymentSchedule | null;
}

export interface NonPaymentSchedule {
  ended: boolean;
  /** Libraries over the free allowance stop being searchable. */
  hideAt: Date;
  /** ... and are deleted. */
  deleteAt: Date;
}

const DAY_MS = 24 * 60 * 60_000;
const later = (a: Date, b: Date) => (a > b ? a : b);

/**
 * Security review N7. After a paid plan ends for non-payment, libraries over the free
 * allowance stop being searchable 14 days after the first failed payment and are deleted
 * after 30, but never before the plan ended, and deletion never less than 7 days after it
 * (the owners are emailed when it ends). While payment is only failing, the same dates are
 * what the dashboard warns about.
 */
export function nonPaymentSchedule(
  row: Pick<
    SubscriptionRow,
    "plan" | "state" | "pastDueSince" | "paymentFailedAt" | "endedForNonpaymentAt"
  > | null,
): NonPaymentSchedule | null {
  if (!row) return null;
  if (row.endedForNonpaymentAt && row.plan === "free") {
    const ended = row.endedForNonpaymentAt;
    const base = row.paymentFailedAt ?? ended;
    return {
      ended: true,
      hideAt: later(new Date(base.getTime() + NONPAYMENT_HIDE_DAYS * DAY_MS), ended),
      deleteAt: later(
        new Date(base.getTime() + NONPAYMENT_DELETE_DAYS * DAY_MS),
        new Date(ended.getTime() + NONPAYMENT_MIN_NOTICE_DAYS * DAY_MS),
      ),
    };
  }
  const failed = row.paymentFailedAt ?? row.pastDueSince;
  if (isPaidRow(row) && row.state === "past_due" && failed) {
    return {
      ended: false,
      hideAt: new Date(failed.getTime() + NONPAYMENT_HIDE_DAYS * DAY_MS),
      deleteAt: new Date(failed.getTime() + NONPAYMENT_DELETE_DAYS * DAY_MS),
    };
  }
  return null;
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
    nonPayment: nonPaymentSchedule(row),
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

// ---------------------------------------------------------------------------
// Spending-limit tiers (security review N7)
// ---------------------------------------------------------------------------

type Selectable = Pick<Database, "select">;

/**
 * Invoices that collected usage the organization has paid in full (`billing_paid_invoices`),
 * counting only those paid after its last ending for non-payment
 * (`subscriptions.credit_history_since`, security review F5): a defaulted organization
 * starts again from the first tier.
 */
export async function countPaidUsageInvoices(
  db: Selectable,
  organizationId: string,
): Promise<number> {
  const P = schema.billingPaidInvoices;
  const S = schema.subscriptions;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(P)
    .leftJoin(S, eq(S.organizationId, P.organizationId))
    .where(
      and(
        eq(P.organizationId, organizationId),
        sql`(${S.creditHistorySince} IS NULL OR ${P.paidAt} > ${S.creditHistorySince})`,
      ),
    );
  return row?.n ?? 0;
}

export interface CeilingTier {
  /** Paid invoices that collected usage so far. */
  paidInvoices: number;
  /** The highest limit that may be in force now, in cents. */
  maxCents: number;
  /** The next tier, or null at the top. */
  next: { paidInvoices: number; maxCents: number } | null;
  /**
   * F5: a payment is failing, so the first tier applies whatever the history, and nothing
   * raises it until the subscription is active again.
   */
  pastDue?: boolean;
}

/**
 * The tier in force for an organization (N7, F5): by its paid usage invoices, but the first
 * tier while its subscription is past due.
 */
export async function creditTier(
  db: Selectable,
  organizationId: string,
  row: Pick<SubscriptionRow, "plan" | "state"> | null,
): Promise<CeilingTier> {
  const paidInvoices = await countPaidUsageInvoices(db, organizationId);
  if (isPaidRow(row) && row!.state === "past_due") {
    return { ...ceilingTier(0), paidInvoices, pastDue: true };
  }
  return ceilingTier(paidInvoices);
}

export function ceilingTier(paidInvoices: number): CeilingTier {
  let current: (typeof SPEND_CEILING_TIERS)[number] = SPEND_CEILING_TIERS[0];
  let next: (typeof SPEND_CEILING_TIERS)[number] | null = null;
  for (const tier of SPEND_CEILING_TIERS) {
    if (paidInvoices >= tier.paidInvoices) current = tier;
    else {
      next = tier;
      break;
    }
  }
  return {
    paidInvoices,
    maxCents: current.maxCents,
    next: next ? { paidInvoices: next.paidInvoices, maxCents: next.maxCents } : null,
  };
}

/**
 * The spending limit in force: the owner's (none set counts as the maximum), but never
 * above the tier the organization's payment history allows.
 */
export function effectiveCeilingCents(
  ownerCents: number | null,
  tier: number | CeilingTier,
): number {
  const maxCents = typeof tier === "number" ? ceilingTier(tier).maxCents : tier.maxCents;
  return Math.min(ownerCents ?? MAX_SPEND_CEILING_CENTS, maxCents);
}

/** The Stripe billing threshold for an organization with this payment history (N7). */
export function billingThresholdCents(paidInvoices: number): number {
  return Math.min(ceilingTier(paidInvoices).maxCents, MAX_BILLING_THRESHOLD_CENTS);
}

/** "until the first monthly invoice is paid" / "until 3 monthly invoices are paid". */
export function tierCondition(tier: CeilingTier): string | null {
  if (tier.pastDue) return "while a payment is failing";
  if (!tier.next) return null;
  return tier.next.paidInvoices === 1
    ? "until the first monthly invoice is paid"
    : `until ${tier.next.paidInvoices} monthly invoices are paid`;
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
  /**
   * D33, #374: the organization's two volume limits and their use. The engine takes each
   * changed document's bytes from `volume.updates` under the same lock as the storage cap.
   */
  volume: VolumeLimits;
  /** The sync's message for `held` changed documents the updates limit held back. */
  updatesMessage: (held: number) => string;
}

/**
 * An organization's two volume limits and their use (D33, #374): the one rule the worker's
 * sync (through `loadOrgLimits`) and the dashboard both read.
 */
export async function loadVolumeLimits(
  db: DbOrTx,
  organizationId: string,
  now: Date = new Date(),
  switches: VolumeSwitches = VOLUME_SWITCHES,
): Promise<VolumeLimits> {
  const billing = await loadBillingState(db, organizationId, now);
  return (await resolveVolume(db, organizationId, billing, now, switches)).volume;
}

const notAdded = (n: number) => `${n} new or grown document${n === 1 ? "" : "s"}`;
const STILL_APPLIED =
  "Everything already indexed stays searchable, and deletions and changes that fit are still applied.";

/** What a free sync says at the size cap. It offers the upgrade only while paid plans are on sale (#350). */
export function freeCapMessage(
  notAddedCount: number,
  shared = false,
  onSale = PAID_PLANS_ON_SALE,
): string {
  return `The free plan's ${formatBytes(FREE_TIER.maxStoredBytes)} of indexed text is full ${shared ? "across the free organizations created by the same person" : "for your organization"}, so this sync did not add ${notAdded(notAddedCount)}. ${STILL_APPLIED} To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams${onSale ? ", or upgrade to a paid plan" : ""}. The next sync adds what fits.`;
}

export const WITHHELD_MESSAGE =
  "The paid plan ended because payment failed, and this library is over the free plan, so it is not searchable and does not sync. Upgrade again in Settings, Billing to keep it, before it is deleted.";

export const SUSPENDED_MESSAGE = `Payment failed more than ${PAST_DUE_GRACE_DAYS} days ago, so libraries do not sync. Everything indexed stays searchable. Update the card in Settings, Billing to sync again.`;

/**
 * Words every spending-limit message of a sync carries: the Billing page and the budget
 * alert (issue #277) find libraries held back by the limit by them.
 */
export const SPENDING_LIMIT_MARK = "monthly spending limit";

/**
 * The words that name one limit in a sync's message: "monthly spending limit of $50.00".
 * The budget alert counts a library held back only under the limit in force now.
 */
export function spendingLimitPhrase(ceilingCents: number): string {
  return `${SPENDING_LIMIT_MARK} of $${(ceilingCents / 100).toFixed(2)}`;
}

export function ceilingMessage(
  ceilingCents: number,
  notAddedCount: number,
  tierLimited: CeilingTier | null = null,
): string {
  const condition = tierLimited ? tierCondition(tierLimited) : null;
  const raise = tierLimited?.pastDue
    ? `The limit is at most $${(ceilingCents / 100).toFixed(0)} while a payment is failing; update the card in Settings, Billing to restore it.`
    : condition
      ? `A new paid organization's limit is at most $${(ceilingCents / 100).toFixed(0)} ${condition}; then it can be raised in Settings, Billing. Until then, delete a library or narrow this one to index the rest.`
      : "Raise the limit in Settings, Billing, or delete a library or narrow this one, to index the rest.";
  return `Adding more to this library would take your organization over its ${spendingLimitPhrase(ceilingCents)}, so this sync did not add ${notAdded(notAddedCount)}. ${STILL_APPLIED} ${raise} The next sync adds what fits.`;
}

export async function loadOrgLimits(
  db: DbOrTx,
  organizationId: string,
  libraryId: string,
  now: Date = new Date(),
  switches: VolumeSwitches = VOLUME_SWITCHES,
): Promise<OrgLimits> {
  const billing = await loadBillingState(db, organizationId, now);
  const resolved = await resolveVolume(db, organizationId, billing, now, switches);
  const { volume } = resolved;
  const updatesMessage = (held: number) => updatesHeldMessage(volume, held);

  if (billing.plan === "free") {
    // The allowance is shared by every free organization the same person created, so
    // position and bytes are counted across that pool (security review H2).
    const pool = resolved.pool!;
    const position = pool.findIndex((l) => l.id === libraryId);
    const shared = new Set(pool.map((l) => l.organizationId)).size > 1;
    // N7: a library withheld after a non-payment ending does not sync either.
    const [self] = await db
      .select({ withheld: schema.libraries.withheldForNonpaymentAt })
      .from(schema.libraries)
      .where(eq(schema.libraries.id, libraryId));
    const blocked = self?.withheld
      ? WITHHELD_MESSAGE
      : position >= FREE_TIER.maxLibraries
        ? `The free plan includes ${FREE_TIER.maxLibraries} libraries${shared ? " across the free organizations created by the same person" : ""}, and this is library number ${position + 1}. Upgrade, or delete a library, to sync it.`
        : null;
    return {
      plan: "free",
      maxOrgBytes: volume.stored.limitBytes,
      otherLibrariesBytes: pool
        .filter((l) => l.id !== libraryId)
        .reduce((s, l) => s + l.storedBytes, 0),
      capMessage: (n) => freeCapMessage(n, shared),
      blocked,
      volume,
      updatesMessage,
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
  // N7: the owner's limit, but never above what the payment history allows (F5: the first
  // tier while a payment is failing).
  const tier = await creditTier(db, organizationId, billing.row);
  const ownerCeiling = billing.row?.spendCeilingCents ?? null;
  const ceiling = effectiveCeilingCents(ownerCeiling, tier);
  const tierLimited = ceiling < (ownerCeiling ?? MAX_SPEND_CEILING_CENTS) ? tier : null;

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
    capMessage: (n) => ceilingMessage(ceiling, n, tierLimited),
    blocked,
    volume,
    updatesMessage,
  };
}
