import Stripe from "stripe";
import type { Logger } from "@shoko/config/logger";
import type { MeterSink } from "./report";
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
  /** Custom product id: Stripe allows choosing it, which makes setup idempotent. */
  productId: "shoko_index",
  priceLookupKey: "shoko_weighted_gb_days_v1",
  defaultMeterEventName: "shoko_gb_days",
  /** Metadata marker on the portal configuration and webhook endpoint. */
  metadataKey: "shoko",
} as const;

export interface StripeSettings {
  secretKey: string;
  priceId: string | null;
  webhookSecret: string | null;
  meterEventName: string;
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
      const tax = settings.automaticTax;
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        // Payment methods come from the Dashboard (Settings > Payment methods); the API
        // refuses `payment_method_types` on this version. Keep only card there (owner action).
        customer: customerId,
        client_reference_id: organizationId,
        line_items: [{ price: settings.priceId }],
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
  };
}

/** Sends daily usage to the Billing Meter (report.ts decides what and when). */
export function stripeMeterSink(stripe: Stripe, eventName: string): MeterSink {
  return {
    async send(event) {
      try {
        await stripe.billing.meterEvents.create({
          event_name: eventName,
          identifier: event.identifier,
          timestamp: event.timestamp,
          payload: { stripe_customer_id: event.customerId, value: event.value },
        });
      } catch (error) {
        // Sent before but not recorded (a crash between send and mark): Stripe already has
        // it, so this counts as reported. Anything else is retried on the next tick.
        if (isDuplicateMeterEvent(error)) return;
        throw error;
      }
    },
  };
}

export function isDuplicateMeterEvent(error: unknown): boolean {
  if (!(error instanceof Stripe.errors.StripeError)) return false;
  if (error.code === "resource_already_exists") return true;
  return /identifier/i.test(error.message) && /(already|duplicate|exists)/i.test(error.message);
}
