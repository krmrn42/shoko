import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type Stripe from "stripe";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { DEFAULT_SPEND_CEILING_CENTS } from "./units";
import {
  billingThresholdCents,
  countPaidUsageInvoices,
  creditTier,
  isPaidRow,
  limitStopsGrowth,
  type SubscriptionRow,
} from "./limits";

/**
 * Stripe webhook handling (D18). The caller verifies the signature (stripe.ts); this
 * module only sees verified events.
 *
 * - Idempotent by event id: the event row is inserted in the same transaction as its
 *   effects, so a duplicate delivery (even a concurrent one) is a no-op and a failure
 *   rolls back so Stripe retries.
 * - Order-proof: an event is only a trigger. The handler fetches the subscription's current
 *   state from the Stripe API under a per-subscription lock and writes that, so events
 *   arriving late or out of order cannot move an organization back to an older state.
 */
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export interface WebhookDeps {
  retrieveSubscription(id: string): Promise<Stripe.Subscription>;
  /** Re-reads an invoice named by `invoice.paid` (N7: paid invoices set the limit's tier). */
  retrieveInvoice?(id: string): Promise<Stripe.Invoice>;
  /**
   * Sets the subscription's billing threshold: Stripe invoices mid-period once usage
   * reaches `amountCents` (N7).
   */
  setBillingThreshold?(subscriptionId: string, amountCents: number): Promise<void>;
  /** Cancels a second subscription for an organization that already pays. */
  cancelSubscription?(id: string): Promise<void>;
  logger?: Logger;
  now?: () => Date;
}

export type WebhookOutcome =
  | "applied"
  | "ignored"
  | "duplicate_event"
  | "unknown_organization"
  | "customer_mismatch"
  | "duplicate_subscription"
  | "other_subscription";

export interface WebhookResult {
  outcome: WebhookOutcome;
  organizationId?: string;
}

/** Event types the handler acts on. Everything else is recorded and ignored. */
export const HANDLED_EVENT_TYPES = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
  "invoice.payment_failed",
] as const;

const idOf = (v: string | { id: string } | null | undefined): string | null =>
  v == null ? null : typeof v === "string" ? v : v.id;

export async function handleStripeEvent(
  db: Database,
  event: Stripe.Event,
  deps: WebhookDeps,
): Promise<WebhookResult> {
  return db.transaction(async (tx) => {
    const E = schema.stripeEvents;
    const inserted = await tx
      .insert(E)
      .values({
        id: event.id,
        type: event.type,
        eventCreatedAt: new Date(event.created * 1000),
        outcome: "processing",
      })
      .onConflictDoNothing()
      .returning({ id: E.id });
    if (!inserted.length) return { outcome: "duplicate_event" as const };

    const result = await dispatch(tx, event, deps);
    await tx
      .update(E)
      .set({ outcome: result.outcome, organizationId: result.organizationId ?? null })
      .where(eq(E.id, event.id));
    deps.logger?.info("stripe event", {
      eventId: event.id,
      type: event.type,
      outcome: result.outcome,
      organizationId: result.organizationId,
    });
    return result;
  });
}

async function dispatch(tx: Tx, event: Stripe.Event, deps: WebhookDeps): Promise<WebhookResult> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      if (session.mode !== "subscription") return { outcome: "ignored" };
      const organizationId = session.metadata?.organization_id ?? session.client_reference_id;
      const subscriptionId = idOf(session.subscription);
      const customerId = idOf(session.customer);
      if (!organizationId || !subscriptionId || !customerId) return { outcome: "ignored" };
      return applyCheckout(tx, { organizationId, subscriptionId, customerId }, deps);
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
      return syncSubscription(tx, event.data.object.id, deps);
    case "invoice.paid": {
      const subscriptionId = idOf(event.data.object.parent?.subscription_details?.subscription);
      if (!subscriptionId) return { outcome: "ignored" };
      return syncSubscription(tx, subscriptionId, deps, undefined, event.data.object.id);
    }
    case "invoice.payment_failed": {
      const subscriptionId = idOf(event.data.object.parent?.subscription_details?.subscription);
      if (!subscriptionId) return { outcome: "ignored" };
      return syncSubscription(tx, subscriptionId, deps);
    }
    default:
      return { outcome: "ignored" };
  }
}

/**
 * Link an organization to the customer and subscription a Checkout session produced. Also
 * used by the success page (inside its own transaction), so the plan shows as paid even
 * before the webhook arrives.
 */
