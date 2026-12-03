import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { parseRoles } from "@shoko/access";
import type { EmailMessage } from "@shoko/auth/email";
import {
  budgetStatus,
  organizationNameLines,
  tierCondition,
  type BudgetStatus,
} from "@shoko/billing";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { CLAIM_LEASE_MS, sendOneAlert, type AlertRowStore } from "./budget-alert-send";

/**
 * Issues #277 and #201: each owner of a paid organization gets one email per Stripe period
 * when the projected bill for it, or for a 30-day period at today's size, first reaches the
 * spending limit, or the N7 hold held content back (`budgetStatus`, `reached`). The tick
 * runs it after the day's usage snapshot. D32 holds the rules; in short:
 *
 * - One `budget_alerts` row per owner and period. `sent_at` set means done. A tick takes a
 *   row only when its `next_attempt_at` has come, and first moves that on by CLAIM_LEASE_MS
 *   (the lease), so two ticks never send the same email at once.
 * - Every send carries a Resend idempotency key, and the key changes only when every send
 *   under it was answered "not taken": `budget-alert-send.ts` holds that state machine and
 *   D32's invariant (at most one email; one if Resend is healthy within the key's life).
 * - After a refusal (400, 422) the owner waits, so owners Resend keeps refusing cannot take
 *   every tick's sends from the others (review NEW-2). Refusals are logged as errors: a
 *   wrong `EMAIL_FROM` refuses every message (review L3).
 * - At most MAX_BUDGET_ALERTS_PER_TICK sends a tick, so a hanging Resend (10 s each) keeps
 *   the tick inside Cloud Scheduler's 180 s deadline; the rest go on the next tick.
 * - An owner who joins while the limit is reached gets it on the next tick.
 *
 * Logs carry the organization id, counts and Resend's status only: no address,
 * organization name or amount.
 */
export interface BudgetAlertDeps {
  db: Database;
  logger: Logger;
  send: (message: EmailMessage) => Promise<void>;
  /** The web app's public URL, for the link to Settings, Billing. */
  webUrl: string;
  /** The time now, read at each owner's claim; the tick's start when not given. */
  clock?: () => Date;
}

export const MAX_BUDGET_ALERTS_PER_TICK = 10;
export {
  CLAIM_LEASE_MS,
  KEY_REUSE_LIMIT_MS,
  REFUSAL_BACKOFF_MAX_MS,
  REFUSAL_BACKOFF_MS,
} from "./budget-alert-send";

/** Fixed: the organization's name is untrusted text (review L1, N5), so it is not here. */
export const BUDGET_ALERT_SUBJECT =
  "Shoko: the projected bill of an organization you own has reached its monthly spending limit";

/** Names no person: ids and the period only (it is sent to Resend as a header). */
export function budgetAlertKey(
  organizationId: string,
  periodStart: Date,
  userId: string,
  attempt: number,
): string {
  return `shoko-budget-alert/${organizationId}/${periodStart.toISOString()}/${userId}/${attempt}`;
}

export async function sendBudgetAlerts(
  deps: BudgetAlertDeps,
  now: Date,
): Promise<{ sent: number; failed: number }> {
  const { db, logger } = deps;
  const S = schema.subscriptions;
  const B = schema.budgetAlerts;
  const result = { sent: 0, failed: 0 };
  let attempts = 0;
  const paid = await db
    .select({ organizationId: S.organizationId, periodStart: S.currentPeriodStart })
    .from(S)
    .where(
      and(
        eq(S.plan, "paid"),
        inArray(S.state, ["active", "past_due"]),
        lte(S.currentPeriodStart, now),
        gt(S.currentPeriodEnd, now),
      ),
    );

  for (const { organizationId, periodStart } of paid) {
    if (attempts >= MAX_BUDGET_ALERTS_PER_TICK) break;
    const members = await db
      .select({ userId: schema.users.id, email: schema.users.email, role: schema.members.role })
      .from(schema.members)
      .innerJoin(schema.users, eq(schema.users.id, schema.members.userId))
      .where(eq(schema.members.organizationId, organizationId));
    // Owners not due now: done, or held by another tick, or waiting after a refusal.
    const notDue = new Set(
      (
        await db
          .select({ userId: B.userId })
          .from(B)
          .where(
            and(
              eq(B.organizationId, organizationId),
              eq(B.periodStart, periodStart!),
              or(isNotNull(B.sentAt), gt(B.nextAttemptAt, now)),
            ),
          )
      ).map((r) => r.userId),
    );
    const due = members.filter(
      (m) => parseRoles(m.role).includes("owner") && !notDue.has(m.userId),
    );
    if (!due.length) continue;

    const status = await budgetStatus(db, organizationId, now);
    if (!status?.reached) continue;
    const [org] = await db
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, organizationId));
    if (!org) continue;

    let sent = 0;
    for (const owner of due) {
      if (attempts >= MAX_BUDGET_ALERTS_PER_TICK) break;
      const row = and(
        eq(B.organizationId, organizationId),
        eq(B.userId, owner.userId),
        eq(B.periodStart, status.period.start),
      );
      await db
        .insert(B)
        .values({
          organizationId,
          userId: owner.userId,
          periodStart: status.period.start,
          nextAttemptAt: now,
        })
        .onConflictDoNothing();
      let lease: { token: string; attempt: number } | null = null;
      const store: AlertRowStore = {
        claim: async (at) => {
          // The lease: only one tick moves `next_attempt_at` past `at`, and its token is
          // the one later writes must match.
          const token = randomUUID();
          const [claimed] = await db
            .update(B)
            .set({ nextAttemptAt: new Date(at.getTime() + CLAIM_LEASE_MS), leaseToken: token })
            .where(and(row, isNull(B.sentAt), lte(B.nextAttemptAt, at)))
            .returning({
              attempt: B.attempt,
              keyUsedAt: B.keyUsedAt,
              keyMaybeTaken: B.keyMaybeTaken,
              sending: B.sending,
            });
          if (!claimed) return null;
          lease = { token, attempt: claimed.attempt };
          return claimed;
        },
        save: async (values) => {
          const { keyMaybeTaken, ...rest } = values;
          // `key_maybe_taken` is cleared only together with a new key; otherwise merged.
          const newKey = values.attempt !== undefined && values.attempt !== lease?.attempt;
          const written = await db
            .update(B)
            .set({
              ...rest,
              ...(keyMaybeTaken === undefined
                ? {}
                : { keyMaybeTaken: newKey ? false : sql`${B.keyMaybeTaken} or ${keyMaybeTaken}` }),
            })
            .where(and(row, eq(B.leaseToken, lease?.token ?? "")))
            .returning({ userId: B.userId });
          return written.length > 0;
        },
      };
      const message = budgetAlertEmail({
        to: owner.email,
        organizationName: org.name,
        webUrl: deps.webUrl,
        status,
      });
      const outcome = await sendOneAlert({
        store,
        clock: deps.clock ?? (() => now),
        logger,
        organizationId,
        send: (attempt) => {
          attempts++;
          return deps.send({
            ...message,
            idempotencyKey: budgetAlertKey(
              organizationId,
              status.period.start,
              owner.userId,
              attempt,
            ),
          });
        },
      });
      if (outcome === "sent") sent++;
      else if (outcome === "failed" || outcome === "ended") result.failed++;
    }
    result.sent += sent;
    if (sent) logger.info("budget alert sent", { organizationId, owners: sent });
  }
  return result;
}

