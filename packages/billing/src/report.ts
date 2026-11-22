import { and, eq, isNull, sql } from "drizzle-orm";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { addDays, dayCloseInstant, usageDay } from "./pricing";

/**
 * Daily usage reporting to the Stripe meter (D18). Called from the worker's 5-minute tick;
 * idempotent per organization per day:
 *
 * - A day is reported once it has closed, for organizations on the paid plan, if it closes
 *   after the subscription started. Its meter event is timestamped at the day's close, so
 *   it lands in the Stripe period that contains that instant (pricing.ts).
 * - The event identifier is `shoko_<organization>_<day>`: Stripe drops a repeat within 24
 *   hours, and `usage_days.reported_to_stripe_at` stops it afterwards.
 * - A day that failed is retried on the next tick, for as long as Stripe accepts its
 *   timestamp (35 days; this job stops at 34).
 */
export interface MeterEventInput {
  identifier: string;
  customerId: string;
  /** Weighted GB-days as a decimal string, at most 6 decimals. */
  value: string;
  /** Unix seconds. */
  timestamp: number;
}

export interface MeterSink {
  send(event: MeterEventInput): Promise<void>;
}

export interface ReportResult {
  reported: number;
  /** Days with nothing stored: marked reported without an event. */
  empty: number;
  failed: number;
}

/** Oldest day still reported; Stripe accepts timestamps up to 35 days old. */
export const REPORT_MAX_AGE_DAYS = 34;

export function meterIdentifier(organizationId: string, day: string): string {
  return `shoko_${organizationId}_${day}`.slice(0, 100);
}

/** `1.500000` -> `1.5`, `2.000000` -> `2`. */
export function meterValue(units: string): string {
  if (!units.includes(".")) return units;
  return units.replace(/0+$/, "").replace(/\.$/, "");
}

export async function reportUsage(
  db: Database,
  sink: MeterSink,
  options: { now?: Date; logger?: Logger; limit?: number } = {},
): Promise<ReportResult> {
  const now = options.now ?? new Date();
  const today = usageDay(now);
  const oldest = addDays(today, -REPORT_MAX_AGE_DAYS);
  const U = schema.usageDays;
  const S = schema.subscriptions;
  const due = await db
    .select({
      organizationId: U.organizationId,
      day: U.day,
      units: sql<string>`${U.weightedGbDays}::text`,
      customerId: S.stripeCustomerId,
    })
    .from(U)
    .innerJoin(S, eq(S.organizationId, U.organizationId))
    .where(
      and(
        isNull(U.reportedToStripeAt),
        sql`${U.day} < ${today}::date`,
        sql`${U.day} >= ${oldest}::date`,
        eq(S.plan, "paid"),
        sql`${S.state} IN ('active', 'past_due')`,
        sql`${S.stripeCustomerId} IS NOT NULL`,
        sql`${S.stripeSubscriptionId} IS NOT NULL`,
        // The day closes after the subscription started.
        sql`${S.paidSince} IS NOT NULL AND ${U.day} >= (${S.paidSince} AT TIME ZONE 'UTC')::date`,
      ),
    )
    .orderBy(U.organizationId, U.day)
    .limit(options.limit ?? 500);

  const result: ReportResult = { reported: 0, empty: 0, failed: 0 };
  for (const row of due) {
    const value = meterValue(row.units);
    const mark = () =>
      db
        .update(U)
        .set({ reportedToStripeAt: new Date(), reportedUnits: row.units })
        .where(
          and(
            eq(U.organizationId, row.organizationId),
            eq(U.day, row.day),
            isNull(U.reportedToStripeAt),
          ),
        );
    if (Number(value) === 0) {
      await mark();
      result.empty++;
      continue;
    }
    try {
      await sink.send({
        identifier: meterIdentifier(row.organizationId, row.day),
        customerId: row.customerId!,
        value,
        timestamp: Math.floor(dayCloseInstant(row.day).getTime() / 1000),
      });
      await mark();
      result.reported++;
    } catch (error) {
      result.failed++;
      options.logger?.warn("usage report failed; retried on the next tick", {
        organizationId: row.organizationId,
        day: row.day,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return result;
}
