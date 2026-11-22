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
      data: [{ current_period_start: s(periodStart), current_period_end: s(periodEnd) }],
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

/** A paid (or not) invoice as `invoices.retrieve` returns it; only the fields Shoko reads. */
export function fakeInvoice(input: {
  id: string;
  subscription: string;
  customer: string;
  status?: Stripe.Invoice.Status;
  billingReason?: Stripe.Invoice.BillingReason;
  amountPaid?: number;
  amountRemaining?: number;
  /** The usage line's amount (product `shoko_index`); 0 for a $5-only renewal. */
  usageCents?: number;
  paidAt?: Date;
}): Stripe.Invoice {
  const usage = input.usageCents ?? 734;
  // As Stripe returns them (API 2026-10-28.endive): the minimum and the usage price are on
  // their own products, named in `pricing.price_details`.
  const line = (product: string, amount: number) => ({
    object: "line_item",
    amount,
    pricing: { type: "price_details", price_details: { product, price: `price_${product}` } },
  });
  return {
    id: input.id,
    object: "invoice",
    customer: input.customer,
    status: input.status ?? "paid",
    billing_reason: input.billingReason ?? "subscription_cycle",
    amount_paid: input.amountPaid ?? 500 + usage,
    amount_remaining: input.amountRemaining ?? 0,
    lines: {
      object: "list",
      has_more: false,
      data: [line("shoko_minimum", 500), line("shoko_index", usage)],
    },
    status_transitions: {
      paid_at: Math.floor((input.paidAt ?? new Date()).getTime() / 1000),
    },
    parent: {
      type: "subscription_details",
      subscription_details: { subscription: input.subscription, metadata: {} },
    },
  } as unknown as Stripe.Invoice;
}

/** A fake Stripe API: subscriptions and invoices as they are "now", and a record of calls. */
export function fakeStripeApi() {
  const subscriptions = new Map<string, Stripe.Subscription>();
  const invoices = new Map<string, Stripe.Invoice>();
  const calls = {
    retrieve: 0,
    cancelled: [] as string[],
    thresholds: [] as Array<{ subscription: string; amountCents: number }>,
  };
  return {
    subscriptions,
    invoices,
    calls,
    deps: {
      retrieveSubscription: async (id: string) => {
        calls.retrieve++;
        const s = subscriptions.get(id);
        if (!s) throw new Error(`no such subscription: ${id}`);
        return s;
      },
      // An invoice the test did not set up answers as an unpaid one, which never counts.
      retrieveInvoice: async (id: string) =>
        invoices.get(id) ??
        fakeInvoice({ id, subscription: "", customer: "", status: "open", amountPaid: 0 }),
      setBillingThreshold: async (subscription: string, amountCents: number) => {
        calls.thresholds.push({ subscription, amountCents });
        const s = subscriptions.get(subscription);
        if (s) {
          subscriptions.set(subscription, {
            ...s,
            billing_thresholds: { amount_gte: amountCents, reset_billing_cycle_anchor: false },
          });
        }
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
