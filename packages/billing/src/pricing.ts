/**
 * Pricing arithmetic, mirrored exactly by the two Stripe prices (see setup.ts).
 *
 * The meter counts weighted GB-days: each UTC day, every library's highest stored size
 * that day in GB (10^9 bytes) times its frequency weight (daily 1, hourly 1.6, live 2.4).
 * A period costs (security review N7):
 *
 * - the minimum, a licensed $5.00 price billed in advance: Checkout charges the first
 *   period's at once, each renewal invoice charges the next period's, and a subscription
 *   that ends is not charged another;
 * - usage, a metered graduated price billed after the period: the first 30 units at $0
 *   (the minimum pays for them), every unit above 30 at 16.666666666667 cents ($5 / 30 at
 *   Stripe's 12-decimal limit), rounded to the cent once per invoice line.
 *
 * So 1 GB at daily sync for a 30-day period is exactly $5.00 ($5.00 in advance, $0.00 of
 * usage), and a period costs max($5, units x $5/30). There is no free allowance on a paid
 * plan: the minimum already pays for the first 30 GB-days, and it is charged once per
 * period, never twice.
 *
 * Periods are Stripe's monthly periods (28 to 31 days). A UTC day is billed in the period
 * in which it closes (its next midnight), so every day is billed exactly once.
 */
import {
  BILLING_DAYS_PER_MONTH,
  BYTES_PER_GB,
  PAID_MINIMUM_CENTS,
  PRICE_CENTS_PER_GB_MONTH,
  billableBytes,
  frequencyWeight,
  type SyncFrequency,
} from "./units";

/** Price of one weighted GB-day above the minimum, as sent to Stripe (cents, 12 decimals). */
export const METER_UNIT_PRICE_CENTS_DECIMAL = "16.666666666667";
const UNIT_PRICE_CENTS = Number(METER_UNIT_PRICE_CENTS_DECIMAL);

/** Units covered by the minimum: $5 buys 30 GB-days at daily sync. */
export const MINIMUM_UNITS =
  (PAID_MINIMUM_CENTS * BILLING_DAYS_PER_MONTH) / PRICE_CENTS_PER_GB_MONTH.daily;

const DAY_MS = 24 * 60 * 60_000;

/** Weighted GB-days are stored and reported with 6 decimals (`numeric(14, 6)`). */
export function roundUnits(units: number): number {
  return Math.round(units * 1e6) / 1e6;
}

/**
 * One day of a library at its size and frequency, in weighted GB-days. Hourly and
 * every-5-minutes libraries count at least their billable floor (MIN_BILLABLE_BYTES).
 */
export function dailyUnits(storedBytes: number, frequency: SyncFrequency): number {
  return (billableBytes(storedBytes, frequency) / BYTES_PER_GB) * frequencyWeight(frequency);
}

/**
 * The usage line of a period's invoice for `units`, in cents: the metered graduated price
 * (first 30 units at $0, billed after the period).
 */
export function usageLineCents(units: number): number {
  const u = Math.max(0, units);
  if (u <= MINIMUM_UNITS) return 0;
  return Math.round((u - MINIMUM_UNITS) * UNIT_PRICE_CENTS);
}

/**
 * What a period costs in all for `units`, in cents: the $5 minimum (charged in advance)
 * plus its usage line (charged after it).
 */
export function invoiceCents(units: number): number {
  return PAID_MINIMUM_CENTS + usageLineCents(units);
}

/** Usage cost without the minimum, unrounded cents (per-library "cost so far"). */
export function usageCents(units: number): number {
  return Math.max(0, units) * UNIT_PRICE_CENTS;
}

/** The weighted GB-days a monthly limit allows: the inverse of `invoiceCents`. */
export function unitsForCeiling(ceilingCents: number): number {
  if (ceilingCents < PAID_MINIMUM_CENTS) return 0;
  return roundUnits(MINIMUM_UNITS + (ceilingCents - PAID_MINIMUM_CENTS) / UNIT_PRICE_CENTS);
}

/**
 * How much of a monthly limit a projection takes: 1 or more means the limit is reached.
 * Measured in units, as the sync's stop is (`ceilingAllowanceBytes`), never in cents: at
 * the $5 floor the minimum alone costs the limit, yet it includes 30 GB-days the sync
 * still indexes. Above the minimum's units, units and cents give the same answer.
 */
export function ceilingShareUsed(projectedUnits: number, ceilingCents: number): number {
  const allowed = unitsForCeiling(ceilingCents);
  return allowed > 0 ? Math.max(0, projectedUnits) / allowed : Number.POSITIVE_INFINITY;
}

