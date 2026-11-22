import { and, eq, isNull, sql } from "drizzle-orm";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { addDays, dayCloseInstant, roundUnits, usageDay } from "./pricing";

/**
 * Daily usage reporting to the Stripe meter (D18). Called from the worker's 5-minute tick;
 * idempotent per organization per day:
 *
 * - A day is reported once it has closed, for organizations on the paid plan, if it closes
 *   after the subscription started. Its meter event is timestamped at the day's close, so
 *   it lands in the Stripe period that contains that instant (pricing.ts).
 * - The first day counts only the part after the subscription started, and the day in
 *   which the subscription ends only the part before the end (security review I-7): the
 *   final partial day is reported by `reportFinalDays` just before the end (or by
 *   `reportFinalUsage` when Shoko cancels), timestamped inside the last period so the
 *   final invoice includes it. Across a subscription's life the days billed then add up
 *   to its length exactly: 1 GB daily from 09:30 on day 1 to 09:30 on day 31 is 30 units,
 *   $5.00.
 * - The event identifier is `shoko_<organization>_<day>`: Stripe drops a repeat within 24
 *   hours, and `usage_days.reported_to_stripe_at` stops it afterwards. A day is reported
 *   once, whichever path reports it.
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

/**
 * I-7: how long before a known end (`cancel_at`) the final partial day is reported. The
 * tick runs every 5 minutes, so this leaves two or three chances before the end.
 */
export const FINAL_DAY_LEAD_MS = 15 * 60_000;

const DAY_MS = 24 * 60 * 60_000;

export function meterIdentifier(organizationId: string, day: string): string {
  return `shoko_${organizationId}_${day}`.slice(0, 100);
}

/** `1.500000` -> `1.5`, `2.000000` -> `2`. */
export function meterValue(units: string): string {
  if (!units.includes(".")) return units;
  return units.replace(/0+$/, "").replace(/\.$/, "");
}

/** The share of UTC day `day` that falls within [`from`, `to`), between 0 and 1. */
export function dayFraction(day: string, from: Date | null, to: Date | null): number {
  const start = Date.parse(`${day}T00:00:00Z`);
  const end = start + DAY_MS;
  const a = Math.max(start, from?.getTime() ?? start);
  const b = Math.min(end, to?.getTime() ?? end);
  return Math.max(0, Math.min(1, (b - a) / DAY_MS));
}

/** `units` (a numeric string) scaled by `fraction`, as stored and sent (6 decimals). */
function scaled(units: string, fraction: number): string {
  if (fraction >= 1) return units;
  return roundUnits(Number(units) * fraction).toFixed(6);
}

function markReported(db: Database, organizationId: string, day: string, units: string) {
  const U = schema.usageDays;
  return db
    .update(U)
    .set({ reportedToStripeAt: new Date(), reportedUnits: units })
    .where(and(eq(U.organizationId, organizationId), eq(U.day, day), isNull(U.reportedToStripeAt)))
    .returning({ day: U.day });
}

