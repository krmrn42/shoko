/**
 * Decisions D5 and D6, for the public pages. Every number comes from @shoko/billing, the
 * same definitions the meter, the Stripe price and the sync limits use.
 */
import {
  BILLING_DAYS_PER_MONTH,
  BYTES_PER_GB,
  BYTES_PER_MB,
  FREE_TIER,
  PAID_MINIMUM_CENTS,
  PRICE_CENTS_PER_GB_MONTH,
} from "@shoko/billing/units";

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
  /** 1 GB is 10^9 bytes of extracted text (market-and-pricing 3.1). */
  bytesPerGb: BYTES_PER_GB,
  /** A month in the price is 30 days; the bill counts the days in the period. */
  daysPerMonth: BILLING_DAYS_PER_MONTH,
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
  const usage = safe * rate;
  const minimumApplied = usage < pricing.minimumMonthly;
  return { total: Math.max(usage, pricing.minimumMonthly), usage, minimumApplied, free: false };
}
