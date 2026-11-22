import { and, eq, ne, sql } from "drizzle-orm";
import { FREE_TIER, freePoolUsage, type SyncFrequency } from "@shoko/billing";
import { schema } from "@shoko/db";
import type { Executor } from "./audit";

export type PlanName = "free" | "paid";

/** The organization's plan. Without a paid, active subscription it is the free tier (D18). */
export async function planFor(db: Executor, organizationId: string): Promise<PlanName> {
  const rows = await db
    .select({ plan: schema.subscriptions.plan, state: schema.subscriptions.state })
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.organizationId, organizationId))
    .limit(1);
  const sub = rows[0];
  return sub?.plan === "paid" && (sub.state === "active" || sub.state === "past_due")
    ? "paid"
    : "free";
}

export function allowedFrequencies(plan: PlanName): readonly SyncFrequency[] {
  return plan === "paid" ? ["daily", "hourly", "live"] : FREE_TIER.allowedFrequencies;
}

/** Library count and stored bytes, ignoring libraries that are being deleted. */
export async function usageFor(db: Executor, organizationId: string) {
  const [row] = await db
    .select({
      libraries: sql<number>`count(*)::int`,
      storedBytes: sql<number>`coalesce(sum(${schema.libraries.storedBytes}), 0)::bigint`,
    })
    .from(schema.libraries)
    .where(
      and(
        eq(schema.libraries.organizationId, organizationId),
        ne(schema.libraries.status, "deleting"),
      ),
    );
  return { libraries: Number(row?.libraries ?? 0), storedBytes: Number(row?.storedBytes ?? 0) };
}

/** Why a new library cannot be added on this plan, or null when it can (D6). */
export async function addLibraryBlocker(
  db: Executor,
  organizationId: string,
): Promise<string | null> {
  if ((await planFor(db, organizationId)) === "paid") return null;
  // Security review H2: the free allowance is shared by all the free organizations their
  // creator made, not granted again to each one.
  const usage = await freePoolUsage(db, organizationId);
  const where =
    usage.organizations > 1 ? " across the free organizations created by the same person" : "";
  if (usage.libraries >= FREE_TIER.maxLibraries) {
    return `The free plan holds ${FREE_TIER.maxLibraries} libraries${where}. Delete one to add another.`;
  }
  if (usage.storedBytes >= FREE_TIER.maxStoredBytes) {
    return `The free plan holds 100 MB of text${where}, and it is full. Delete a library to add another.`;
  }
  return null;
}