async function sendDay(
  db: Database,
  sink: MeterSink,
  row: { organizationId: string; customerId: string; day: string; units: string },
  timestamp: Date,
  result: ReportResult,
  logger?: Logger,
): Promise<void> {
  const value = meterValue(row.units);
  if (Number(value) === 0) {
    await markReported(db, row.organizationId, row.day, row.units);
    result.empty++;
    return;
  }
  try {
    await sink.send({
      identifier: meterIdentifier(row.organizationId, row.day),
      customerId: row.customerId,
      value,
      timestamp: Math.floor(timestamp.getTime() / 1000),
    });
    await markReported(db, row.organizationId, row.day, row.units);
    result.reported++;
  } catch (error) {
    result.failed++;
    logger?.warn("usage report failed; retried on the next tick", {
      organizationId: row.organizationId,
      day: row.day,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function reportUsage(
  db: Database,
  sink: MeterSink,
  options: { now?: Date; logger?: Logger; limit?: number; organizationId?: string } = {},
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
      paidSince: S.paidSince,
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
        // I-7: the day in which a cancelled subscription ends is its final partial day,
        // reported by reportFinalDays; later days are not billed at all.
        sql`(${S.cancelAt} IS NULL OR ${U.day} < (${S.cancelAt} AT TIME ZONE 'UTC')::date)`,
        ...(options.organizationId ? [eq(U.organizationId, options.organizationId)] : []),
      ),
    )
    .orderBy(U.organizationId, U.day)
    .limit(options.limit ?? 500);

  const result: ReportResult = { reported: 0, empty: 0, failed: 0 };
  for (const row of due) {
    // The first day counts from the start of the subscription only (I-7).
    const units = scaled(row.units, dayFraction(row.day, row.paidSince, null));
    await sendDay(
      db,
      sink,
      { organizationId: row.organizationId, customerId: row.customerId!, day: row.day, units },
      dayCloseInstant(row.day),
      result,
      options.logger,
    );
  }
  return result;
}

/**
 * Report a subscription's days up to its end (security review I-7), each once: every day
 * not reported yet from the start to the day of the end, the last one only up to the end.
 * Each is timestamped inside the last period (its close, or now, or just before the end,
 * whichever is first), so the final invoice includes it. A day with nothing stored is
 * marked reported without an event; an end at midnight leaves no partial day.
 */
export async function reportDaysUntilEnd(
  db: Database,
  sink: MeterSink,
  input: {
    organizationId: string;
    customerId: string;
    paidSince: Date | null;
    endsAt: Date;
    now: Date;
  },
  result: ReportResult = { reported: 0, empty: 0, failed: 0 },
  logger?: Logger,
): Promise<ReportResult> {
  const U = schema.usageDays;
  const lastDay = usageDay(input.endsAt);
  const oldest = addDays(usageDay(input.now), -REPORT_MAX_AGE_DAYS);
  const firstDay = input.paidSince ? usageDay(input.paidSince) : oldest;
  const rows = await db
    .select({ day: U.day, units: sql<string>`${U.weightedGbDays}::text` })
    .from(U)
    .where(
      and(
        eq(U.organizationId, input.organizationId),
        isNull(U.reportedToStripeAt),
        sql`${U.day} >= ${firstDay > oldest ? firstDay : oldest}::date`,
        sql`${U.day} <= ${lastDay}::date`,
      ),
    )
    .orderBy(U.day);
  const lastInstant = new Date(input.endsAt.getTime() - 1000);
  for (const row of rows) {
    const fraction = dayFraction(row.day, input.paidSince, input.endsAt);
    if (fraction <= 0) continue;
    const close = dayCloseInstant(row.day);
    const at = [close, input.now, lastInstant].reduce((a, b) => (b < a ? b : a));
    await sendDay(
      db,
      sink,
      {
        organizationId: input.organizationId,
        customerId: input.customerId,
        day: row.day,
        units: scaled(row.units, fraction),
      },
      at,
      result,
      logger,
    );
  }
  return result;
}

/**
 * The tick's part of I-7: the days up to the end of subscriptions that end within
 * `FINAL_DAY_LEAD_MS` (a cancellation at the end of the period, known in advance) or have
 * ended within the last 34 days with days not reported yet (an end Shoko learnt of late,
 * e.g. just after midnight; those may then miss the final invoice). Not for an ending for
 * non-payment, whose usage is not collected anyway.
 */
export async function reportFinalDays(
  db: Database,
  sink: MeterSink,
  options: { now?: Date; logger?: Logger } = {},
): Promise<ReportResult> {
  const now = options.now ?? new Date();
  const S = schema.subscriptions;
  const endsAt = sql<Date>`CASE WHEN ${S.plan} = 'paid' THEN ${S.cancelAt} ELSE ${S.endedAt} END`;
  const ending = await db
    .select({
      organizationId: S.organizationId,
      customerId: S.stripeCustomerId,
      paidSince: S.paidSince,
      cancelAt: S.cancelAt,
      endedAt: S.endedAt,
      plan: S.plan,
    })
    .from(S)
    .where(
      and(
        sql`${S.stripeCustomerId} IS NOT NULL`,
        sql`${S.stripeSubscriptionId} IS NOT NULL`,
        sql`${S.paidSince} IS NOT NULL`,
        isNull(S.endedForNonpaymentAt),
        sql`${endsAt} IS NOT NULL`,
        sql`${endsAt} <= ${new Date(now.getTime() + FINAL_DAY_LEAD_MS).toISOString()}::timestamptz`,
        sql`${endsAt} >= ${new Date(now.getTime() - REPORT_MAX_AGE_DAYS * DAY_MS).toISOString()}::timestamptz`,
      ),
    )
    .limit(200);
  const result: ReportResult = { reported: 0, empty: 0, failed: 0 };
  for (const s of ending) {
    const end = s.plan === "paid" ? s.cancelAt : s.endedAt;
    if (!end) continue;
    await reportDaysUntilEnd(
      db,
      sink,
      {
        organizationId: s.organizationId,
        customerId: s.customerId!,
        paidSince: s.paidSince,
        endsAt: end,
        now,
      },
      result,
      options.logger,
    );
  }
  return result;
}

/**
 * Everything not yet reported for one organization, ending at `endsAt` (I-7 and N8): every
 * closed day, then the last day up to `endsAt`. Called before Shoko cancels a subscription itself with
 * `invoice_now`, after a storage snapshot, so the final invoice has it all. Throws if a day
 * could not be sent, so the caller does not cancel with usage missing.
 */
export async function reportFinalUsage(
  db: Database,
  sink: MeterSink,
  input: { organizationId: string; endsAt: Date; logger?: Logger },
): Promise<ReportResult> {
  const S = schema.subscriptions;
  const [sub] = await db
    .select({ customerId: S.stripeCustomerId, paidSince: S.paidSince })
    .from(S)
    .where(eq(S.organizationId, input.organizationId));
  const result: ReportResult = { reported: 0, empty: 0, failed: 0 };
  if (!sub?.customerId || !sub.paidSince) return result;
  await reportDaysUntilEnd(
    db,
    sink,
    {
      organizationId: input.organizationId,
      customerId: sub.customerId,
      paidSince: sub.paidSince,
      endsAt: input.endsAt,
      now: input.endsAt,
    },
    result,
    input.logger,
  );
  if (result.failed > 0) throw new Error("usage could not be reported to Stripe");
  return result;
}