const dollars = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const date = (d: Date) =>
  d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/**
 * The email, in `limitStanding`'s cases (#277, #201). The headline names which holds: this
 * period's projection reached the limit, a 30-day period at today's size reaches it (growth
 * late in a period, billed in full from the next one), or, under the N7 hold, the limit held
 * content back. "What happens now" says that growth is indexed and billed, except under the
 * hold, where it stops; of a hold-back it says only what is known, that the last sync left
 * content out and the next sync adds what fits (owner's decision on #277, review of #307).
 * It names no library, quotes no content, and shows the organization's name only quoted and
 * defused (review L1, N5).
 */
export function budgetAlertEmail(input: {
  to: string;
  organizationName: string;
  webUrl: string;
  status: BudgetStatus;
}): EmailMessage {
  const { status } = input;
  const billing = `${input.webUrl.replace(/\/+$/, "")}/app/settings/billing`;
  const ends = date(status.period.end);
  const tier = status.tierLimited;
  const condition = tier ? tierCondition(tier) : null;
  const atLimit = status.projectionReached || status.nextPeriodReached;
  const hold = status.tier.pastDue
    ? "While a payment is failing, the limit stops growth."
    : "Until the first monthly invoice is paid, a new paid organization's limit stops growth.";
  const afterHold = status.tier.pastDue
    ? ""
    : " After that, content past the limit is indexed and billed.";
  const lines = [
    ...organizationNameLines(input.organizationName),
    "",
    status.projectionReached
      ? "The projected bill for this billing period has reached the monthly spending limit."
      : status.nextPeriodReached
        ? "At today's size, the next billing period's bill reaches the monthly spending limit. Content added late in a period is billed in full from the next one."
        : "The monthly spending limit held back new content this billing period.",
    "",
    `Spending limit: ${dollars(status.ceilingCents)}`,
    `Projected bill for this period (ends ${ends}): ${dollars(status.projectedCents)}`,
    `Next period, if the indexed text stays at today's size: about ${dollars(status.nextPeriodCents)} for 30 days`,
    "",
    !status.stopsGrowth
      ? "What happens now: Shoko keeps indexing. New and grown documents are indexed and billed; the limit does not stop them. Everything indexed stays searchable. To lower the bill, delete or narrow a library, or sync it less often."
      : atLimit
        ? `What happens now: ${hold} New and grown documents are not indexed while they would take this period's bill, or 30 days at today's size, over the limit. Everything already indexed stays searchable. Deletions and changes that fit are still applied.${afterHold}`
        : `What happens now: ${hold} The last sync left out new or grown documents that would have taken the bill over the limit. The next sync adds what fits. Everything already indexed stays searchable. To make room, raise the limit, or delete or narrow a library.${afterHold}`,
    ...(condition
      ? [
          "",
          tier!.pastDue
            ? `The limit is at most $${(status.ceilingCents / 100).toFixed(0)} ${condition}; update the card in Settings, Billing to restore it.`
            : `A new paid organization's limit is at most $${(status.ceilingCents / 100).toFixed(0)} ${condition}.`,
        ]
      : []),
    "",
    `To change the limit, or to see what each library costs, open Settings, Billing: ${billing}`,
    "",
    "You get this email once per billing period, as an owner of the organization.",
    "",
    "Shoko",
  ];
  return { to: input.to, subject: BUDGET_ALERT_SUBJECT, text: lines.join("\n") };
}
