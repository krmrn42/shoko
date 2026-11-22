import type Stripe from "stripe";
import { HANDLED_EVENT_TYPES } from "./webhook";
import { METER_UNIT_PRICE_CENTS_DECIMAL, MINIMUM_UNITS } from "./pricing";
import { PAID_MINIMUM_CENTS } from "./units";
import { STRIPE_API_VERSION, STRIPE_IDS, Stripe as StripeSdk } from "./stripe";

/**
 * Creates or finds every Stripe object billing needs (D18). Safe to run any number of
 * times, in test mode first and then in live mode (objects do not copy between modes):
 *
 * - product `shoko_index` (Stripe lets us choose the id);
 * - one Billing Meter, event name `shoko_gb_days` by default, aggregation `sum`;
 * - one metered monthly price, found by lookup key, graduated: the first 30 weighted
 *   GB-days for a flat $5.00 (the minimum, charged even at zero usage), then
 *   16.666666666667 cents per weighted GB-day; a changed definition creates a new price
 *   and moves the lookup key to it;
 * - a customer-portal configuration (marked with metadata): invoices, card, billing
 *   details, cancel at the end of the period, no plan switching;
 * - the webhook endpoint `<base>/api/stripe/webhook` for the events the handler uses, on
 *   the SDK's API version. Its signing secret is only returned when it is created.
 */
export interface SetupOptions {
  baseUrl: string;
  meterEventName: string;
  /** Delete and recreate an existing webhook endpoint (new secret, current API version). */
  recreateWebhook?: boolean;
  log?: (line: string) => void;
}

export interface SetupResult {
  livemode: boolean;
  productId: string;
  meterId: string;
  priceId: string;
  portalConfigurationId: string;
  webhookEndpointId: string | null;
  /** Only when the endpoint was created by this run. Never print it. */
  webhookSecret: string | null;
  notes: string[];
}

export const WEBHOOK_PATH = "/api/stripe/webhook";

export function isPublicHttpsUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) &&
      !u.hostname.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}

