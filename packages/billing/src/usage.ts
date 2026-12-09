import { sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { usageDay } from "./period";

/**
 * What an organization indexed, per UTC day (`usage_days.ingested_bytes`): the bytes of new
 * and changed documents the worker extracted and indexed. Nothing is billed by it (D33: Team
 * is a flat price paid in advance); it is what the operators' `counts.indexing` view reads to
 * see re-indexing against what is stored (#350). The meter's columns of `usage_days` and
 * `library_usage_days` are no longer written since #379; kept, read by nothing (#517, closed P3).
 */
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
    });
}
