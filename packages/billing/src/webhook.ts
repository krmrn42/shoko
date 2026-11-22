import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type Stripe from "stripe";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { DEFAULT_SPEND_CEILING_CENTS } from "./units";
import { isPaidRow, type SubscriptionRow } from "./limits";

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
    case "invoice.paid":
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
    pastDueSince: mapped.state === "past_due" ? (row?.pastDueSince ?? now) : null,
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

/** Stripe's subscription status to Shoko's plan and state. */
export function mapStatus(status: Stripe.Subscription.Status): {
  plan: "free" | "paid";
  state: SubscriptionRow["state"];
} {
  switch (status) {
    case "active":
    case "trialing":
      return { plan: "paid", state: "active" };
    case "past_due":
    case "unpaid":
      return { plan: "paid", state: "past_due" };
    case "incomplete":
      return { plan: "free", state: "incomplete" };
    default:
      // canceled, incomplete_expired, paused: back to free. Nothing is deleted.
      return { plan: "free", state: "canceled" };
  }
}
