import Stripe from "stripe";
import type { Logger } from "@shoko/config/logger";
import type { WebhookDeps } from "./webhook";

/**
 * The Stripe side of billing (D18), behind one small gateway so the web app and tests do
 * not touch the SDK directly. Every call uses the SDK's pinned API version, which is also
 * the version the setup script gives the webhook endpoint, so event payloads match the
 * types here.
 */
export { Stripe };

export const STRIPE_API_VERSION = Stripe.API_VERSION;

/** Fixed identifiers the setup script creates or finds (setup.ts). */
export const STRIPE_IDS = {
  /** Team's product. Custom product id: Stripe allows choosing it, which makes setup idempotent. */
  productId: "shoko_team",
  /**
   * Team's price (STRIPE_PRICE_ID, D33): $20 a month, licensed, billed in advance, so
   * Checkout charges the first month at once and each renewal the next one's.
   */
  priceLookupKey: "shoko_team_monthly_v1",
  /** Metadata marker on the portal configuration and webhook endpoint. */
  metadataKey: "shoko",
} as const;

export interface StripeSettings {
  secretKey: string;
  /** Team's price; Checkout refuses to start unless it is the one setup made (`checkoutPrice`). */
  priceId: string | null;
  webhookSecret: string | null;
  portalConfigurationId: string | null;
  automaticTax: boolean;
  /** The secret key's mode; webhook events from the other mode are refused (N9). */
  mode: "test" | "live";
}

/**
 * A correctly signed event whose `livemode` does not match the configured key (security
 * review N9). Signing secrets are per mode, so this only happens when a test-mode secret
 * sits next to a live key or the other way round; the event is refused either way.
 */
export class WebhookModeMismatchError extends Error {
  constructor(readonly eventLivemode: boolean) {
    super(`webhook event livemode=${eventLivemode} does not match the configured key`);
    this.name = "WebhookModeMismatchError";
  }
}

export function createStripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey, {
    maxNetworkRetries: 2,
    timeout: 20_000,
    appInfo: { name: "Shoko" },
  });
}

export interface CheckoutSessionInfo {
  organizationId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  complete: boolean;
}

