import { and, eq, gt, inArray, lte } from "drizzle-orm";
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
 * runs it after the day's usage snapshot.
 *
 * - At most one per owner per period: a `budget_alerts` row (organization, period start,
 *   owner) is the claim, written before the send. Two ticks at once cannot both claim it.
 * - When Resend answered that it did not take the message (any HTTP error: 400, 422, 429,
 *   5xx), the claim is given back and the next tick tries again. A refusal (400, 422) may
 *   be the request's own fault, such as a wrong `EMAIL_FROM` that refuses every message, so
 *   it is retried too, and logged as an error for `watch`.
 * - When the outcome is unknown (a timeout or a dropped connection: Resend may have taken
 *   it), or the worker stops between the claim and the send, the claim stays and that
 *   owner is not emailed again this period: never twice was chosen over at least once
 *   (review M1). Logged as an error.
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

/** Fixed: the organization's name is untrusted text (review L1, N5), so it is not here. */
export const BUDGET_ALERT_SUBJECT =
  "Shoko: an organization you own is at its monthly spending limit";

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
    const alerted = new Set(
      (
        await db
          .select({ userId: B.userId })
          .from(B)
          .where(and(eq(B.organizationId, organizationId), eq(B.periodStart, periodStart!)))
      ).map((r) => r.userId),
    );
    const pending = members.filter(
      (m) => parseRoles(m.role).includes("owner") && !alerted.has(m.userId),
    );
    if (!pending.length) continue;

    const status = await budgetStatus(db, organizationId, now);
    if (!status?.reached) continue;
    const [org] = await db
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, organizationId));
    if (!org) continue;

    let sent = 0;
    for (const owner of pending) {
      if (attempts >= MAX_BUDGET_ALERTS_PER_TICK) break;
      const claimed = await db
        .insert(B)
        .values({ organizationId, userId: owner.userId, periodStart: status.period.start })
        .onConflictDoNothing()
        .returning({ userId: B.userId });
      if (!claimed.length) continue; // another tick has it
      attempts++;
      try {
        await deps.send(
          budgetAlertEmail({
            to: owner.email,
            organizationName: org.name,
            webUrl: deps.webUrl,
            status,
          }),
        );
        sent++;
      } catch (error) {
        result.failed++;
        // A send error without an HTTP status means Resend's answer never came: it may
        // have taken the message. Anything else was not sent.
        const status_ = error instanceof EmailSendError ? error.status : undefined;
        const unknown = error instanceof EmailSendError && status_ === undefined;
        if (unknown) {
          logger.error("budget alert may not have been delivered; not sent again this period", {
            organizationId,
            error: error.message,
          });
          continue;
        }
        await db
          .delete(B)
          .where(
            and(
              eq(B.organizationId, organizationId),
              eq(B.userId, owner.userId),
              eq(B.periodStart, status.period.start),
            ),
          );
        // EmailSendError never names the recipient.
        const fields = {
          organizationId,
          ...(status_ !== undefined ? { status: status_ } : {}),
          error: error instanceof Error ? error.message : "unknown error",
        };
        if (status_ === 400 || status_ === 422) {
          logger.error("budget alert refused by the email provider", fields);
        } else {
          logger.warn("budget alert not sent; tried again next tick", fields);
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
