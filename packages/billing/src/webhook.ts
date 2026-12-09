import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type Stripe from "stripe";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { isPaidRow, type SubscriptionRow } from "./limits";
import { STRIPE_IDS } from "./stripe-ids";

/**
 * Stripe webhook handling (D18, D33: a paid subscription is the Team plan). The caller verifies the signature (stripe.ts); this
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
  | "other_subscription"
  | "other_price";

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
      return syncSubscription(tx, subscriptionId, deps);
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
 */
export async function syncSubscription(
  tx: Tx,
  subscriptionId: string,
  deps: WebhookDeps,
  organizationHint?: string,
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
  // D33: Team is the only plan Shoko sells, and only a Team subscription makes an
  // organization paid (#379 review, L1). A subscription that is not Team's (D5's, or one
  // edited or made by hand in the Dashboard) is logged; Shoko never cancels it.
  // - Another subscription than the organization's own: nothing is written.
  // - The organization's own (it was Team, then edited): its status, period and ending are
  //   still applied, so a cancellation or an ending for non-payment always takes effect, but
  //   its plan is Free (#379 review, M1). Never an earlier state of it left in force.
  const team = isTeamSubscription(sub);
  if (!team) {
    deps.logger?.warn("stripe subscription not on Team's product; never applied as paid", {
      organizationId,
      subscriptionId: sub.id,
    });
    if (row?.stripeSubscriptionId !== sub.id) return { outcome: "other_price", organizationId };
  }
  const status = mapStatus(sub.status);
  const mapped = team ? status : { ...status, plan: "free" as const };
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
    // The owners' email about an ending (non-payment, or a cancelled team's schedule) is
    // sent once per subscription that ended; a new subscription starts without one.
    nonpaymentNoticeSentAt:
      same && !paid && (nonPayment || sub.ended_at) ? (row?.nonpaymentNoticeSentAt ?? null) : null,
  } satisfies Partial<SubscriptionRow>;

  if (row) {
    await tx.update(S).set(values).where(eq(S.id, row.id));
  } else {
    await tx.insert(S).values({ organizationId, ...values });
  }

  // Paying again ends the steps that follow an ending (non-payment, or a cancelled team's):
  // withheld libraries are searchable at once. Nothing else gives them back: an event about
  // the subscription that ended must not, or the tick would hide them again minutes later.
  if (paid) {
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
  return { outcome: team ? "applied" : "other_price", organizationId };
}

/**
 * D33 (#379 review, L1, M1): a subscription is Team's when its one item is one Team: a
 * licensed monthly price of Team's product (`shoko_team`), quantity 1. By the product, not
 * the price's lookup key, which setup moves to a new price when Team's definition changes
 * while existing subscriptions keep theirs.
 */
export function isTeamSubscription(sub: Pick<Stripe.Subscription, "items">): boolean {
  const items = sub.items?.data ?? [];
  if (items.length !== 1) return false;
  const { price, quantity } = items[0]!;
  const product = typeof price?.product === "string" ? price.product : price?.product?.id;
  return (
    product === STRIPE_IDS.productId &&
    price.recurring?.usage_type === "licensed" &&
    price.recurring.interval === "month" &&
    (quantity ?? 1) === 1
  );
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
