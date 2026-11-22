import { and, eq, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { dailyUnits, roundUnits, usageDay } from "./pricing";
import type { SyncFrequency } from "./units";

/**
 * Usage recording (D18): one `usage_days` row per organization per UTC day and one
 * `library_usage_days` row per library per day. The worker adds ingested bytes as it
 * indexes, and the 5-minute tick writes the storage snapshot. A day already reported to
 * Stripe is never changed.
 */

/** Add bytes extracted and indexed today (new and changed documents). Not billed. */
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
 * Record each library's size for the day and the organization's total. Safe to call
 * repeatedly: every library keeps its peak for the day, so deleting a library late in the
 * day does not erase the storage it used earlier that day. The organization's weighted
 * GB-days for the day is the sum of its libraries' peaks.
 */
export async function recordStorageSnapshot(
  db: Database,
  organizationId: string,
  options: { at?: Date; effectiveFrequency?: (f: SyncFrequency) => SyncFrequency } = {},
): Promise<{ storedBytes: number; weightedGbDays: number }> {
  const day = usageDay(options.at);
  const effective = options.effectiveFrequency ?? ((f) => f);
  const L = schema.libraries;
  const U = schema.usageDays;
  const LU = schema.libraryUsageDays;

  return db.transaction(async (tx) => {
    const [reported] = await tx
      .select({ at: U.reportedToStripeAt })
      .from(U)
      .where(and(eq(U.organizationId, organizationId), eq(U.day, day)));
    const libs = await tx
      .select({
        id: L.id,
        name: L.name,
        storedBytes: L.storedBytes,
        syncFrequency: L.syncFrequency,
      })
      .from(L)
      .where(and(eq(L.organizationId, organizationId), isNull(L.deletionRequestedAt)));
    const storedBytes = libs.reduce((s, l) => s + l.storedBytes, 0);
    if (reported?.at) {
      return { storedBytes, weightedGbDays: 0 };
    }

    if (libs.length) {
      await tx
        .insert(LU)
        .values(
          libs.map((l) => {
            const frequency = effective(l.syncFrequency);
            return {
              organizationId,
              libraryId: l.id,
              day,
              libraryName: l.name,
              syncFrequency: frequency,
              storedBytes: l.storedBytes,
              weightedGbDays: roundUnits(dailyUnits(l.storedBytes, frequency)).toFixed(6),
            };
          }),
        )
        .onConflictDoUpdate({
          target: [LU.libraryId, LU.day],
          set: {
            libraryName: sql`excluded.library_name`,
            syncFrequency: sql`CASE WHEN excluded.weighted_gb_days > ${LU.weightedGbDays} THEN excluded.sync_frequency ELSE ${LU.syncFrequency} END`,
            storedBytes: sql`GREATEST(${LU.storedBytes}, excluded.stored_bytes)`,
            weightedGbDays: sql`GREATEST(${LU.weightedGbDays}, excluded.weighted_gb_days)`,
            updatedAt: new Date(),
          },
        });
    }

    const [sum] = await tx
      .select({ weighted: sql<string>`coalesce(sum(${LU.weightedGbDays}), 0)::text` })
      .from(LU)
      .where(and(eq(LU.organizationId, organizationId), eq(LU.day, day)));
    const weighted = sum?.weighted ?? "0";
    await tx
      .insert(U)
      .values({ organizationId, day, storedBytes, weightedGbDays: weighted })
      .onConflictDoUpdate({
        target: [U.organizationId, U.day],
        set: {
          storedBytes: sql`GREATEST(${U.storedBytes}, ${storedBytes})`,
          weightedGbDays: sql`${weighted}::numeric`,
          updatedAt: new Date(),
        },
        setWhere: isNull(U.reportedToStripeAt),
      });
    return { storedBytes, weightedGbDays: Number(weighted) };
  });
}
