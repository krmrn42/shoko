/**
 * Days and billing periods. A paid organization's period is its Stripe subscription's
 * (monthly, 28 to 31 days); a free one's is the UTC calendar month.
 */

/** `YYYY-MM-DD` of the UTC day containing `at`. */
export function usageDay(at: Date = new Date()): string {
  return at.toISOString().slice(0, 10);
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
