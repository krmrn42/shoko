import { and, eq, gte, isNull, like } from "drizzle-orm";
import { schema } from "@shoko/db";
import {
  accruedUnits,
  creditTier,
  effectiveCeilingCents,
  loadBillingState,
  SPENDING_LIMIT_MARK,
  type CeilingTier,
  type DbOrTx,
} from "./limits";
import {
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
  /** Libraries whose last sync, this period, left content out at the limit. */
  cappedLibraries: number;
  /**
   * The projected bill has reached the limit. While the limit stops growth (D5), a sync
   * keeps the projection just under it and leaves the rest out, so a library it left content
   * out of this period counts as reaching it too.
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
        like(L.lastError, `%${SPENDING_LIMIT_MARK}%`),
        gte(L.lastSyncedAt, start),
      ),
    );

  return {
    period,
    ceilingCents,
    tierLimited,
    projectedCents: projection.cents,
    nextPeriodCents: invoiceCents(today * BILLING_DAYS_PER_MONTH),
    cappedLibraries: capped.length,
    reached: projection.cents >= ceilingCents || capped.length > 0,
  };
}
