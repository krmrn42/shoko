import { and, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { parseRoles } from "@shoko/access";
import { EmailSendError, type EmailMessage } from "@shoko/auth/email";
import {
  budgetStatus,
  organizationNameLines,
  tierCondition,
  type BudgetStatus,
} from "@shoko/billing";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";

/**
 * Issue #277: each owner of a paid organization gets one email when the projected bill for
 * the current Stripe period first reaches the spending limit (`budgetStatus`). The tick
 * runs it after the day's usage snapshot. D32 holds the rules; in short:
 *
 * - One `budget_alerts` row per owner and period. `sent_at` set means done. A tick takes a
 *   row only when its `next_attempt_at` has come, and first moves that on by CLAIM_LEASE_MS
 *   (the lease), so two ticks never send the same email at once.
 * - Every send carries a Resend idempotency key: organization, period, owner and the row's
 *   `attempt`. Resend sends at most one email per key for 24 hours.
 * - No answer (a timeout or a dropped connection; Resend may or may not have taken it), or
 *   a worker that stopped mid-send: the next tick sends again with the same key. If Resend
 *   took the first, it answers the repeat without sending (same text) or with 409
 *   `invalid_idempotent_request` (the numbers changed meanwhile); that 409, or a key first
 *   used more than KEY_REUSE_LIMIT_MS ago, ends it as "may have been sent", logged as an
 *   error. Never twice (review M1), and a send that never reached Resend is not lost
 *   (review NEW-1).
 * - Resend answered that it did not take it (any other HTTP error): the next attempt gets a
 *   new key. After a 429 or 5xx, on the next tick. After a refusal (400, 422) the owner
 *   waits REFUSAL_BACKOFF_MS, doubling up to REFUSAL_BACKOFF_MAX_MS, so owners Resend keeps
 *   refusing cannot take every tick's sends from the others (review NEW-2). Refusals are
 *   logged as errors: a wrong `EMAIL_FROM` refuses every message (review L3).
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
}

export const MAX_BUDGET_ALERTS_PER_TICK = 10;
const MINUTE = 60_000;
/** How long a tick holds an owner's email while it sends it. Far above one send's 10 s. */
export const CLAIM_LEASE_MS = 15 * MINUTE;
/** Resend keeps a key 24 hours; a key first used longer ago than this is not used again. */
export const KEY_REUSE_LIMIT_MS = 23 * 60 * MINUTE;
/** The wait after Resend's first refusal for an owner, doubled after each one, up to the max. */
export const REFUSAL_BACKOFF_MS = 15 * MINUTE;
export const REFUSAL_BACKOFF_MAX_MS = 60 * MINUTE;

/** Fixed: the organization's name is untrusted text (review L1, N5), so it is not here. */
export const BUDGET_ALERT_SUBJECT =
  "Shoko: an organization you own is at its monthly spending limit";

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
      const settle = (values: Partial<typeof B.$inferInsert>) =>
        db.update(B).set(values).where(row);
      await db
        .insert(B)
        .values({
          organizationId,
          userId: owner.userId,
          periodStart: status.period.start,
          nextAttemptAt: now,
        })
        .onConflictDoNothing();
      // The lease: only one tick moves `next_attempt_at` past now.
      const [claim] = await db
        .update(B)
        .set({
          nextAttemptAt: new Date(now.getTime() + CLAIM_LEASE_MS),
          keyUsedAt: sql`coalesce(${B.keyUsedAt}, ${now.toISOString()}::timestamptz)`,
        })
        .where(and(row, isNull(B.sentAt), lte(B.nextAttemptAt, now)))
        .returning({ attempt: B.attempt, keyUsedAt: B.keyUsedAt });
      if (!claim) continue; // another tick has it
      if (claim.keyUsedAt!.getTime() <= now.getTime() - KEY_REUSE_LIMIT_MS) {
        // An earlier send with this key had no answer, and Resend has forgotten the key by
        // now: sending again could deliver a second email.
        await settle({ sentAt: now });
        result.failed++;
        logger.error("budget alert may have been delivered; not sent again this period", {
          organizationId,
          reason: "the idempotency key of an unanswered send is too old to use again",
        });
        continue;
      }
      attempts++;
      try {
        await deps.send({
          ...budgetAlertEmail({
            to: owner.email,
            organizationName: org.name,
            webUrl: deps.webUrl,
            status,
          }),
          idempotencyKey: budgetAlertKey(
            organizationId,
            status.period.start,
            owner.userId,
            claim.attempt,
          ),
        });
        await settle({ sentAt: now });
        sent++;
      } catch (error) {
        result.failed++;
        // EmailSendError never names the recipient.
        const e = error instanceof EmailSendError ? error : undefined;
        const fields = {
          organizationId,
          ...(e?.status !== undefined ? { status: e.status } : {}),
          error: error instanceof Error ? error.message : "unknown error",
        };
        if (e?.code === "invalid_idempotent_request") {
          // Resend took an earlier send with this key (when the numbers were different).
          await settle({ sentAt: now });
          logger.error("budget alert may have been delivered; not sent again this period", {
            ...fields,
            reason: "Resend already has a message under this idempotency key",
          });
        } else if (e?.status === undefined || e.code === "concurrent_idempotent_requests") {
          // No answer, or Resend is still on an earlier send with this key: maybe taken.
          // The same key next tick sends it once at most.
          await settle({ nextAttemptAt: now });
          logger.warn(
            "budget alert: no answer from the email provider; tried again next tick",
            fields,
          );
        } else {
          // Resend answered that it did not take it: a new key next time.
          const refused = e.status === 400 || e.status === 422;
          const wait = refused
            ? Math.min(REFUSAL_BACKOFF_MS * 2 ** claim.attempt, REFUSAL_BACKOFF_MAX_MS)
            : 0;
          await settle({
            attempt: claim.attempt + 1,
            keyUsedAt: null,
            nextAttemptAt: new Date(now.getTime() + wait),
          });
          if (refused) logger.error("budget alert refused by the email provider", fields);
          else logger.warn("budget alert not sent; tried again next tick", fields);
        }
      }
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
 * The email. While the limit stops growth (D5), "what happens now" is that new content
 * waits for the next period or a higher limit. The headline says what the numbers show:
 * the projection reached the limit, or the limit held content back (review L2). It names
 * no library, quotes no content, and shows the organization's name only quoted and defused
 * (review L1, N5).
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
  const lines = [
    ...organizationNameLines(input.organizationName),
    "",
    status.projectionReached
      ? "The projected bill for this billing period has reached the monthly spending limit."
      : "The monthly spending limit held back new content this billing period: adding it would take the projected bill over the limit.",
    "",
    `Spending limit: ${dollars(status.ceilingCents)}`,
    `Projected bill for this period (ends ${ends}): ${dollars(status.projectedCents)}`,
    `Next period, if the indexed text stays at today's size: about ${dollars(status.nextPeriodCents)} for 30 days`,
    "",
    `What happens now: New and grown documents are not indexed until the next period starts on ${ends}, or until an owner raises the limit. Everything already indexed stays searchable. Deletions and changes that fit are still applied.`,
    ...(condition
      ? [
          "",
          tier!.pastDue
            ? `The limit is at most $${(status.ceilingCents / 100).toFixed(0)} ${condition}; update the card in Settings, Billing to restore it.`
            : `A new paid organization's limit is at most $${(status.ceilingCents / 100).toFixed(0)} ${condition}.`,
        ]
      : []),
    "",
    `To raise the limit, or to see what each library costs, open Settings, Billing: ${billing}`,
    "",
    "You get this email once per billing period, as an owner of the organization.",
    "",
    "Shoko",
  ];
  return { to: input.to, subject: BUDGET_ALERT_SUBJECT, text: lines.join("\n") };
}
