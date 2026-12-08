/**
 * Decisions D5 and D6, for the public pages. The free plan's numbers come from
 * @shoko/billing, the same definitions the sync limits use.
 *
 * D5's paid prices are the published ones until #381 replaces the pricing page with D33's
 * plans; since #379 nothing charges them (Team is one $20 monthly price, and paid plans are
 * not on sale, #350), so they are kept here, for these pages only.
 */
import {
  BYTES_PER_GB,
  BYTES_PER_MB,
  FREE_LIBRARY_CREATIONS_PER_DAY,
  FREE_TIER,
} from "@shoko/billing/units";
import { FREE_PERSON_DAILY_EMBED_BYTES } from "@shoko/config/free-embedding";

/** D5, as published until #381: US cents per GB a month by sync frequency. */
const PRICE_CENTS_PER_GB_MONTH = { daily: 500, hourly: 800, live: 1200 } as const;
/** D5, as published until #381: the paid plan's monthly minimum. */
const PAID_MINIMUM_CENTS = 500;
/** D5, as published until #381: the smallest size billed for hourly and 5-minute sync. */
const MIN_BILLABLE_BYTES = {
  daily: 0,
  hourly: 10 * BYTES_PER_MB,
  live: 20 * BYTES_PER_MB,
} as const;
const BILLING_DAYS_PER_MONTH = 30;

export const frequencies = [
  { id: "daily", label: "Daily", every: "Once a day", rate: PRICE_CENTS_PER_GB_MONTH.daily / 100 },
  {
    id: "hourly",
    label: "Hourly",
    every: "Every hour",
    rate: PRICE_CENTS_PER_GB_MONTH.hourly / 100,
  },
  {
    id: "live",
    label: "Every 5 minutes",
    every: "Every 5 minutes",
    rate: PRICE_CENTS_PER_GB_MONTH.live / 100,
  },
] as const;

export type FrequencyId = (typeof frequencies)[number]["id"];

export const pricing = {
  minimumMonthly: PAID_MINIMUM_CENTS / 100,
  freeMegabytes: FREE_TIER.maxStoredBytes / BYTES_PER_MB,
  freeLibraries: FREE_TIER.maxLibraries,
  /** N3: text one person's free organizations may index per UTC day, in MB. */
  freeDailyIndexMegabytes: FREE_PERSON_DAILY_EMBED_BYTES / BYTES_PER_MB,
  /** N3: libraries one person may add per UTC day on the free plan. */
  freeLibraryAddsPerDay: FREE_LIBRARY_CREATIONS_PER_DAY,
  /** 1 GB is 10^9 bytes of extracted text (market-and-pricing 3.1). */
  bytesPerGb: BYTES_PER_GB,
  /** A month in the price is 30 days; the bill counts the days in the period. */
  daysPerMonth: BILLING_DAYS_PER_MONTH,
  /** Hourly and every-5-minutes libraries are billed as at least this size, in MB. */
  minHourlyMegabytes: MIN_BILLABLE_BYTES.hourly / BYTES_PER_MB,
  minLiveMegabytes: MIN_BILLABLE_BYTES.live / BYTES_PER_MB,
} as const;

/**
 * Monthly price for a stored size at a sync frequency, for a 30-day month. Free only
 * inside the free tier (up to 100 MB with daily sync). The paid plan has no free
 * allowance: the $5 minimum already pays for the first GB at daily sync.
 */
export function monthlyPrice(
  gb: number,
  frequency: FrequencyId,
): { total: number; usage: number; minimumApplied: boolean; free: boolean } {
  const rate = frequencies.find((f) => f.id === frequency)!.rate;
  const safe = Number.isFinite(gb) && gb > 0 ? gb : 0;
  const free = frequency === "daily" && safe * BYTES_PER_GB <= FREE_TIER.maxStoredBytes;
  if (free) return { total: 0, usage: 0, minimumApplied: false, free: true };
  // Hourly and every-5-minutes libraries are billed as at least their floor.
  const billed = Math.max(safe, MIN_BILLABLE_BYTES[frequency] / BYTES_PER_GB);
  const usage = billed * rate;
  const minimumApplied = usage < pricing.minimumMonthly;
  return { total: Math.max(usage, pricing.minimumMonthly), usage, minimumApplied, free: false };
}
