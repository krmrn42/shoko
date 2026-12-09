/**
 * Units and the limits of the plans (D6, D18, D33). Prices are in pricing.ts, Team's volume
 * in volume.ts.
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

/** A failed payment keeps libraries syncing for this long, then syncing stops. */
export const PAST_DUE_GRACE_DAYS = 7;

/**
 * Security review N7: after a paid plan ends for non-payment, libraries over the free
 * allowance stop being searchable this many days after the first failed payment, and are
 * deleted after `NONPAYMENT_DELETE_DAYS`. Deletion never comes sooner than
 * `NONPAYMENT_MIN_NOTICE_DAYS` after the ending (and its email), and nothing is hidden
 * before the plan has actually ended.
 */
export const NONPAYMENT_HIDE_DAYS = 14;
export const NONPAYMENT_DELETE_DAYS = 30;
export const NONPAYMENT_MIN_NOTICE_DAYS = 7;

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
