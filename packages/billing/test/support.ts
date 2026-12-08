import type Stripe from "stripe";
import { schema, type Database } from "@shoko/db";

/** Minimal Stripe objects for tests: only the fields the billing code reads. */
export function fakeSubscription(input: {
  id: string;
  customer: string;
  status: Stripe.Subscription.Status;
  organizationId?: string;
  start?: Date;
  periodStart?: Date;
  periodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  cancelAt?: Date | null;
  /** `cancellation_details.reason` (N7: `payment_failed` is a non-payment ending). */
  cancellationReason?: Stripe.Subscription.CancellationDetails.Reason | null;
  endedAt?: Date | null;
  /** The items' prices and quantities; Team's one $20 item by default. */
  items?: Array<{
    product: string;
    lookupKey?: string | null;
    quantity?: number;
    unitAmount?: number | null;
    usageType?: "licensed" | "metered";
    interval?: "month" | "year";
  }>;
}): Stripe.Subscription {
  const start = input.start ?? new Date("2026-11-10T09:30:00Z");
  const periodStart = input.periodStart ?? start;
  const periodEnd = input.periodEnd ?? new Date("2026-12-10T09:30:00Z");
  const s = (d: Date) => Math.floor(d.getTime() / 1000);
  return {
    id: input.id,
    object: "subscription",
    customer: input.customer,
    status: input.status,
    start_date: s(start),
    cancel_at: input.cancelAt ? s(input.cancelAt) : null,
    cancel_at_period_end: input.cancelAtPeriodEnd ?? false,
    cancellation_details: {
      comment: null,
      feedback: null,
      reason: input.cancellationReason ?? null,
    },
    ended_at: input.endedAt ? s(input.endedAt) : null,
    metadata: input.organizationId ? { organization_id: input.organizationId } : {},
    items: {
      object: "list",
      // What Checkout makes (D33): one item, Team's licensed $20 monthly price.
      data: (
        input.items ?? [
          { product: "shoko_team", lookupKey: "shoko_team_monthly_v1", unitAmount: 2000 },
        ]
      ).map((i, n) => ({
        price: {
          id: `price_${i.lookupKey ?? n}`,
          product: i.product,
          lookup_key: i.lookupKey ?? null,
          unit_amount: i.unitAmount ?? null,
          recurring: {
            interval: i.interval ?? "month",
            interval_count: 1,
            usage_type: i.usageType ?? "licensed",
          },
        },
        quantity: i.quantity ?? 1,
        current_period_start: s(periodStart),
        current_period_end: s(periodEnd),
      })),
    },
  } as unknown as Stripe.Subscription;
}

let seq = 0;
export function fakeEvent(
  type: string,
  object: Record<string, unknown>,
  options: { id?: string; created?: Date } = {},
): Stripe.Event {
  seq += 1;
  return {
    id: options.id ?? `evt_test_${seq}_${Math.random().toString(36).slice(2, 8)}`,
    object: "event",
    type,
    api_version: "2026-10-28.endive",
    created: Math.floor((options.created ?? new Date()).getTime() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: { object },
  } as unknown as Stripe.Event;
}

export function checkoutCompleted(input: {
  organizationId: string;
  customer: string;
  subscription: string;
}) {
  return {
    id: `cs_test_${Math.random().toString(36).slice(2, 10)}`,
    object: "checkout.session",
    mode: "subscription",
    status: "complete",
    client_reference_id: input.organizationId,
    metadata: { organization_id: input.organizationId },
    customer: input.customer,
    subscription: input.subscription,
  };
}

export function invoiceFor(subscription: string) {
  return {
    id: `in_test_${Math.random().toString(36).slice(2, 10)}`,
    object: "invoice",
    parent: { type: "subscription_details", subscription_details: { subscription, metadata: {} } },
  };
}

/** A fake Stripe API: subscriptions as they are "now", and a record of calls. */
export function fakeStripeApi() {
  const subscriptions = new Map<string, Stripe.Subscription>();
  const calls = {
    retrieve: 0,
    cancelled: [] as string[],
  };
  return {
    subscriptions,
    calls,
    deps: {
      retrieveSubscription: async (id: string) => {
        calls.retrieve++;
        const s = subscriptions.get(id);
        if (!s) throw new Error(`no such subscription: ${id}`);
        return s;
      },
      cancelSubscription: async (id: string) => {
        calls.cancelled.push(id);
      },
    },
  };
}

export async function subscriptionOf(db: Database, organizationId: string) {
  const { eq } = await import("drizzle-orm");
  const [row] = await db
    .select()
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.organizationId, organizationId));
  return row;
}