export interface BillingGateway {
  createCustomer(input: { organizationId: string; name: string; email: string }): Promise<string>;
  createCheckoutSession(input: {
    customerId: string;
    organizationId: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<string>;
  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<string>;
  retrieveCheckoutSession(id: string): Promise<CheckoutSessionInfo>;
  /** Verifies the `Stripe-Signature` header against the raw body; throws if it does not match. */
  verifyWebhook(rawBody: string, signature: string): Promise<Stripe.Event>;
  webhookDeps(logger?: Logger): WebhookDeps;
  /**
   * Security review N8: cancel a subscription now because its organization is being
   * deleted, with no final invoice (`invoice_now: false`: Team has no usage to bill) and no
   * credit for the rest of the month (`prorate: false`: it was paid in advance, and the
   * terms say fees paid are not refunded). Already ended is fine. Throws when Stripe refuses
   * or cannot be reached.
   */
  cancelSubscriptionNow(subscriptionId: string): Promise<void>;
  /**
   * Security review F5: invoices the customer still owes (`open` or `uncollectible`). A new
   * Checkout is refused while there are any, so a defaulted organization pays them first.
   */
  unpaidInvoices(customerId: string): Promise<UnpaidInvoice[]>;
}

export interface UnpaidInvoice {
  id: string;
  status: "open" | "uncollectible";
  amountDueCents: number;
  /** Stripe's hosted page where the invoice can be paid. */
  payUrl: string | null;
}

const idOf = (v: string | { id: string } | null | undefined) =>
  v == null ? null : typeof v === "string" ? v : v.id;

export function createBillingGateway(settings: StripeSettings, client?: Stripe): BillingGateway {
  const stripe = client ?? createStripeClient(settings.secretKey);
  return {
    async createCustomer({ organizationId, name, email }) {
      const customer = await stripe.customers.create(
        { name, email, metadata: { organization_id: organizationId } },
        // Two clicks in a row create one customer, not two.
        { idempotencyKey: `shoko-customer-${organizationId}` },
      );
      return customer.id;
    },

    async createCheckoutSession({ customerId, organizationId, successUrl, cancelUrl }) {
      if (!settings.priceId) throw new Error("STRIPE_PRICE_ID is not set");
      const priceId = await checkoutPrice(stripe, settings.priceId);
      const tax = settings.automaticTax;
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        // Payment methods come from the Dashboard (Settings > Payment methods); the API
        // refuses `payment_method_types` on this version. Keep only card there (owner action).
        customer: customerId,
        client_reference_id: organizationId,
        // D33: one Team, $20 a month, licensed and billed in advance, so Checkout charges the
        // first month at once. Nothing is metered.
        line_items: [{ price: priceId, quantity: 1 }],
        metadata: { organization_id: organizationId },
        subscription_data: { metadata: { organization_id: organizationId } },
        success_url: successUrl,
        cancel_url: cancelUrl,
        automatic_tax: { enabled: tax },
        billing_address_collection: tax ? "required" : "auto",
        ...(tax
          ? {
              customer_update: { address: "auto", name: "auto" },
              tax_id_collection: { enabled: true },
            }
          : {}),
      });
      if (!session.url) throw new Error("Stripe returned a Checkout session without a URL");
      return session.url;
    },

    async createPortalSession({ customerId, returnUrl }) {
      const session = await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: returnUrl,
        ...(settings.portalConfigurationId
          ? { configuration: settings.portalConfigurationId }
          : {}),
      });
      return session.url;
    },

    async retrieveCheckoutSession(id) {
      const s = await stripe.checkout.sessions.retrieve(id);
      return {
        organizationId: s.metadata?.organization_id ?? s.client_reference_id ?? null,
        customerId: idOf(s.customer),
        subscriptionId: idOf(s.subscription),
        complete: s.status === "complete",
      };
    },

    async verifyWebhook(rawBody, signature) {
      if (!settings.webhookSecret) throw new Error("STRIPE_WEBHOOK_SECRET is not set");
      const event = await stripe.webhooks.constructEventAsync(
        rawBody,
        signature,
        settings.webhookSecret,
      );
      if (event.livemode !== (settings.mode === "live")) {
        throw new WebhookModeMismatchError(event.livemode);
      }
      return event;
    },

    webhookDeps(logger) {
      return {
        retrieveSubscription: (id) => stripe.subscriptions.retrieve(id),
        cancelSubscription: async (id) => {
          await stripe.subscriptions.cancel(id, { prorate: false, invoice_now: false });
        },
        ...(logger ? { logger } : {}),
      };
    },

    async cancelSubscriptionNow(subscriptionId) {
      const sub = await stripe.subscriptions.retrieve(subscriptionId);
      if (sub.status === "canceled" || sub.status === "incomplete_expired") return;
      // A retried deletion finds it cancelled above and stops there.
      await stripe.subscriptions.cancel(subscriptionId, {
        invoice_now: false,
        prorate: false,
        cancellation_details: { comment: "Organization deleted in Shoko" },
      });
    },

    async unpaidInvoices(customerId) {
      const out: UnpaidInvoice[] = [];
      for (const status of ["open", "uncollectible"] as const) {
        const { data } = await stripe.invoices.list({ customer: customerId, status, limit: 20 });
        for (const inv of data) {
          if (!(inv.amount_remaining > 0)) continue;
          out.push({
            id: inv.id,
            status,
            amountDueCents: inv.amount_remaining,
            payUrl: inv.hosted_invoice_url ?? null,
          });
        }
      }
      return out;
    },
  };
}

/**
 * The price a Checkout subscribes to: the active price with Team's lookup key (setup.ts moves
 * the key when the definition changes), which STRIPE_PRICE_ID must name. A deployment still
 * configured with D5's metered price would sell a plan Shoko no longer bills by, so Checkout
 * refuses instead.
 */
export async function checkoutPrice(stripe: Stripe, configuredPriceId: string): Promise<string> {
  const { data } = await stripe.prices.list({
    lookup_keys: [STRIPE_IDS.priceLookupKey],
    active: true,
    limit: 1,
  });
  const team = data.find((p) => p.lookup_key === STRIPE_IDS.priceLookupKey);
  if (!team) {
    throw new Error(
      `Stripe has no active price with lookup key ${STRIPE_IDS.priceLookupKey}. Run pnpm stripe:setup.`,
    );
  }
  if (team.id !== configuredPriceId) {
    throw new Error(
      `STRIPE_PRICE_ID is not Team's price (lookup key ${STRIPE_IDS.priceLookupKey}). Set it to the id pnpm stripe:setup prints.`,
    );
  }
  return team.id;
}
