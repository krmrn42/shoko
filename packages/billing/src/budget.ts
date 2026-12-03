import { and, eq, gte, isNull, like } from "drizzle-orm";
import { schema } from "@shoko/db";
import {
  accruedUnits,
  creditTier,
  effectiveCeilingCents,
  limitStopsGrowth,
  loadBillingState,
  spendingLimitPhrase,
  type CeilingTier,
  type DbOrTx,
} from "./limits";
import {
  ceilingShareUsed,
  dailyUnits,
  invoiceCents,
  nextPeriodUnits,
  projectWindow,
  remainingDays,
  type BillingWindow,
} from "./pricing";
import { MAX_SPEND_CEILING_CENTS, effectiveFrequency } from "./units";

/** Where a paid organization's bill for its current Stripe period stands against its limit. */
export interface BudgetStatus extends Omit<LimitStanding, "share"> {
  /** The Stripe period the projection is for. */
  period: BillingWindow;
  /** The limit in force: the owner's, capped by the payment history's tier (N7). */
  ceilingCents: number;
  /** The tier in force (N7); while `stopsGrowth`, its condition says when the hold ends. */
  tier: CeilingTier;
  /** The tier, when it holds the limit under the owner's own. */
  tierLimited: CeilingTier | null;
  /** This period: the closed days so far plus every remaining day at today's sizes. */
  projectedCents: number;
  /** A 30-day period at today's sizes. */
  nextPeriodCents: number;
}

/**
 * How the bill stands against the limit in force: the one rule for Billing, the banner and
 * the email (#277, #201). The invariant:
 *
 * - The limit is **reached** when this period's projection, or a 30-day period at today's
 *   size, leaves no room under it, by the sync's arithmetic (units, `ceilingShareUsed`). The
 *   second is the bill for growth late in a period, billed in full from the next one (#201).
 * - The limit **stops growth** only under the N7 hold (`limitStopsGrowth`): until the first
 *   invoice that charged for usage is paid, and while a payment is failing. Past the hold it
 *   is a budget: content past it is indexed and billed, and only the words say so.
 * - Content was **held back** when, under the hold, a library's last sync this period left
 *   content out at the limit in force. That is a fact about the last sync, not proof that
 *   there is no room now (what was left out is not stored), so nothing says that of it.
 * - The organization is at its limit (`reached`: the email, an error on Billing and the
 *   banner) when any of the three holds, and Billing and the email name which.
 */
export interface LimitStanding {
  /**
   * How much of the limit the larger of this period's projection and a 30-day period at
   * today's size takes, by the sync's arithmetic (`ceilingShareUsed`).
   */
  share: number;
  /** This period's projection leaves no room: at the $5 floor the minimum alone does not count. */
  projectionReached: boolean;
  /** A 30-day period at today's size leaves no room. */
  nextPeriodReached: boolean;
  /** The N7 hold is in force, so the limit stops growth (`limitStopsGrowth`). */
  stopsGrowth: boolean;
  /**
   * Under the hold only: libraries whose last sync, this period, left content out at the
   * limit in force now. One held back under a lower limit that the owner has since raised,
   * or before the hold ended, does not count.
   */
  cappedLibraries: number;
  /**
   * At the limit: either projection leaves no room, or a library was held back by it. Under
   * the hold the sync stops growth just under the limit (whole bytes, whole documents), so a
   * stopped organization's projection stays a hair under it and only the held-back library
   * says so.
   */
  reached: boolean;
}

/**
 * Where projections of `projectedUnits` for the period starting at `periodStart`, and of
 * `nextUnits` for a 30-day period at today's size, stand against `ceilingCents`. Billing's
 * notices and the spending-limit email both use it, so the page the email links to always
 * agrees with the email.
 */
export async function limitStanding(
  db: DbOrTx,
  organizationId: string,
  input: {
    ceilingCents: number;
    periodStart: Date;
    projectedUnits: number;
    nextUnits: number;
    stopsGrowth: boolean;
  },
): Promise<LimitStanding> {
  const L = schema.libraries;
  const capped = input.stopsGrowth
    ? await db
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
        )
    : [];
  const thisShare = ceilingShareUsed(input.projectedUnits, input.ceilingCents);
  const nextShare = ceilingShareUsed(input.nextUnits, input.ceilingCents);
  const projectionReached = thisShare >= 1;
  const nextPeriodReached = nextShare >= 1;
  return {
    share: Math.max(thisShare, nextShare),
    projectionReached,
    nextPeriodReached,
    stopsGrowth: input.stopsGrowth,
    cappedLibraries: capped.length,
    reached: projectionReached || nextPeriodReached || capped.length > 0,
  };
}

/**
 * The projections the Billing page shows, for a paid organization inside a Stripe period it
 * knows. Null for a free organization, and while the period is unknown or over (the
 * renewal's webhook has not arrived), so an alert is always tied to the period Stripe bills.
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
  const next = nextPeriodUnits(today);
  const { share: _share, ...standing } = await limitStanding(db, organizationId, {
    ceilingCents,
    periodStart: start,
    projectedUnits: projection.units,
    nextUnits: next,
    stopsGrowth: limitStopsGrowth(tier),
  });
  return {
    period,
    ceilingCents,
    tier,
    tierLimited,
    projectedCents: projection.cents,
    nextPeriodCents: invoiceCents(next),
    ...standing,
  };
}