export async function ensureStripeObjects(
  stripe: Stripe,
  options: SetupOptions,
): Promise<SetupResult> {
  const log = options.log ?? (() => {});
  const notes: string[] = [];
  const base = options.baseUrl.replace(/\/+$/, "");

  // Product.
  let product: Stripe.Product;
  try {
    product = await stripe.products.retrieve(STRIPE_IDS.productId);
    log(`product ${product.id}: found`);
    if (!product.active) {
      product = await stripe.products.update(product.id, { active: true });
      log(`product ${product.id}: reactivated`);
    }
  } catch (error) {
    if (
      !(error instanceof StripeSdk.errors.StripeInvalidRequestError) ||
      error.statusCode !== 404
    ) {
      throw error;
    }
    product = await stripe.products.create({
      id: STRIPE_IDS.productId,
      name: "Shoko",
      description:
        "Indexed text per GB per month, by sync frequency: daily $5, hourly $8, every 5 minutes $12. $5 monthly minimum.",
      unit_label: "GB-day",
      metadata: { [STRIPE_IDS.metadataKey]: "product" },
    });
    log(`product ${product.id}: created`);
  }

  // Meter.
  let meter: Stripe.Billing.Meter | undefined;
  for await (const m of stripe.billing.meters.list({ limit: 100 })) {
    if (m.event_name === options.meterEventName) {
      meter = m;
      break;
    }
  }
  if (meter) {
    if (meter.default_aggregation.formula !== "sum") {
      throw new Error(
        `Meter ${meter.id} for event ${options.meterEventName} does not sum its events. Use another STRIPE_METER_EVENT_NAME.`,
      );
    }
    if (meter.status !== "active") {
      meter = await stripe.billing.meters.reactivate(meter.id);
      log(`meter ${meter.id}: reactivated`);
    } else {
      log(`meter ${meter.id}: found`);
    }
  } else {
    meter = await stripe.billing.meters.create({
      display_name: "Shoko weighted GB-days",
      event_name: options.meterEventName,
      default_aggregation: { formula: "sum" },
      customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
      value_settings: { event_payload_key: "value" },
    });
    log(`meter ${meter.id}: created`);
  }

  // Price.
  const existing = await stripe.prices.list({
    lookup_keys: [STRIPE_IDS.priceLookupKey],
    active: true,
    expand: ["data.tiers"],
    limit: 1,
  });
  let price = existing.data[0];
  if (price && priceMatches(price, product.id, meter.id)) {
    log(`price ${price.id}: found`);
  } else {
    const previous = price;
    price = await stripe.prices.create({
      currency: "usd",
      product: product.id,
      nickname: "Weighted GB-days, $5 minimum",
      lookup_key: STRIPE_IDS.priceLookupKey,
      transfer_lookup_key: true,
      billing_scheme: "tiered",
      tiers_mode: "graduated",
      tax_behavior: "exclusive",
      recurring: { interval: "month", usage_type: "metered", meter: meter.id },
      tiers: [
        { up_to: MINIMUM_UNITS, flat_amount: PAID_MINIMUM_CENTS, unit_amount: 0 },
        {
          up_to: "inf",
          unit_amount_decimal: StripeSdk.Decimal.from(METER_UNIT_PRICE_CENTS_DECIMAL),
        },
      ],
      metadata: { [STRIPE_IDS.metadataKey]: "price" },
    });
    log(`price ${price.id}: created`);
    if (previous) {
      await stripe.prices.update(previous.id, { active: false });
      notes.push(
        `Price ${previous.id} did not match the current definition and was archived; existing subscriptions keep it. New checkouts use ${price.id}.`,
      );
    }
  }

  // Customer portal.
  const portalSettings: Stripe.BillingPortal.ConfigurationCreateParams = {
    name: "Shoko",
    business_profile: {
      privacy_policy_url: `${base}/privacy`,
      terms_of_service_url: `${base}/terms`,
    },
    default_return_url: `${base}/app/billing`,
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      customer_update: { enabled: true, allowed_updates: ["email", "name", "address", "tax_id"] },
      subscription_cancel: {
        enabled: true,
        mode: "at_period_end",
        proration_behavior: "none",
        cancellation_reason: {
          enabled: true,
          options: ["too_expensive", "missing_features", "unused", "switched_service", "other"],
        },
      },
      subscription_update: { enabled: false },
    },
    metadata: { [STRIPE_IDS.metadataKey]: "portal" },
  };
  let portal: Stripe.BillingPortal.Configuration | undefined;
  for await (const c of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
    if (c.metadata?.[STRIPE_IDS.metadataKey] === "portal") {
      portal = c;
      break;
    }
  }
  if (portal) {
    portal = await stripe.billingPortal.configurations.update(portal.id, portalSettings);
    log(`portal configuration ${portal.id}: updated`);
  } else {
    portal = await stripe.billingPortal.configurations.create(portalSettings);
    log(`portal configuration ${portal.id}: created`);
  }

  // Webhook endpoint.
  let webhookEndpointId: string | null = null;
  let webhookSecret: string | null = null;
  const url = `${base}${WEBHOOK_PATH}`;
  if (!isPublicHttpsUrl(base)) {
    notes.push(
      `No webhook endpoint for ${url}: Stripe only delivers to a public HTTPS URL. Locally, forward events with the Stripe CLI (stripe listen --forward-to ${url}) and use the secret it prints.`,
    );
  } else {
    let endpoint: Stripe.WebhookEndpoint | undefined;
    for await (const e of stripe.webhookEndpoints.list({ limit: 100 })) {
      if (e.url === url) {
        endpoint = e;
        break;
      }
    }
    const events = [...HANDLED_EVENT_TYPES];
    if (
      endpoint &&
      (options.recreateWebhook || (endpoint.api_version ?? null) !== STRIPE_API_VERSION)
    ) {
      if (!options.recreateWebhook) {
        notes.push(
          `Webhook endpoint ${endpoint.id} uses API version ${endpoint.api_version ?? "(account default)"}, not ${STRIPE_API_VERSION}. Run again with --recreate-webhook to replace it (its secret changes).`,
        );
      } else {
        await stripe.webhookEndpoints.del(endpoint.id);
        log(`webhook endpoint ${endpoint.id}: deleted`);
        endpoint = undefined;
      }
    }
    if (endpoint) {
      endpoint = await stripe.webhookEndpoints.update(endpoint.id, {
        enabled_events: events,
        disabled: false,
        metadata: { [STRIPE_IDS.metadataKey]: "webhook" },
      });
      log(`webhook endpoint ${endpoint.id}: updated`);
      notes.push(
        "The webhook endpoint already existed, so its signing secret is not shown. Reveal it in the Stripe Dashboard (Developers > Webhooks), or run with --recreate-webhook.",
      );
    } else {
      endpoint = await stripe.webhookEndpoints.create({
        url,
        enabled_events: events,
        api_version: STRIPE_API_VERSION as Stripe.WebhookEndpointCreateParams.ApiVersion,
        description: "Shoko billing",
        metadata: { [STRIPE_IDS.metadataKey]: "webhook" },
      });
      webhookSecret = endpoint.secret ?? null;
      log(`webhook endpoint ${endpoint.id}: created`);
    }
    webhookEndpointId = endpoint.id;
  }

  return {
    livemode: price.livemode,
    productId: product.id,
    meterId: meter.id,
    priceId: price.id,
    portalConfigurationId: portal.id,
    webhookEndpointId,
    webhookSecret,
    notes,
  };
}

/** The price still has the definition this code bills by. */
export function priceMatches(price: Stripe.Price, productId: string, meterId: string): boolean {
  const product = typeof price.product === "string" ? price.product : price.product.id;
  const tiers = price.tiers ?? [];
  return (
    product === productId &&
    price.currency === "usd" &&
    price.billing_scheme === "tiered" &&
    price.tiers_mode === "graduated" &&
    price.recurring?.interval === "month" &&
    price.recurring.usage_type === "metered" &&
    price.recurring.meter === meterId &&
    tiers.length === 2 &&
    tiers[0]!.up_to === MINIMUM_UNITS &&
    tiers[0]!.flat_amount === PAID_MINIMUM_CENTS &&
    (tiers[0]!.unit_amount ?? 0) === 0 &&
    tiers[1]!.up_to === null &&
    tiers[1]!.unit_amount_decimal != null &&
    String(tiers[1]!.unit_amount_decimal) === METER_UNIT_PRICE_CENTS_DECIMAL
  );
}
