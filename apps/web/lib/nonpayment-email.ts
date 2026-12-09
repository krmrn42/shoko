import { and, eq, gte, isNotNull, isNull, or } from "drizzle-orm";
import { parseRoles } from "@shoko/access";
import type { EmailMessage } from "@shoko/auth/email";
import { neutralizeUntrustedName } from "@shoko/auth/invitation-email";
import {
  CANCELLED_TEAM_SCHEDULE_FROM,
  FREE_TIER,
  endingSchedule,
  formatBytes,
  librariesOverFreeAllowance,
  organizationNameLines,
  type EndingSchedule,
} from "@shoko/billing";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";

/**
 * Security review N7: one email to each owner when a paid plan ends for non-payment, with
 * the libraries over the free plan and the dates they stop being searchable and are
 * deleted. D33: the same when a cancelled Team plan ends, once its schedule is switched on
 * (`CANCELLED_TEAM_SCHEDULE_FROM`); while it is off a cancellation hides and deletes nothing,
 * so there is nothing to tell. The web app sends it, after each Stripe webhook (the ending
 * arrives as one). A row is claimed (`nonpayment_notice_sent_at`, the ending's notice) before
 * sending and released if sending fails; the webhook then answers 500, Stripe retries, and
 * the retry (a duplicate event) sends it. At least once: an owner may get it twice if a
 * second owner's send fails.
 */
export async function sendNonPaymentNotices(
  db: Database,
  input: {
    send: (message: EmailMessage) => Promise<void>;
    webUrl: string;
    logger?: Logger;
    now?: Date;
    /** D33: from when a cancelled team's schedule applies (tests); null: off. */
    cancelledScheduleFrom?: Date | null;
  },
): Promise<number> {
  const S = schema.subscriptions;
  const cancelledFrom =
    input.cancelledScheduleFrom !== undefined
      ? input.cancelledScheduleFrom
      : CANCELLED_TEAM_SCHEDULE_FROM;
  const pending = await db
    .select()
    .from(S)
    .where(
      and(
        eq(S.plan, "free"),
        isNull(S.nonpaymentNoticeSentAt),
        cancelledFrom
          ? or(
              isNotNull(S.endedForNonpaymentAt),
              and(eq(S.stripeStatus, "canceled"), gte(S.endedAt, cancelledFrom)),
            )
          : isNotNull(S.endedForNonpaymentAt),
      ),
    )
    .limit(20);
  let sent = 0;
  for (const row of pending) {
    const schedule = endingSchedule(row, cancelledFrom);
    if (!schedule) continue;
    const claimed = await db
      .update(S)
      .set({ nonpaymentNoticeSentAt: input.now ?? new Date() })
      .where(and(eq(S.id, row.id), isNull(S.nonpaymentNoticeSentAt)))
      .returning({ id: S.id });
    if (!claimed.length) continue;
    try {
      const messages = await noticeFor(db, row, schedule, input.webUrl);
      for (const m of messages) await input.send(m);
      sent += messages.length;
      input.logger?.info(
        schedule.reason === "nonpayment" ? "non-payment notice sent" : "cancelled plan notice sent",
        { organizationId: row.organizationId, owners: messages.length },
      );
    } catch (error) {
      await db.update(S).set({ nonpaymentNoticeSentAt: null }).where(eq(S.id, row.id));
      throw error;
    }
  }
  return sent;
}

const date = (d: Date) =>
  d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** Fixed: the organization's name is untrusted text (N5). */
export const NONPAYMENT_SUBJECT =
  "Shoko: the paid plan of an organization you own ended because payment failed";
export const CANCELLED_SUBJECT = "Shoko: the Team plan of an organization you own has ended";

async function noticeFor(
  db: Database,
  row: typeof schema.subscriptions.$inferSelect,
  schedule: EndingSchedule,
  webUrl: string,
): Promise<EmailMessage[]> {
  const [org] = await db
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, row.organizationId));
  if (!org) return [];
  const members = await db
    .select({ email: schema.users.email, role: schema.members.role })
    .from(schema.members)
    .innerJoin(schema.users, eq(schema.users.id, schema.members.userId))
    .where(eq(schema.members.organizationId, row.organizationId));
  const owners = members.filter((m) => parseRoles(m.role).includes("owner"));
  const over = await librariesOverFreeAllowance(db, row.organizationId, schedule.endedAt);
  const unpaid = schedule.reason === "nonpayment";
  const billing = `${webUrl.replace(/\/+$/, "")}/app/settings/billing`;
  const free = `${formatBytes(FREE_TIER.maxStoredBytes)} and ${FREE_TIER.maxLibraries} libraries, synced daily`;
  // N5 (issue #277 review, L1): names typed by owners and admins stay out of the subject,
  // and are quoted, labelled and defused in the body.
  const lines = [
    ...organizationNameLines(org.name),
    "",
    unpaid
      ? "The paid plan of this organization ended because the payment failed."
      : "The Team plan of this organization was cancelled and has ended.",
    "",
    `The free plan applies now: ${free}.`,
    "",
    ...(over.length
      ? [
          "These libraries are over the free plan (names as typed in the organization):",
          ...over.map((l) => `- "${neutralizeUntrustedName(l.name)}"`),
          "",
          unpaid
            ? `They stop being searchable on ${date(schedule.hideAt)} and are deleted on ${date(schedule.deleteAt)}.`
            : `They stay searchable until ${date(schedule.hideAt)}, then stop being searchable, and are deleted on ${date(schedule.deleteAt)}.`,
          `To keep them, ${unpaid ? "upgrade" : "subscribe"} again in Settings, Billing before then: ${billing}`,
          "Or delete libraries until the rest fits in the free plan.",
        ]
      : ["Everything in it fits in the free plan, so nothing is withheld or deleted."]),
    "",
    "Shoko",
  ];
  return owners.map((o) => ({
    to: o.email,
    subject: unpaid ? NONPAYMENT_SUBJECT : CANCELLED_SUBJECT,
    text: lines.join("\n"),
  }));
}