export async function applyCheckout(
  tx: Tx,
  input: { organizationId: string; subscriptionId: string; customerId: string },
  deps: WebhookDeps,
): Promise<WebhookResult> {
  const [org] = await tx
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, input.organizationId));
  if (!org) return { outcome: "unknown_organization" };
  const [row] = await tx
    .select()
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.organizationId, input.organizationId));
  // Shoko creates the customer before Checkout; a session for another customer is not ours.
  if (row?.stripeCustomerId && row.stripeCustomerId !== input.customerId) {
    deps.logger?.warn("checkout customer does not match the organization", {
      organizationId: input.organizationId,
    });
    return { outcome: "customer_mismatch", organizationId: input.organizationId };
  }
  return syncSubscription(tx, input.subscriptionId, deps, input.organizationId);
}

/**
 * Fetch the subscription's current state from Stripe and write it to its organization.
 * Must run inside a transaction: the per-subscription lock is held until it commits.
 * `paidInvoiceId` (from `invoice.paid`) is re-read from Stripe and counted toward the
 * spending limit's tier when it collected usage (N7).
 */
export async function syncSubscription(
  tx: Tx,
  subscriptionId: string,
  deps: WebhookDeps,
  organizationHint?: string,
  paidInvoiceId?: string,
): Promise<WebhookResult> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${subscriptionId}, 0))`);
  const sub = await deps.retrieveSubscription(subscriptionId);
  const customerId = idOf(sub.customer);
  const S = schema.subscriptions;

  let [row] = await tx.select().from(S).where(eq(S.stripeSubscriptionId, sub.id));
  if (!row && customerId)
    [row] = await tx.select().from(S).where(eq(S.stripeCustomerId, customerId));
  let organizationId = row?.organizationId;
  if (!organizationId) {
    const candidate = organizationHint ?? sub.metadata?.organization_id;
    if (candidate) {
      const [org] = await tx
        .select({ id: schema.organizations.id })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, candidate));
      organizationId = org?.id;
      if (organizationId) {
        [row] = await tx.select().from(S).where(eq(S.organizationId, organizationId));
      }
    }
  }
  if (!organizationId) {
    deps.logger?.warn("stripe subscription for no known organization", { subscriptionId });
    return { outcome: "unknown_organization" };
  }
  if (row?.stripeCustomerId && customerId && row.stripeCustomerId !== customerId) {
    return { outcome: "customer_mismatch", organizationId };
  }
  const heldBefore = await holdInForce(tx, organizationId, row);
  if (paidInvoiceId && deps.retrieveInvoice && customerId) {
    await recordPaidInvoice(
      tx,
      organizationId,
      customerId,
      await deps.retrieveInvoice(paidInvoiceId),
    );
  }

  const mapped = mapStatus(sub.status);
  if (row?.stripeSubscriptionId && row.stripeSubscriptionId !== sub.id) {
    if (isPaidRow(row)) {
      if (mapped.plan === "paid") {
        // A second Checkout completed for an organization that already pays: keep the
        // first subscription and cancel this one so the customer is not billed twice.
        deps.logger?.warn("second subscription for a paying organization; cancelling it", {
          organizationId,
          subscriptionId: sub.id,
        });
        await deps.cancelSubscription?.(sub.id);
        return { outcome: "duplicate_subscription", organizationId };
      }
      return { outcome: "other_subscription", organizationId };
    }
  }

  const now = deps.now?.() ?? new Date();
  const same = row?.stripeSubscriptionId === sub.id;
  // N7: an ending for non-payment starts the 14/30-day steps (limits.ts).
  const nonPayment = endedForNonPayment(sub);
  const endedForNonpaymentAt = nonPayment
    ? ((same ? row?.endedForNonpaymentAt : null) ??
      (sub.ended_at ? new Date(sub.ended_at * 1000) : now))
    : null;
  const item = sub.items?.data?.[0];
  const periodStart = item?.current_period_start
    ? new Date(item.current_period_start * 1000)
    : null;
  const periodEnd = item?.current_period_end ? new Date(item.current_period_end * 1000) : null;
  const paid = mapped.plan === "paid";
  const cancelAt = sub.cancel_at
    ? new Date(sub.cancel_at * 1000)
    : sub.cancel_at_period_end
      ? periodEnd
      : null;
  const values = {
    plan: mapped.plan,
    state: mapped.state,
    stripeStatus: sub.status,
    stripeCustomerId: customerId,
    stripeSubscriptionId: sub.id,
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    paidSince:
      row?.stripeSubscriptionId === sub.id && row.paidSince
        ? row.paidSince
        : new Date(sub.start_date * 1000),
    cancelAtPeriodEnd: paid && cancelAt !== null,
    cancelAt: paid ? cancelAt : null,
    endedAt: sub.ended_at ? new Date(sub.ended_at * 1000) : null,
    pastDueSince: mapped.state === "past_due" ? (row?.pastDueSince ?? now) : null,
    paymentFailedAt:
      mapped.state === "past_due"
        ? ((same ? row?.paymentFailedAt : null) ?? now)
        : nonPayment && same
          ? (row?.paymentFailedAt ?? row?.pastDueSince ?? null)
          : null,
    endedForNonpaymentAt,
    nonpaymentNoticeSentAt: nonPayment && same ? (row?.nonpaymentNoticeSentAt ?? null) : null,
    // F5: the payment history that sets the tier restarts at an ending for non-payment, and
    // a later subscription does not bring the old history back.
    creditHistorySince:
      endedForNonpaymentAt &&
      (!row?.creditHistorySince || endedForNonpaymentAt > row.creditHistorySince)
        ? endedForNonpaymentAt
        : (row?.creditHistorySince ?? null),
    spendCeilingCents: row
      ? (row.spendCeilingCents ?? (paid ? DEFAULT_SPEND_CEILING_CENTS : null))
      : paid
        ? DEFAULT_SPEND_CEILING_CENTS
        : null,
  } satisfies Partial<SubscriptionRow>;

  if (row) {
    await tx.update(S).set(values).where(eq(S.id, row.id));
  } else {
    await tx.insert(S).values({ organizationId, ...values });
  }

  // Review of #345: the N7 hold ended (the first usage invoice is paid, or a failing payment
  // recovered), so from now the limit no longer stops growth and the email is the owner's
  // only warning. An email this period was sent under the hold and said the limit stops
  // growth: the period's emails are due again, each under a new Resend key.
  const after = { plan: values.plan, state: values.state };
  if (
    heldBefore &&
    periodStart &&
    isPaidRow(after) &&
    !(await holdInForce(tx, organizationId, after))
  ) {
    await rearmBudgetAlerts(tx, organizationId, periodStart, now);
  }

  // N7: Stripe invoices mid-period once usage reaches the tier's amount. Set when it differs
  // (the update's own `customer.subscription.updated` then finds it equal: no loop). A
  // failure is logged, not thrown: the spending limit already enforces the tier, and the
  // plan must not stay unapplied because of it. The next event for the subscription retries.
  // F5: not while past due. The tier is frozen at the first one then (limits.ts,
  // creditTier), and lowering the threshold mid-period would only add failing invoices.
  if (paid && mapped.state === "active" && deps.setBillingThreshold) {
    const desired = billingThresholdCents(await countPaidUsageInvoices(tx, organizationId));
    if ((sub.billing_thresholds?.amount_gte ?? null) !== desired) {
      try {
        await deps.setBillingThreshold(sub.id, desired);
      } catch (error) {
        deps.logger?.warn("could not set the Stripe billing threshold", {
          organizationId,
          subscriptionId: sub.id,
          error,
        });
      }
    }
  }

  // Paying again ends the non-payment steps: withheld libraries are searchable at once.
  if (!nonPayment) {
    await tx
      .update(schema.libraries)
      .set({ withheldForNonpaymentAt: null })
      .where(
        and(
          eq(schema.libraries.organizationId, organizationId),
          isNotNull(schema.libraries.withheldForNonpaymentAt),
        ),
      );
  }

  // Upgrading takes effect at once: libraries held back by the free plan sync now.
  if (paid && !isPaidRow(row)) {
    await tx
      .update(schema.libraries)
      .set({ nextSyncAt: now })
      .where(
        and(
          eq(schema.libraries.organizationId, organizationId),
          isNull(schema.libraries.deletionRequestedAt),
          ne(schema.libraries.status, "paused"),
        ),
      );
  }
  return { outcome: "applied", organizationId };
}

/** Whether the N7 hold stops this organization's growth (`limitStopsGrowth`); off the paid plan, no. */
async function holdInForce(
  tx: Tx,
  organizationId: string,
  row: Pick<SubscriptionRow, "plan" | "state"> | null | undefined,
): Promise<boolean> {
  if (!isPaidRow(row)) return false;
  return limitStopsGrowth(await creditTier(tx, organizationId, row!));
}

/**
 * Make every owner's spending-limit email of the period due again (D32, review of #345):
 * not sent, not leased, and on the next key number, so Resend does not take the new email
 * for a repeat of the one sent under the hold. A tick sending under the old key at this
 * moment loses its lease; at worst both emails arrive, never neither.
 */
export async function rearmBudgetAlerts(
  tx: Tx,
  organizationId: string,
  periodStart: Date,
  now: Date,
): Promise<void> {
  const B = schema.budgetAlerts;
  await tx
    .update(B)
    .set({
      sentAt: null,
      attempt: sql`${B.attempt} + 1`,
      nextAttemptAt: now,
      keyUsedAt: null,
      keyMaybeTaken: false,
      sending: false,
      leaseToken: null,
    })
    .where(and(eq(B.organizationId, organizationId), eq(B.periodStart, periodStart)));
}

/** The usage product's fixed id (setup.ts creates it; `STRIPE_IDS.productId`). */
export const USAGE_PRODUCT_ID = "shoko_index";

/**
 * What an invoice charged for usage (the metered price on the usage product), in cents. The
 * $5 minimum is on its own product and is not usage.
 */
export function usageChargedCents(invoice: Stripe.Invoice): number {
  let cents = 0;
  for (const line of invoice.lines?.data ?? []) {
    const product = line.pricing?.price_details?.product;
    const id = typeof product === "string" ? product : (product as { id?: string } | undefined)?.id;
    if (id === USAGE_PRODUCT_ID) cents += line.amount;
  }
  return cents;
}

/**
 * Count a paid invoice toward the spending limit's tier (N7), once per invoice id. The tier
 * exists to show that the card pays for usage after the fact, so only an invoice that
 * proves it counts (security review F5): paid in full (`paid`, nothing remaining, money
 * collected), for this customer, not the Checkout invoice, and with a usage line above $0.
 * A renewal that only carries the next $5 in advance proves nothing about usage billed in
 * arrears, so it does not count; neither does one paid from credit alone.
 */
async function recordPaidInvoice(
  tx: Tx,
  organizationId: string,
  customerId: string,
  invoice: Stripe.Invoice,
): Promise<void> {
  if (invoice.status !== "paid") return;
  if (invoice.billing_reason === "subscription_create") return;
  if (!(invoice.amount_paid > 0) || invoice.amount_remaining !== 0) return;
  if (idOf(invoice.customer) !== customerId) return;
  if (!(usageChargedCents(invoice) > 0)) return;
  const paidAt = invoice.status_transitions?.paid_at;
  await tx
    .insert(schema.billingPaidInvoices)
    .values({
      stripeInvoiceId: invoice.id,
      organizationId,
      stripeSubscriptionId: idOf(invoice.parent?.subscription_details?.subscription),
      billingReason: invoice.billing_reason ?? null,
      amountPaidCents: invoice.amount_paid,
      paidAt: paidAt ? new Date(paidAt * 1000) : new Date(),
    })
    .onConflictDoNothing();
}

/**
 * Security review N7: the subscription ended because it was not paid. Stripe either
 * cancels it after the last retry (`cancellation_details.reason` `payment_failed`, or
 * `payment_disputed` after a chargeback) or leaves it `unpaid`, depending on the owner's
 * Dashboard setting (D18); both count. A voluntary cancellation does not.
 */
export function endedForNonPayment(
  sub: Pick<Stripe.Subscription, "status" | "cancellation_details">,
): boolean {
  if (sub.status === "unpaid") return true;
  if (sub.status !== "canceled" && sub.status !== "incomplete_expired") return false;
  const reason = sub.cancellation_details?.reason;
  return reason === "payment_failed" || reason === "payment_disputed";
}

/**
 * Stripe's subscription status to Shoko's plan and state. `unpaid` (Stripe stopped
 * retrying and left it open) is the end of the paid plan, like a cancellation for
 * non-payment (N7); paying the open invoice makes it `active` again.
 */
export function mapStatus(status: Stripe.Subscription.Status): {
  plan: "free" | "paid";
  state: SubscriptionRow["state"];
} {
  switch (status) {
    case "active":
    case "trialing":
      return { plan: "paid", state: "active" };
    case "past_due":
      return { plan: "paid", state: "past_due" };
    case "incomplete":
      return { plan: "free", state: "incomplete" };
    default:
      // canceled, incomplete_expired, paused, unpaid: back to free. Nothing is deleted, except
      // after an ending for non-payment (N7: endedForNonPayment, limits.ts).
      return { plan: "free", state: "canceled" };
  }
}
