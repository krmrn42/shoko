import { eq } from "drizzle-orm";
import {
  FREE_TIER,
  formatBytes,
  formatResetDay,
  freePoolUsage,
  isPaidRow,
  loadVolumeLimits,
  VOLUME_SWITCHES,
  type SyncFrequency,
  type VolumeSwitches,
} from "@shoko/billing";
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
  return isPaidRow(rows[0]) ? "paid" : "free";
}

export function allowedFrequencies(plan: PlanName): readonly SyncFrequency[] {
  return plan === "paid" ? ["daily", "hourly", "live"] : FREE_TIER.allowedFrequencies;
}

/**
 * Why `count` new libraries cannot be added on this plan, or null when they can (D6). A
 * selection is refused whole (D25): the message says how many more fit.
 */
export async function addLibraryBlocker(
  db: Executor,
  organizationId: string,
  count = 1,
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
    return `The free plan holds ${formatBytes(FREE_TIER.maxStoredBytes)} of text${where}, and it is full. Delete a library to add another.`;
  }
  const left = FREE_TIER.maxLibraries - usage.libraries;
  if (count > left) {
    return `The free plan holds ${FREE_TIER.maxLibraries} libraries${where}, and ${usage.libraries} ${usage.libraries === 1 ? "is" : "are"} in use. ${left} more ${left === 1 ? "fits" : "fit"}. You selected ${count}: untick ${count - left}. Nothing was added.`;
  }
  return null;
}

/** How many more libraries the plan lets this organization add; null when not limited. */
export async function libraryRoom(db: Executor, organizationId: string): Promise<number | null> {
  if ((await planFor(db, organizationId)) === "paid") return null;
  const usage = await freePoolUsage(db, organizationId);
  return Math.max(0, FREE_TIER.maxLibraries - usage.libraries);
}

/**
 * D33, #374: the organization's volume limits as the page of a library a limit holds shows
 * them, each with its number and its use: text stored (unless the spending limit decides it,
 * D5), and updates in the period with the day it resets. An updates limit that is only
 * counted, not enforced, is not shown.
 */
export async function volumeFacts(
  db: Executor,
  organizationId: string,
  now: Date = new Date(),
  switches: VolumeSwitches = VOLUME_SWITCHES,
): Promise<Array<{ label: string; value: string }>> {
  const v = await loadVolumeLimits(db, organizationId, now, switches);
  const facts: Array<{ label: string; value: string }> = [];
  const across = " across the free organizations created by the same person";
  if (v.stored.limitBytes !== null) {
    const full = v.stored.usedBytes >= v.stored.limitBytes;
    facts.push({
      label: "Text stored",
      value: `${formatBytes(v.stored.usedBytes)} of ${formatBytes(v.stored.limitBytes)}${v.stored.shared ? across : ""}${full ? ", full" : ""}`,
    });
  }
  if (v.updates.enforced) {
    facts.push({
      label: v.plan === "free" ? "Updates this month" : "Updates this billing period",
      value: `${formatBytes(v.updates.usedBytes)} of ${formatBytes(v.updates.limitBytes)}${v.updates.shared ? across : ""}, resets on ${formatResetDay(v.updates.period.end)}`,
    });
  }
  return facts;
}
