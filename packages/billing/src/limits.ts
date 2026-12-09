import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { PAID_PLANS_ON_SALE } from "@shoko/config/paid-plans";
import {
  FREE_TIER,
  NONPAYMENT_DELETE_DAYS,
  NONPAYMENT_HIDE_DAYS,
  NONPAYMENT_MIN_NOTICE_DAYS,
  PAST_DUE_GRACE_DAYS,
  formatBytes,
} from "./units";
import { CANCELLED_SEARCHABLE_DAYS, CANCELLED_TEAM_SCHEDULE_FROM } from "./pricing";
import {
  resolveVolume,
  updatesHeldMessage,
  VOLUME_SWITCHES,
  type VolumeLimits,
  type VolumeSwitches,
} from "./volume";

/**
 * What an organization may do, from its `subscriptions` row (D6, D18, D33). A paid
 * organization is on Team; one without a row, or without Stripe configured, is on Free.
 */
export type SubscriptionRow = typeof schema.subscriptions.$inferSelect;

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
/**
 * A database handle or an open transaction: the sync engine re-reads the limits inside a
 * transaction that holds the pool's storage lock (second security review N10).
 */
export type DbOrTx = Database | Tx;

export interface BillingState {
  /** The plan in force now. */
  plan: "free" | "paid";
  row: SubscriptionRow | null;
  /** Paid, but payment has failed for longer than the grace period: nothing syncs. */
  syncSuspended: boolean;
  /** When syncing stops if the failed payment is not fixed (past due only). */
  graceEndsAt: Date | null;
  /**
   * N7: the non-payment steps. Past due: what happens if Stripe ends the subscription
   * unpaid (`ended` false). Ended for non-payment: the steps in force (`ended` true).
   */
  nonPayment: NonPaymentSchedule | null;
  /**
   * The steps in force after the paid plan ended, whatever ended it (`endingSchedule`): for
   * non-payment (D18), or a cancellation once its switch is on (D33). Null when nothing will
   * be hidden or deleted.
   */
  ending: EndingSchedule | null;
}

export interface NonPaymentSchedule {
  ended: boolean;
  /** Libraries over the free allowance stop being searchable. */
  hideAt: Date;
  /** ... and are deleted. */
  deleteAt: Date;
}

const DAY_MS = 24 * 60 * 60_000;
const later = (a: Date, b: Date) => (a > b ? a : b);

/**
 * Security review N7. After a paid plan ends for non-payment, libraries over the free
 * allowance stop being searchable 14 days after the first failed payment and are deleted
 * after 30, but never before the plan ended, and deletion never less than 7 days after it
 * (the owners are emailed when it ends). While payment is only failing, the same dates are
 * what the dashboard warns about.
 */
export function nonPaymentSchedule(
  row: Pick<
    SubscriptionRow,
    "plan" | "state" | "pastDueSince" | "paymentFailedAt" | "endedForNonpaymentAt"
  > | null,
): NonPaymentSchedule | null {
  if (!row) return null;
  if (row.endedForNonpaymentAt && row.plan === "free") {
    const ended = row.endedForNonpaymentAt;
    const base = row.paymentFailedAt ?? ended;
    return {
      ended: true,
      hideAt: later(new Date(base.getTime() + NONPAYMENT_HIDE_DAYS * DAY_MS), ended),
      deleteAt: later(
        new Date(base.getTime() + NONPAYMENT_DELETE_DAYS * DAY_MS),
        new Date(ended.getTime() + NONPAYMENT_MIN_NOTICE_DAYS * DAY_MS),
      ),
    };
  }
  const failed = row.paymentFailedAt ?? row.pastDueSince;
  if (isPaidRow(row) && row.state === "past_due" && failed) {
    return {
      ended: false,
      hideAt: new Date(failed.getTime() + NONPAYMENT_HIDE_DAYS * DAY_MS),
      deleteAt: new Date(failed.getTime() + NONPAYMENT_DELETE_DAYS * DAY_MS),
    };
  }
  return null;
}

/**
 * What happens to an organization's libraries over the free plan after its paid plan ended:
 * they stop being searchable at `hideAt` and are deleted at `deleteAt` (`librariesOverFreeAllowance`
 * as of `endedAt`). The owners are emailed when it ends.
 */
export interface EndingSchedule {
  reason: "nonpayment" | "cancelled";
  ended: true;
  endedAt: Date;
  hideAt: Date;
  deleteAt: Date;
}

type EndingRow = Pick<
  SubscriptionRow,
  | "plan"
  | "state"
  | "stripeStatus"
  | "pastDueSince"
  | "paymentFailedAt"
  | "endedForNonpaymentAt"
  | "endedAt"
  | "currentPeriodStart"
>;

