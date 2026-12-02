import { and, eq, gt, inArray, lte } from "drizzle-orm";
import { parseRoles } from "@shoko/access";
import { EmailSendError, type EmailMessage } from "@shoko/auth/email";
import { budgetStatus, tierCondition, type BudgetStatus } from "@shoko/billing";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";

/**
 * Issue #277: each owner of a paid organization gets one email when the projected bill for
 * the current Stripe period first reaches the spending limit (`budgetStatus`). The tick
 * runs it after the day's usage snapshot.
 *
 * - At most one per owner per period: a `budget_alerts` row (organization, period start,
 *   owner) is the claim, written before the send. Two ticks at once cannot both claim it.
 * - A send that fails for a reason that may pass (Resend unreachable, failing, rate
 *   limiting) deletes the claim, so the next tick tries again. A message Resend refused
 *   outright (400, 422) keeps its claim: trying again would be refused again.
 * - If the worker stops between the claim and the send, that owner is not emailed this
 *   period: never twice was chosen over at least once.
 * - An owner who joins while the limit is reached gets it on the next tick.
 *
 * Logs carry the organization id and counts only: no address, organization name or amount.
 */
export interface BudgetAlertDeps {
  db: Database;
  logger: Logger;
  send: (message: EmailMessage) => Promise<void>;
  /** The web app's public URL, for the link to Settings, Billing. */
  webUrl: string;
}

export async function sendBudgetAlerts(
  deps: BudgetAlertDeps,
  now: Date,
): Promise<{ sent: number; failed: number }> {
  const { db, logger } = deps;
  const S = schema.subscriptions;
  const B = schema.budgetAlerts;
  const result = { sent: 0, failed: 0 };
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
      const claimed = await db
        .insert(B)
        .values({ organizationId, userId: owner.userId, periodStart: status.period.start })
        .onConflictDoNothing()
        .returning({ userId: B.userId });
      if (!claimed.length) continue; // another tick has it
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
        const refused = error instanceof EmailSendError && !error.outage;
        if (!refused) {
          await db
            .delete(B)
            .where(
              and(
                eq(B.organizationId, organizationId),
                eq(B.userId, owner.userId),
                eq(B.periodStart, status.period.start),
              ),
            );
        }
        // EmailSendError never names the recipient.
        logger.warn("budget alert not sent", {
          organizationId,
          retry: !refused,
          error: error instanceof Error ? error.message : "unknown error",
        });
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
 * waits for the next period or a higher limit. It names no library and quotes no content.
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
    `The projected bill of ${input.organizationName} for this billing period has reached its monthly spending limit.`,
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
  return {
    to: input.to,
    subject: `Shoko: ${input.organizationName} reached its monthly spending limit`,
    text: lines.join("\n"),
  };
}
