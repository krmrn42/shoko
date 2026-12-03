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
export interface BudgetStatus extends Omit<LimitStanding, "share"> {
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
}

/**
 * How the projection stands against the limit in force: the one rule for Billing, the banner
 * and the email. The invariant (#277, review of #307): the limit is **reached** when the
 * projection leaves no room under it by the sync's own arithmetic; content was **held back**
 * when a library's last sync this period left content out at the limit in force. The
 * organization is at its limit (`reached`: the email, an error on Billing and the banner)
 * when either holds, and Billing and the email name which. A hold-back is a fact about the
 * last sync, not proof that there is no room now (what was left out is not stored), so
 * neither Billing nor the email says that of it.
 */
export interface LimitStanding {
  /** How much of the limit the projection takes, by the sync's arithmetic (`ceilingShareUsed`). */
  share: number;
  /** The projection alone leaves no room under the limit: at the $5 floor the minimum alone does not count. */
  projectionReached: boolean;
  /**
   * Libraries whose last sync, this period, left content out at the limit in force now. One
   * held back under a lower limit that the owner has since raised does not count.
   */
  cappedLibraries: number;
  /**
   * At the limit: the projection leaves no room, or a library was held back by it.
   * The sync stops growth just under the limit (whole bytes, whole documents), so a stopped
   * organization's projection stays a hair under it and only the held-back library says so.
   */
  reached: boolean;
}

/**
 * Issue #277: where a projection of `projectedUnits` for the period starting at `periodStart`
 * stands against `ceilingCents`. Billing's notices and the spending-limit email both use it,
 * so the page the email links to always agrees with the email.
 */
export async function limitStanding(
  db: DbOrTx,
  organizationId: string,
  input: { ceilingCents: number; periodStart: Date; projectedUnits: number },
): Promise<LimitStanding> {
  const L = schema.libraries;
  const capped = await db
    .select({ id: L.id })
    .from(L)
    .where(
      and(
        eq(L.organizationId, organizationId),
        isNull(L.deletionRequestedAt),
        eq(L.status, "limit_reached"),
        like(L.lastError, `%${spendingLimitPhrase(input.ceilingCents)}%`),
        gte(L.lastSyncedAt, input.periodStart),
      ),
    );
  const share = ceilingShareUsed(input.projectedUnits, input.ceilingCents);
  const projectionReached = share >= 1;
  return {
    share,
    projectionReached,
    cappedLibraries: capped.length,
    reached: projectionReached || capped.length > 0,
  };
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
  const standing = await limitStanding(db, organizationId, {
    ceilingCents,
    periodStart: start,
    projectedUnits: projection.units,
  });
  return {
    period,
    ceilingCents,
    tierLimited,
    projectedCents: projection.cents,
    nextPeriodCents: invoiceCents(today * BILLING_DAYS_PER_MONTH),
    cappedLibraries: standing.cappedLibraries,
    projectionReached: standing.projectionReached,
    reached: standing.reached,
  };
}
