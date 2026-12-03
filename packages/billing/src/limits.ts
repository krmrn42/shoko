import { and, asc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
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
  frequencyWeight,
  billableBytes,
  type SyncFrequency,
} from "./units";
import {
  billingWindow,
  closedDays,
  dailyUnits,
  holdAllowanceBytes,
  holdEmbedBytes,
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

/**
 * Issue #201 and security review N7: whether the spending limit stops growth. On the paid
 * plan the limit is a budget that alerts and does not block (the owner's decision of
 * 2026-12-01), except while the first tier holds: until the organization has paid one
 * invoice that charged for usage, and while a payment is failing (F5). That hold is what
 * bounds what a new organization's card can run up before it is first charged for usage.
 */
export function limitStopsGrowth(tier: CeilingTier): boolean {
  return tier.pastDue === true || tier.paidInvoices < SPEND_CEILING_TIERS[1].paidInvoices;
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
 * limit (#201); only while the N7 hold is in force (`limitStopsGrowth`) is the monthly
 * spending limit turned into a byte allowance for this library. Nothing syncs once a failed
 * payment is past its grace period.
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
  /** Under the N7 hold only: the period's budget of embedded bytes (`EmbedBudget`). */
  embedBudget?: EmbedBudget | null;
}

const notAdded = (n: number) => `${n} new or grown document${n === 1 ? "" : "s"}`;
const STILL_APPLIED =
  "Everything already indexed stays searchable, and deletions and changes that fit are still applied.";

export function freeCapMessage(notAddedCount: number, shared = false): string {
  return `The free plan's ${formatBytes(FREE_TIER.maxStoredBytes)} of indexed text is full ${shared ? "across the free organizations created by the same person" : "for your organization"}, so this sync did not add ${notAdded(notAddedCount)}. ${STILL_APPLIED} To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams, or upgrade to a paid plan. The next sync adds what fits.`;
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

/**
 * The sync's message when the N7 hold left content out (#201). The limit stops growth only
 * until the first invoice that charged for usage is paid, and while a payment is failing;
 * `tier` is the one in force (`creditTier`).
 */
export function ceilingMessage(
  ceilingCents: number,
  notAddedCount: number,
  tier: CeilingTier = ceilingTier(0),
): string {
  const max = `$${(tier.maxCents / 100).toFixed(0)}`;
  const hold = tier.pastDue
    ? `While a payment is failing, the limit is at most ${max} and stops growth; update the card in Settings, Billing to end that.`
    : `Until its first monthly invoice is paid, a new paid organization's limit is at most ${max} and stops growth; after that, content past the limit is indexed and billed. ${
        ceilingCents < tier.maxCents
          ? "Until then, raise the limit in Settings, Billing, or delete a library or narrow this one, to index the rest."
          : "Until then, delete a library or narrow this one to index the rest."
      }`;
  const docs = `${notAddedCount} new or changed document${notAddedCount === 1 ? "" : "s"}`;
  return `Adding more to this library would take your organization over its ${spendingLimitPhrase(ceilingCents)}, this period or in 30 days at today's size, or past the ${formatBytes(holdEmbedBytes(ceilingCents))} of text it may send for indexing in a period (changed documents, titles and paths included), so this sync did not add ${docs}. ${STILL_APPLIED} ${hold} The next sync adds what fits.`;
}

/**
 * A per-period budget of what the embedding model is sent for one organization, in UTF-8
 * bytes of the texts it is sent (`LibraryIndex.embeddingBytes`: every chunk with its title,
 * path and overlap), new, grown and changed documents alike. The engine takes each batch's
 * cost from it under the organization's storage lock (`lockStorage`) before embedding, and
 * leaves out what does not fit. Under the N7 hold it is `holdEmbedBytes(limit)` (review of
 * #345); it is built so a budget past the hold (#350) is another `maxBytes` and `scope`.
 */
export interface EmbedBudget {
  key: string;
  maxBytes: number;
  /** Longer than the period, so the counter's window never restarts inside it. */
  windowMs: number;
}

/**
 * The Stripe period a budget is counted in. Past the period's end, before the renewal's
 * webhook brings the next one, the next period starts where this one ended (as Stripe's
 * does), so the budget is never keyed by a calendar month in between.
 */
export function embedBudgetPeriod(
  row: Pick<SubscriptionRow, "currentPeriodStart" | "currentPeriodEnd"> | null,
  now: Date,
): BillingWindow {
  const start = row?.currentPeriodStart;
  const end = row?.currentPeriodEnd;
  if (!start || !end || end <= start) return windowFor(null, now);
  if (now < end) return { start, end };
  return { start: end, end: new Date(end.getTime() + (end.getTime() - start.getTime())) };
}

export function embedBudget(
  scope: string,
  organizationId: string,
  period: BillingWindow,
  maxBytes: number,
): EmbedBudget {
  return {
    key: `${scope}:${organizationId}:${period.start.toISOString()}`,
    maxBytes,
    windowMs: period.end.getTime() - period.start.getTime() + 24 * 60 * 60_000,
  };
}

/** The N7 hold's budget: `holdEmbedBytes(limit)` a period. */
export function holdEmbedBudget(
  organizationId: string,
  period: BillingWindow,
  ceilingCents: number,
): EmbedBudget {
  return embedBudget("hold-embed", organizationId, period, holdEmbedBytes(ceilingCents));
}

/** The storage lock's key for a paid organization (a free pool's is `freePoolKey`). */
export function paidStorageKey(organizationId: string): string {
  return `org:${organizationId}`;
}

/**
 * The lock under which an organization's (or free pool's) stored bytes, its embedding
 * budget and its libraries' frequencies are decided (second security review N10): held
 * until the transaction ends.
 */
export async function lockStorage(tx: DbOrTx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`storage:${key}`}))`);
}

export async function loadOrgLimits(
  db: DbOrTx,
  organizationId: string,
  libraryId: string,
  now: Date = new Date(),
  /** A sync frequency to judge this library at instead of its own (a change being asked). */
  frequencyOverride?: SyncFrequency,
): Promise<OrgLimits> {
  const billing = await loadBillingState(db, organizationId, now);

  if (billing.plan === "free") {
    // The allowance is shared by every free organization the same person created, so
    // position and bytes are counted across that pool (security review H2).
    const pool = await freePoolLibraries(db, organizationId);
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
  // N7: the owner's limit, but never above what the payment history allows (F5: the first
  // tier while a payment is failing).
  const tier = await creditTier(db, organizationId, billing.row);
  const ceiling = effectiveCeilingCents(billing.row?.spendCeilingCents ?? null, tier);
  const capMessage = (n: number) => ceilingMessage(ceiling, n, tier);
  // #201: past the hold the limit is a budget that alerts (the email, Billing), not a stop.
  if (!limitStopsGrowth(tier)) {
    return { plan: "paid", maxOrgBytes: null, otherLibrariesBytes, capMessage, blocked };
  }

  // The hold: this period's projected invoice (closed days so far, plus every remaining day
  // at today's sizes) and a 30-day period at today's sizes must both stay within the limit,
  // so growth late in a period is not billed in full in the next one (#201). If the period
  // ends before today closes, today belongs to the next period, which starts empty.
  const window = windowFor(billing.row, now);
  let days = remainingDays(window, now);
  let accrued = 0;
  if (days === 0) days = BILLING_DAYS_PER_MONTH;
  else accrued = await accruedUnits(db, organizationId, window, now);
  const self = libs.find((l) => l.id === libraryId);
  const frequency: SyncFrequency = effectiveFrequency(
    true,
    frequencyOverride ?? self?.syncFrequency ?? "daily",
  );
  const allowance = holdAllowanceBytes({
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
    capMessage,
    blocked,
    embedBudget: holdEmbedBudget(organizationId, embedBudgetPeriod(billing.row, now), ceiling),
  };
}

const FREQUENCY_WORDS: Record<SyncFrequency, string> = {
  daily: "daily",
  hourly: "hourly",
  live: "every 5 minutes",
};

/**
 * Why a more frequent sync is refused under the N7 hold (`holdRefusesFrequency`), naming
 * the frequency the library keeps (journey-tester G1 on #345); `null` for a new library,
 * which can still be added with a daily sync.
 */
export function frequencyHeldMessage(kept: SyncFrequency | null): string {
  const what = kept ? "Syncing this library more often" : "Adding a library with this sync";
  const instead = kept ? `keep it syncing ${FREQUENCY_WORDS[kept]}` : "add it with a daily sync";
  return `${what} would take this period's bill, or 30 days at today's size, over the monthly spending limit, which stops growth until the first monthly invoice is paid and while a payment is failing. Raise the limit in Settings, Billing, or ${instead}.`;
}

/**
 * Review of #345, N7: under the hold a more frequent sync is growth too, since it raises
 * the price of every stored byte. It is refused when this library would no longer fit the
 * hold's allowance at the new frequency, as a sync's growth would be. Null when it may be
 * made: always for a less frequent sync, past the hold, and on the free plan. `from` is
 * null for a library just inserted in this transaction (it is compared as daily). Call it
 * in the transaction that makes the change, after `lockStorage(tx, paidStorageKey(org))`,
 * so two changes, or a change and a sync, are decided one after the other.
 */
export async function holdRefusesFrequency(
  db: DbOrTx,
  organizationId: string,
  libraryId: string,
  from: SyncFrequency | null,
  to: SyncFrequency,
  now: Date = new Date(),
): Promise<string | null> {
  if (frequencyWeight(to) <= frequencyWeight(from ?? "daily")) return null;
  const limits = await loadOrgLimits(db, organizationId, libraryId, now, to);
  if (limits.plan !== "paid" || limits.maxOrgBytes === null) return null;
  const [self] = await db
    .select({ storedBytes: schema.libraries.storedBytes })
    .from(schema.libraries)
    .where(eq(schema.libraries.id, libraryId));
  // At its billed size: an empty hourly or every-5-minutes library is billed at its floor
  // (MIN_BILLABLE_BYTES), so many empty ones could pass the limit (review of #345).
  const billed = billableBytes(self?.storedBytes ?? 0, to);
  const fits = limits.otherLibrariesBytes + billed <= limits.maxOrgBytes;
  return fits ? null : frequencyHeldMessage(from);
}