/**
 * D33: a Team plan the owner cancelled ends at the end of its paid month (Stripe's
 * `ended_at`). Its content over the free plan stays searchable for 30 days, then follows the
 * non-payment schedule: hidden, then deleted as many days later as on non-payment (16). Only
 * for a plan whose last paid month started at or after `from` (`CANCELLED_TEAM_SCHEDULE_FROM`):
 * a team that paid for its last month under terms promising nothing is deleted keeps
 * everything (the terms: a change applies from the next billing period; #379 review, L3).
 * None while `from` is null, the switch being off.
 */
export function cancelledTeamSchedule(
  row: EndingRow | null,
  from: Date | null = CANCELLED_TEAM_SCHEDULE_FROM,
): EndingSchedule | null {
  if (!from || !row || row.plan !== "free" || row.endedForNonpaymentAt) return null;
  // A subscription that was paid and then cancelled; an unpaid Checkout expires instead.
  if (row.stripeStatus !== "canceled" || !row.endedAt) return null;
  if (!row.currentPeriodStart || row.currentPeriodStart < from) return null;
  const hideAt = new Date(row.endedAt.getTime() + CANCELLED_SEARCHABLE_DAYS * DAY_MS);
  return {
    reason: "cancelled",
    ended: true,
    endedAt: row.endedAt,
    hideAt,
    deleteAt: new Date(hideAt.getTime() + (NONPAYMENT_DELETE_DAYS - NONPAYMENT_HIDE_DAYS) * DAY_MS),
  };
}

/** The schedule in force after a paid plan ended: for non-payment (D18), else a cancellation (D33). */
export function endingSchedule(
  row: EndingRow | null,
  cancelledFrom: Date | null = CANCELLED_TEAM_SCHEDULE_FROM,
): EndingSchedule | null {
  const unpaid = nonPaymentSchedule(row);
  if (unpaid?.ended && row?.endedForNonpaymentAt) {
    return { reason: "nonpayment", endedAt: row.endedForNonpaymentAt, ...unpaid, ended: true };
  }
  return cancelledTeamSchedule(row, cancelledFrom);
}

const GRACE_MS = PAST_DUE_GRACE_DAYS * 24 * 60 * 60_000;

export function isPaidRow(row: Pick<SubscriptionRow, "plan" | "state"> | null | undefined) {
  return row?.plan === "paid" && (row.state === "active" || row.state === "past_due");
}

export function billingStateFromRow(row: SubscriptionRow | null, now: Date): BillingState {
  const paid = isPaidRow(row);
  const graceEndsAt =
    paid && row?.state === "past_due" && row.pastDueSince
      ? new Date(row.pastDueSince.getTime() + GRACE_MS)
      : null;
  return {
    plan: paid ? "paid" : "free",
    row,
    syncSuspended: graceEndsAt !== null && graceEndsAt <= now,
    graceEndsAt,
    nonPayment: nonPaymentSchedule(row),
    ending: endingSchedule(row),
  };
}

export async function loadBillingState(
  db: DbOrTx,
  organizationId: string,
  now: Date = new Date(),
): Promise<BillingState> {
  const [row] = await db
    .select()
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.organizationId, organizationId));
  return billingStateFromRow(row ?? null, now);
}

export async function isPaid(db: Database, organizationId: string): Promise<boolean> {
  return (await loadBillingState(db, organizationId)).plan === "paid";
}

/**
 * Limits for one sync slice. Free: 100 MB and three libraries, shared by every free
 * organization the same person created (security review H2), daily sync. Team: 1 GB across
 * the organization's libraries, any number of them (D33); nothing syncs once a failed
 * payment is past its grace period.
 *
 * At `maxOrgBytes` a sync does not stop: the engine skips what does not fit, still applies
 * deletions and changes that do not grow, and the library ends `limit_reached` with
 * `capMessage(notAdded)`. `blocked` stops the sync before it starts.
 */
export interface OrgLimits {
  plan: "free" | "paid";
  /** Max total stored bytes (this library plus `otherLibrariesBytes`), or null. */
  maxOrgBytes: number | null;
  /** Stored bytes of the other libraries counted against the same limit. */
  otherLibrariesBytes: number;
  /**
   * User-facing message for a sync that left `notAdded` new or grown documents out because
   * of `maxOrgBytes` (the library ends `limit_reached`).
   */
  capMessage: (notAdded: number) => string;
  /** Null when this library may sync; otherwise why not. */
  blocked: string | null;
  /**
   * D33, #374: the organization's two volume limits and their use. The engine takes each
   * changed document's bytes from `volume.updates` under the same lock as the storage cap.
   */
  volume: VolumeLimits;
  /** The sync's message for `held` changed documents the updates limit held back. */
  updatesMessage: (held: number) => string;
}

/**
 * An organization's two volume limits and their use (D33, #374): the one rule the worker's
 * sync (through `loadOrgLimits`) and the dashboard both read.
 */