// ---------------------------------------------------------------------------
// Days and periods
// ---------------------------------------------------------------------------

/** `YYYY-MM-DD` of the UTC day containing `at`. */
export function usageDay(at: Date = new Date()): string {
  return at.toISOString().slice(0, 10);
}

/** `day` plus `n` days. */
export function addDays(day: string, n: number): string {
  return usageDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS));
}

/** The instant a UTC day closes (the next midnight). The day is billed in the period containing it. */
export function dayCloseInstant(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS);
}

export interface BillingWindow {
  start: Date;
  end: Date;
}

/** The calendar month containing `now`, used when there is no Stripe period. */
export function calendarMonthWindow(now: Date): BillingWindow {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

/** The current Stripe period when it contains `now`, otherwise the calendar month. */
export function billingWindow(
  now: Date,
  period?: { start: Date | null; end: Date | null } | null,
): BillingWindow {
  if (period?.start && period.end && period.start <= now && now < period.end) {
    return { start: period.start, end: period.end };
  }
  return calendarMonthWindow(now);
}

/**
 * Days already closed in the window: `firstDay` to `lastDay` inclusive (empty when
 * `lastDay < firstDay`).
 */
export function closedDays(
  window: BillingWindow,
  now: Date,
): { firstDay: string; lastDay: string } {
  return { firstDay: usageDay(window.start), lastDay: addDays(usageDay(now), -1) };
}

/** Days still to close in the window, today included when it closes before the end. */
export function remainingDays(window: BillingWindow, now: Date): number {
  const tomorrow = dayCloseInstant(usageDay(now)).getTime();
  const end = window.end.getTime();
  if (end < tomorrow) return 0;
  return Math.floor((end - tomorrow) / DAY_MS) + 1;
}

export interface Projection {
  /** Weighted GB-days expected for the whole window. */
  units: number;
  /** The invoice those units make, minimum included. */
  cents: number;
}

/** Closed days so far plus today's daily units for every day left in the window. */
export function projectWindow(input: {
  accruedUnits: number;
  dailyUnits: number;
  remainingDays: number;
}): Projection {
  const units = input.accruedUnits + input.dailyUnits * input.remainingDays;
  return { units, cents: invoiceCents(units) };
}

/**
 * The largest size one library may grow to so that the window's projected invoice stays
 * within `ceilingCents`, given what has accrued and what the other libraries use per day.
 * Zero when the limit is already used up (or under the minimum).
 */
export function ceilingAllowanceBytes(input: {
  ceilingCents: number;
  accruedUnits: number;
  otherDailyUnits: number;
  remainingDays: number;
  frequency: SyncFrequency;
}): number {
  const days = Math.max(1, input.remainingDays);
  const headroom =
    unitsForCeiling(input.ceilingCents) - input.accruedUnits - input.otherDailyUnits * days;
  if (headroom <= 0) return 0;
  return Math.floor((headroom / (days * frequencyWeight(input.frequency))) * BYTES_PER_GB);
}

/**
 * Issue #201, security review N7: the largest size one library may grow to while the limit
 * stops growth (`limitStopsGrowth`). Both this window's projected invoice and a 30-day
 * period at today's sizes stay within the limit, so growth near a period's end gets no
 * more room than growth at its start: the window alone allowed `limit x 30 / days left`
 * for the next period (about $1,500 at $50 on the last day).
 */
export function holdAllowanceBytes(input: {
  ceilingCents: number;
  accruedUnits: number;
  otherDailyUnits: number;
  remainingDays: number;
  frequency: SyncFrequency;
}): number {
  return Math.min(
    ceilingAllowanceBytes(input),
    ceilingAllowanceBytes({ ...input, accruedUnits: 0, remainingDays: BILLING_DAYS_PER_MONTH }),
  );
}

/**
 * Review of #345, security review N7: while the limit stops growth, the text a paid
 * organization's syncs may embed in one billing period, re-embedded changes included. It is
 * what the limit pays to store at daily sync for 30 days, so at the hold's $50 it is 10 GB
 * (about $55 of embedding), and a library rewritten every hour cannot embed past it while
 * its stored size, and so its bill, stays small.
 */
export function holdEmbedBytes(ceilingCents: number): number {
  return Math.floor((unitsForCeiling(ceilingCents) / BILLING_DAYS_PER_MONTH) * BYTES_PER_GB);
}

/** A 30-day period at today's daily units: the "next period" the email and Billing quote. */
export function nextPeriodUnits(dailyUnits: number): number {
  return dailyUnits * BILLING_DAYS_PER_MONTH;
}
