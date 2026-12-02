import { and, eq, gte, isNull, like } from "drizzle-orm";
import { schema } from "@shoko/db";
import {
  accruedUnits,
  creditTier,
  effectiveCeilingCents,
  loadBillingState,
  spendingLimitPhrase,
  type CeilingTier,
  type DbOrTx,
} from "./limits";
import {
  ceilingShareUsed,
  dailyUnits,
  invoiceCents,
  projectWindow,
  remainingDays,
  type BillingWindow,
} from "./pricing";
import { BILLING_DAYS_PER_MONTH, MAX_SPEND_CEILING_CENTS, effectiveFrequency } from "./units";

/** Where a paid organization's bill for its current Stripe period stands against its limit. */
export interface BudgetStatus {
  /** The Stripe period the projection is for. */
  period: BillingWindow;
  /** The limit in force: the owner's, capped by the payment history's tier (N7). */
  ceilingCents: number;
  /** The tier, when it holds the limit under the owner's own. */
  tierLimited: CeilingTier | null;
  /** This period: the closed days so far plus every remaining day at today's sizes. */
  projectedCents: number;
  /** A 30-day period at today's sizes. */
  nextPeriodCents: number;
  /**
   * Libraries whose last sync, this period, left content out at the limit in force now. One
   * held back under a lower limit that the owner has since raised does not count.
   */
  cappedLibraries: number;
  /**
   * The projection alone leaves no room under the limit, by the sync's own arithmetic
   * (`ceilingShareUsed`): at the $5 floor the minimum alone does not count.
   */
  projectionReached: boolean;
  /**
   * The limit is reached: the projection is at or over it, or, while the limit stops growth
   * (D5) and so keeps the projection just under it, a library was held back by it.
   */
  reached: boolean;
}

/**
 * Issue #277: the projection the Billing page shows and the sync's limit uses, for a paid
 * organization inside a Stripe period it knows. Null for a free organization, and while
 * the period is unknown or over (the renewal's webhook has not arrived), so an alert is
 * always tied to the period Stripe bills.
 */
export async function budgetStatus(
  db: DbOrTx,
  organizationId: string,
  now: Date,
): Promise<BudgetStatus | null> {
  const billing = await loadBillingState(db, organizationId, now);
  const row = billing.row;
  if (billing.plan !== "paid" || !row) return null;
  const start = row.currentPeriodStart;
  const end = row.currentPeriodEnd;
  if (!start || !end || now < start || now >= end) return null;
  const period = { start, end };

  const tier = await creditTier(db, organizationId, row);
  const ownerCents = row.spendCeilingCents ?? null;
  const ceilingCents = effectiveCeilingCents(ownerCents, tier);
  const tierLimited = ceilingCents < (ownerCents ?? MAX_SPEND_CEILING_CENTS) ? tier : null;

  const L = schema.libraries;
  const libs = await db
    .select({ storedBytes: L.storedBytes, syncFrequency: L.syncFrequency })
    .from(L)
    .where(and(eq(L.organizationId, organizationId), isNull(L.deletionRequestedAt)));
  const today = libs.reduce(
    (s, l) => s + dailyUnits(l.storedBytes, effectiveFrequency(true, l.syncFrequency)),
    0,
  );
  const projection = projectWindow({
    accruedUnits: await accruedUnits(db, organizationId, period, now),
    dailyUnits: today,
    remainingDays: remainingDays(period, now),
  });
  const capped = await db
    .select({ id: L.id })
    .from(L)
    .where(
      and(
        eq(L.organizationId, organizationId),
        isNull(L.deletionRequestedAt),
        eq(L.status, "limit_reached"),
        like(L.lastError, `%${spendingLimitPhrase(ceilingCents)}%`),
        gte(L.lastSyncedAt, start),
      ),
    );

  const projectionReached = ceilingShareUsed(projection.units, ceilingCents) >= 1;
  return {
    period,
    ceilingCents,
    tierLimited,
    projectedCents: projection.cents,
    nextPeriodCents: invoiceCents(today * BILLING_DAYS_PER_MONTH),
    cappedLibraries: capped.length,
    projectionReached,
    reached: projectionReached || capped.length > 0,
  };
}