export async function loadVolumeLimits(
  db: DbOrTx,
  organizationId: string,
  now: Date = new Date(),
  switches: VolumeSwitches = VOLUME_SWITCHES,
): Promise<VolumeLimits> {
  const billing = await loadBillingState(db, organizationId, now);
  return (await resolveVolume(db, organizationId, billing, now, switches)).volume;
}

const notAdded = (n: number) => `${n} new or grown document${n === 1 ? "" : "s"}`;
const STILL_APPLIED =
  "Everything already indexed stays searchable, and deletions and changes that fit are still applied.";

/** What a free sync says at the size cap. It offers the upgrade only while paid plans are on sale (#350). */
export function freeCapMessage(
  notAddedCount: number,
  shared = false,
  onSale = PAID_PLANS_ON_SALE,
): string {
  return `The free plan's ${formatBytes(FREE_TIER.maxStoredBytes)} of indexed text is full ${shared ? "across the free organizations created by the same person" : "for your organization"}, so this sync did not add ${notAdded(notAddedCount)}. ${STILL_APPLIED} To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams${onSale ? ", or upgrade to a paid plan" : ""}. The next sync adds what fits.`;
}

export const WITHHELD_MESSAGE =
  "The paid plan ended because payment failed, and this library is over the free plan, so it is not searchable and does not sync. Upgrade again in Settings, Billing to keep it, before it is deleted.";

/** D33, once its switch is on: a cancelled team's library over the free plan, 30 days on. */
export const CANCELLED_WITHHELD_MESSAGE = `The Team plan ended more than ${CANCELLED_SEARCHABLE_DAYS} days ago, and this library is over the free plan, so it is not searchable and does not sync. Subscribe again in Settings, Billing to keep it, before it is deleted, or delete libraries until the rest fits in the free plan.`;

/** What a Team sync says when the organization's 1 GB of text is full (D33). */
export function teamCapMessage(notAddedCount: number, limitBytes: number): string {
  return `The Team plan's ${formatBytes(limitBytes)} of indexed text is full for your organization, so this sync did not add ${notAdded(notAddedCount)}. ${STILL_APPLIED} To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams. The next sync adds what fits.`;
}

export const SUSPENDED_MESSAGE = `Payment failed more than ${PAST_DUE_GRACE_DAYS} days ago, so libraries do not sync. Everything indexed stays searchable. Update the card in Settings, Billing to sync again.`;

export async function loadOrgLimits(
  db: DbOrTx,
  organizationId: string,
  libraryId: string,
  now: Date = new Date(),
  switches: VolumeSwitches = VOLUME_SWITCHES,
): Promise<OrgLimits> {
  const billing = await loadBillingState(db, organizationId, now);
  const resolved = await resolveVolume(db, organizationId, billing, now, switches);
  const { volume } = resolved;
  const updatesMessage = (held: number) => updatesHeldMessage(volume, held);

  if (billing.plan === "free") {
    // The allowance is shared by every free organization the same person created, so
    // position and bytes are counted across that pool (security review H2).
    const pool = resolved.pool!;
    const position = pool.findIndex((l) => l.id === libraryId);
    const shared = new Set(pool.map((l) => l.organizationId)).size > 1;
    // N7: a library withheld after a non-payment ending does not sync either.
    const [self] = await db
      .select({ withheld: schema.libraries.withheldForNonpaymentAt })
      .from(schema.libraries)
      .where(eq(schema.libraries.id, libraryId));
    const blocked = self?.withheld
      ? billing.ending?.reason === "cancelled"
        ? CANCELLED_WITHHELD_MESSAGE
        : WITHHELD_MESSAGE
      : position >= FREE_TIER.maxLibraries
        ? `The free plan includes ${FREE_TIER.maxLibraries} libraries${shared ? " across the free organizations created by the same person" : ""}, and this is library number ${position + 1}. Upgrade, or delete a library, to sync it.`
        : null;
    return {
      plan: "free",
      maxOrgBytes: volume.stored.limitBytes,
      otherLibrariesBytes: pool
        .filter((l) => l.id !== libraryId)
        .reduce((s, l) => s + l.storedBytes, 0),
      capMessage: (n) => freeCapMessage(n, shared),
      blocked,
      volume,
      updatesMessage,
    };
  }

  // Team (D33): the organization's 1 GB across all its libraries, any number of them.
  const L = schema.libraries;
  const [others] = await db
    .select({ bytes: sql<string>`coalesce(sum(${L.storedBytes}), 0)::text` })
    .from(L)
    .where(
      and(eq(L.organizationId, organizationId), isNull(L.deletionRequestedAt), ne(L.id, libraryId)),
    );
  const limitBytes = volume.stored.limitBytes;
  return {
    plan: "paid",
    maxOrgBytes: limitBytes,
    otherLibrariesBytes: Number(others?.bytes ?? 0),
    capMessage: (n) => teamCapMessage(n, limitBytes),
    blocked: billing.syncSuspended ? SUSPENDED_MESSAGE : null,
    volume,
    updatesMessage,
  };
}
