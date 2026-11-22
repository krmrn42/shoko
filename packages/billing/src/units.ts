/**
 * Plans, units and limits (D5, D6, D18).
 *
 * Units are decimal everywhere a customer sees or pays: 1 KB = 1,000 bytes,
 * 1 MB = 1,000,000 bytes, 1 GB = 1,000,000,000 bytes. The free tier is 100,000,000 bytes
 * and the per-file cap is 1,000,000 bytes.
 *
 * The Stripe client lives in `@shoko/billing/stripe` so the MCP service and the worker's
 * sync path do not load the SDK.
 */
export type SyncFrequency = "daily" | "hourly" | "live";

export const BYTES_PER_KB = 1_000;
export const BYTES_PER_MB = 1_000_000;
export const BYTES_PER_GB = 1_000_000_000;

/** D5: price per GB of extracted text per month, by sync frequency, in US cents. */
export const PRICE_CENTS_PER_GB_MONTH: Record<SyncFrequency, number> = {
  daily: 500,
  hourly: 800,
  live: 1200,
};

/**
 * A "month" in the price is 30 days: the meter counts GB-days and one GB-day at daily sync
 * costs $5 / 30. A 31-day period therefore costs 1/30 more than a 30-day one.
 */
export const BILLING_DAYS_PER_MONTH = 30;

/** D5: $5 monthly minimum on paid plans. It covers the first 30 weighted GB-days. */
export const PAID_MINIMUM_CENTS = 500;

/** A new paid organization's monthly spending limit; the owner can change it. */
export const DEFAULT_SPEND_CEILING_CENTS = 5_000;
/** The limit cannot be set under the minimum (it would stop everything) or absurdly high. */
export const MIN_SPEND_CEILING_CENTS = PAID_MINIMUM_CENTS;
export const MAX_SPEND_CEILING_CENTS = 10_000_000;

/** A failed payment keeps libraries syncing for this long, then syncing stops. */
export const PAST_DUE_GRACE_DAYS = 7;

/** D6: free tier. */
export const FREE_TIER = {
  maxStoredBytes: 100 * BYTES_PER_MB,
  maxLibraries: 3,
  allowedFrequencies: ["daily"] as readonly SyncFrequency[],
} as const;

/**
 * Second security review N3: libraries one person may add per UTC day on the free plan,
 * across the free organizations they created. Deleting a library does not give one back,
 * so delete-and-re-add cannot be repeated all day.
 */
export const FREE_LIBRARY_CREATIONS_PER_DAY = 10;

/** D6: per-file cap on extracted text, all plans. */
export const MAX_FILE_BYTES = 1 * BYTES_PER_MB;

/** "live" ships as every 5 minutes until webhooks exist (D5). */
export const SYNC_INTERVAL_MS: Record<SyncFrequency, number> = {
  daily: 24 * 60 * 60_000,
  hourly: 60 * 60_000,
  live: 5 * 60_000,
};

/**
 * Smallest size an hourly or every-5-minutes library is billed at (decided 2026-11-22).
 * Each changes-only sync between the daily full syncs costs a fixed amount whatever the
 * library's size (kb/unit-economics.md, "with deltas"), so a tiny frequent library would
 * otherwise cost more than it pays. Daily libraries have no floor.
 */
export const MIN_BILLABLE_BYTES_HOURLY = 10 * BYTES_PER_MB;
export const MIN_BILLABLE_BYTES_LIVE = 20 * BYTES_PER_MB;
export const MIN_BILLABLE_BYTES: Record<SyncFrequency, number> = {
  daily: 0,
  hourly: MIN_BILLABLE_BYTES_HOURLY,
  live: MIN_BILLABLE_BYTES_LIVE,
};

/** The size a library is billed at: its stored bytes, or its frequency's floor if larger. */
export function billableBytes(storedBytes: number, frequency: SyncFrequency): number {
  return Math.max(storedBytes, MIN_BILLABLE_BYTES[frequency]);
}

/** Weight relative to daily, used for weighted GB-days (`usage_days.weighted_gb_days`). */
export function frequencyWeight(frequency: SyncFrequency): number {
  return PRICE_CENTS_PER_GB_MONTH[frequency] / PRICE_CENTS_PER_GB_MONTH.daily;
}

/** Weighted GB-days for one day of storage across libraries (billable sizes). */
export function weightedGbDays(
  libraries: Array<{ storedBytes: number; syncFrequency: SyncFrequency }>,
): number {
  return libraries.reduce(
    (sum, l) =>
      sum +
      (billableBytes(l.storedBytes, l.syncFrequency) / BYTES_PER_GB) *
        frequencyWeight(l.syncFrequency),
    0,
  );
}

/** D6: free organizations sync daily whatever the library says. */
export function effectiveFrequency(paid: boolean, frequency: SyncFrequency): SyncFrequency {
  return paid ? frequency : "daily";
}

const BYTE_UNITS = ["bytes", "KB", "MB", "GB", "TB"] as const;

/**
 * Decimal byte formatting shared by the dashboard and messages: 100,000,000 bytes is
 * "100 MB", 1,500,000,000 is "1.5 GB".
 */
export function formatBytes(bytes: number): string {
  if (!bytes) return "0 MB";
  let value = bytes;
  let unit = 0;
  while (Math.abs(value) >= 1000 && unit < BYTE_UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  if (unit === 0) return `${value} bytes`;
  const shown = value >= 100 || unit === 1 ? String(Math.round(value)) : trim(value.toFixed(1));
  return `${shown} ${BYTE_UNITS[unit]}`;
}

function trim(fixed: string): string {
  return fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed;
}
