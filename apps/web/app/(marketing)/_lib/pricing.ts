/** Decision D5 and D6. Prices are US dollars per GB of extracted text per month. */
export const frequencies = [
  { id: "daily", label: "Daily", every: "Once a day", rate: 5 },
  { id: "hourly", label: "Hourly", every: "Every hour", rate: 8 },
  { id: "live", label: "Every 5 minutes", every: "Every 5 minutes", rate: 12 },
] as const;

export type FrequencyId = (typeof frequencies)[number]["id"];

export const pricing = {
  minimumMonthly: 5,
  freeMegabytes: 100,
  freeLibraries: 3,
  /** 1 GB is 10^9 bytes of extracted text (market-and-pricing 3.1). */
  bytesPerGb: 1_000_000_000,
} as const;

/** Monthly price for a stored size at a sync frequency. Zero inside the free tier. */
export function monthlyPrice(
  gb: number,
  frequency: FrequencyId,
): { total: number; usage: number; minimumApplied: boolean; free: boolean } {
  const rate = frequencies.find((f) => f.id === frequency)!.rate;
  const safe = Number.isFinite(gb) && gb > 0 ? gb : 0;
  const free = frequency === "daily" && safe * 1000 <= pricing.freeMegabytes;
  if (free) return { total: 0, usage: 0, minimumApplied: false, free: true };
  const usage = safe * rate;
  const minimumApplied = usage < pricing.minimumMonthly;
  return { total: Math.max(usage, pricing.minimumMonthly), usage, minimumApplied, free: false };
}
