/**
 * @shoko/billing: plans, limits and usage metering (D5, D6, D18). Owned by the billing
 * phase (4). Phase 1 fixes the numbers so the dashboard and worker agree on them.
 */
export type SyncFrequency = "daily" | "hourly" | "live";

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** D5: price per GB of extracted text per month, by sync frequency, in US cents. */
export const PRICE_CENTS_PER_GB_MONTH: Record<SyncFrequency, number> = {
  daily: 500,
  hourly: 800,
  live: 1200,
};

/** D5: $5 monthly minimum on paid plans. */
export const PAID_MINIMUM_CENTS = 500;

/** D6: free tier. */
export const FREE_TIER = {
  maxStoredBytes: 100 * MB,
  maxLibraries: 3,
  allowedFrequencies: ["daily"] as readonly SyncFrequency[],
} as const;

/** D6: per-file cap on extracted text, all plans. */
export const MAX_FILE_BYTES = 1 * MB;

/** "live" ships as every 5 minutes until webhooks exist (D5). */
export const SYNC_INTERVAL_MS: Record<SyncFrequency, number> = {
  daily: 24 * 60 * 60_000,
  hourly: 60 * 60_000,
  live: 5 * 60_000,
};

/** Weight relative to daily, used for weighted GB-days (`usage_days.weighted_gb_days`). */
export function frequencyWeight(frequency: SyncFrequency): number {
  return PRICE_CENTS_PER_GB_MONTH[frequency] / PRICE_CENTS_PER_GB_MONTH.daily;
}

/** Weighted GB-days for one day of storage across libraries. */
export function weightedGbDays(
  libraries: Array<{ storedBytes: number; syncFrequency: SyncFrequency }>,
): number {
  return libraries.reduce(
    (sum, l) => sum + (l.storedBytes / GB) * frequencyWeight(l.syncFrequency),
    0,
  );
}

export * from "./usage";
export * from "./free-allowance";
