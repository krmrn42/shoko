import { eq, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { weightedGbDays, type SyncFrequency } from "./index";

/**
 * Usage recording (D18): one `usage_days` row per organization per UTC day. The worker
 * adds ingested bytes as it indexes, and the 5-minute tick writes the storage snapshot.
 * A day already reported to Stripe is never changed.
 */

/** `YYYY-MM-DD` of the UTC day containing `at`. */
export function usageDay(at: Date = new Date()): string {
  return at.toISOString().slice(0, 10);
}

/** Add bytes extracted and indexed today (new and changed documents). */
export async function recordIngestedBytes(
  db: Database,
  organizationId: string,
  bytes: number,
  at: Date = new Date(),
): Promise<void> {
  if (bytes <= 0) return;
  const u = schema.usageDays;
  await db
    .insert(u)
    .values({ organizationId, day: usageDay(at), ingestedBytes: bytes })
    .onConflictDoUpdate({
      target: [u.organizationId, u.day],
      set: { ingestedBytes: sql`${u.ingestedBytes} + ${bytes}`, updatedAt: new Date() },
      setWhere: isNull(u.reportedToStripeAt),
    });
}

/**
 * Record the organization's stored bytes and weighted GB-days for the day. Safe to call
 * repeatedly: the day keeps its peak, so deleting a library late in the day does not
 * erase the storage it used earlier that day.
 */
export async function recordStorageSnapshot(
  db: Database,
  organizationId: string,
  options: { at?: Date; effectiveFrequency?: (f: SyncFrequency) => SyncFrequency } = {},
): Promise<{ storedBytes: number; weightedGbDays: number }> {
  const libs = await db
    .select({
      storedBytes: schema.libraries.storedBytes,
      syncFrequency: schema.libraries.syncFrequency,
    })
    .from(schema.libraries)
    .where(eq(schema.libraries.organizationId, organizationId));
  const effective = options.effectiveFrequency ?? ((f) => f);
  const storedBytes = libs.reduce((s, l) => s + l.storedBytes, 0);
  const weighted = weightedGbDays(
    libs.map((l) => ({ storedBytes: l.storedBytes, syncFrequency: effective(l.syncFrequency) })),
  );
  const u = schema.usageDays;
  const weightedText = weighted.toFixed(6);
  await db
    .insert(u)
    .values({
      organizationId,
      day: usageDay(options.at),
      storedBytes,
      weightedGbDays: weightedText,
    })
    .onConflictDoUpdate({
      target: [u.organizationId, u.day],
      set: {
        storedBytes: sql`GREATEST(${u.storedBytes}, ${storedBytes})`,
        weightedGbDays: sql`GREATEST(${u.weightedGbDays}, ${weightedText}::numeric)`,
        updatedAt: new Date(),
      },
      setWhere: isNull(u.reportedToStripeAt),
    });
  return { storedBytes, weightedGbDays: weighted };
}
