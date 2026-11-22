import type Stripe from "stripe";
import { HANDLED_EVENT_TYPES } from "./webhook";
import { METER_UNIT_PRICE_CENTS_DECIMAL, MINIMUM_UNITS } from "./pricing";
import { PAID_MINIMUM_CENTS } from "./units";
import { STRIPE_API_VERSION, STRIPE_IDS, Stripe as StripeSdk } from "./stripe";

/**
 * Creates or finds every Stripe object billing needs (D18). Safe to run any number of
 * times, in test mode first and then in live mode (objects do not copy between modes):
 *
 * - product `shoko_index` for usage and product `shoko_minimum` for the monthly minimum
 *   (Stripe lets us choose product ids); their name and description are kept current;
 * - one Billing Meter, event name `shoko_gb_days` by default, aggregation `sum`;
 * - the minimum: a licensed monthly price of $5.00, billed in advance, so Checkout charges
 *   it at once and each renewal charges the next month's (lookup key
 *   `shoko_minimum_monthly_v1`; security review N7);
 * - usage: a metered monthly price, graduated, billed after the month: the first 30
 *   weighted GB-days at $0 (the minimum pays for them), then 16.666666666667 cents per
 *   weighted GB-day (lookup key `shoko_weighted_gb_days_v2`);
 * - the v1 usage price (lookup key `shoko_weighted_gb_days_v1`, which carried the $5 as a
 *   flat first tier) is archived; existing subscriptions keep it;
 * - a price whose definition changed is replaced: a new price takes over the lookup key
 *   (`transfer_lookup_key`) and the old one is archived, never deleted;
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
  minimumProductId: string;
  meterId: string;
  /** The usage price: STRIPE_PRICE_ID. */
  priceId: string;
  /** The minimum price; Checkout finds it by lookup key, so it needs no setting. */
  minimumPriceId: string;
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

const USAGE_PRODUCT = {
  name: "Shoko",
  description:
    "Indexed text per GB per month, by sync frequency: daily $5, hourly $8, every 5 minutes $12. Billed after each month; the first 30 weighted GB-days are included in the monthly minimum.",
  unit_label: "GB-day",
};
const MINIMUM_PRODUCT = {
  name: "Shoko monthly minimum",
  description:
    "Charged at the start of each month. Includes 30 weighted GB-days (1 GB at daily sync for 30 days).",
};

export async function ensureStripeObjects(
  stripe: Stripe,
  options: SetupOptions,
): Promise<SetupResult> {
  const log = options.log ?? (() => {});
  const notes: string[] = [];
  const base = options.baseUrl.replace(/\/+$/, "");

  // Products.
  const product = await ensureProduct(stripe, log, STRIPE_IDS.productId, "product", USAGE_PRODUCT);
  const minimumProduct = await ensureProduct(
    stripe,
    log,
    STRIPE_IDS.minimumProductId,
    "minimum_product",
    MINIMUM_PRODUCT,
  );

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
  const meterId = meter.id;

  // Prices.
  const minimum = await ensurePrice(stripe, log, notes, {
    lookupKey: STRIPE_IDS.minimumPriceLookupKey,
    matches: (p) => minimumPriceMatches(p, minimumProduct.id),
    create: {
      currency: "usd",
      product: minimumProduct.id,
      nickname: "Monthly minimum, in advance",
      unit_amount: PAID_MINIMUM_CENTS,
      tax_behavior: "exclusive",
      recurring: { interval: "month", usage_type: "licensed" },
      metadata: { [STRIPE_IDS.metadataKey]: "minimum_price" },
    },
  });
  const price = await ensurePrice(stripe, log, notes, {
    lookupKey: STRIPE_IDS.priceLookupKey,
    matches: (p) => priceMatches(p, product.id, meterId),
    create: {
      currency: "usd",
      product: product.id,
      nickname: "Weighted GB-days, first 30 in the minimum",
      billing_scheme: "tiered",
      tiers_mode: "graduated",
      tax_behavior: "exclusive",
      recurring: { interval: "month", usage_type: "metered", meter: meterId },
      tiers: [
        { up_to: MINIMUM_UNITS, unit_amount: 0 },
        {
          up_to: "inf",
          unit_amount_decimal: StripeSdk.Decimal.from(METER_UNIT_PRICE_CENTS_DECIMAL),
        },
      ],
      metadata: { [STRIPE_IDS.metadataKey]: "price" },
    },
  });
  // The v1 usage price billed the minimum after the month as its first tier. Next to the
  // minimum price it would charge $5 twice, so new checkouts must never use it.
  const legacy = await stripe.prices.list({
    lookup_keys: [STRIPE_IDS.legacyPriceLookupKey],
    active: true,
    limit: 1,
  });
  for (const old of legacy.data) {
    await stripe.prices.update(old.id, { active: false });
    log(`price ${old.id}: archived`);
    notes.push(
      `Price ${old.id} (lookup key ${STRIPE_IDS.legacyPriceLookupKey}, the $5 minimum inside the usage price) was archived; existing subscriptions keep it. Set STRIPE_PRICE_ID to ${price.id}.`,
    );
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
    minimumProductId: minimumProduct.id,
    meterId,
    priceId: price.id,
    minimumPriceId: minimum.id,
    portalConfigurationId: portal.id,
    webhookEndpointId,
    webhookSecret,
    notes,
  };
}

/** Find a product by its fixed id, create it, or bring its name and text up to date. */
async function ensureProduct(
  stripe: Stripe,
  log: (line: string) => void,
  id: string,
  marker: string,
  fields: { name: string; description: string; unit_label?: string },
): Promise<Stripe.Product> {
  let product: Stripe.Product;
  try {
    product = await stripe.products.retrieve(id);
  } catch (error) {
    if (
      !(error instanceof StripeSdk.errors.StripeInvalidRequestError) ||
      error.statusCode !== 404
    ) {
      throw error;
    }
    product = await stripe.products.create({
      id,
      ...fields,
      metadata: { [STRIPE_IDS.metadataKey]: marker },
    });
    log(`product ${product.id}: created`);
    return product;
  }
  const stale =
    !product.active ||
    product.name !== fields.name ||
    product.description !== fields.description ||
    (fields.unit_label ?? null) !== (product.unit_label ?? null);
  if (stale) {
    product = await stripe.products.update(product.id, { active: true, ...fields });
    log(`product ${product.id}: updated`);
  } else {
    log(`product ${product.id}: found`);
  }
  return product;
}

/**
 * The active price with `lookupKey` if it still has the definition this code bills by;
 * otherwise a new price that takes over the lookup key, with the old one archived (prices
 * cannot change or be deleted; existing subscriptions keep theirs).
 */
async function ensurePrice(
  stripe: Stripe,
  log: (line: string) => void,
  notes: string[],
  input: {
    lookupKey: string;
    matches: (price: Stripe.Price) => boolean;
    create: Omit<Stripe.PriceCreateParams, "lookup_key" | "transfer_lookup_key">;
  },
): Promise<Stripe.Price> {
  const existing = await stripe.prices.list({
    lookup_keys: [input.lookupKey],
    active: true,
    expand: ["data.tiers"],
    limit: 1,
  });
  const previous = existing.data[0];
  if (previous && input.matches(previous)) {
    log(`price ${previous.id} (${input.lookupKey}): found`);
    return previous;
  }
  const price = await stripe.prices.create({
    ...input.create,
    lookup_key: input.lookupKey,
    transfer_lookup_key: true,
  });
  log(`price ${price.id} (${input.lookupKey}): created`);
  if (previous) {
    await stripe.prices.update(previous.id, { active: false });
    notes.push(
      `Price ${previous.id} did not match the current definition and was archived; existing subscriptions keep it. New checkouts use ${price.id} (${input.lookupKey}).`,
    );
  }
  return price;
}

/** The usage price still has the definition this code bills by. */
export function priceMatches(price: Stripe.Price, productId: string, meterId: string): boolean {
  const product = typeof price.product === "string" ? price.product : price.product.id;
  const tiers = price.tiers ?? [];
  return (
    product === productId &&
    price.currency === "usd" &&
    price.billing_scheme === "tiered" &&
    price.tiers_mode === "graduated" &&
    price.recurring?.interval === "month" &&
    (price.recurring.interval_count ?? 1) === 1 &&
    price.recurring.usage_type === "metered" &&
    price.recurring.meter === meterId &&
    tiers.length === 2 &&
    tiers[0]!.up_to === MINIMUM_UNITS &&
    (tiers[0]!.flat_amount ?? 0) === 0 &&
    (tiers[0]!.unit_amount ?? 0) === 0 &&
    tiers[1]!.up_to === null &&
    (tiers[1]!.flat_amount ?? 0) === 0 &&
    tiers[1]!.unit_amount_decimal != null &&
    String(tiers[1]!.unit_amount_decimal) === METER_UNIT_PRICE_CENTS_DECIMAL
  );
}

/** The minimum price is still $5.00 a month, licensed (billed in advance), on its product. */
export function minimumPriceMatches(price: Stripe.Price, productId: string): boolean {
  const product = typeof price.product === "string" ? price.product : price.product.id;
  return (
    product === productId &&
    price.currency === "usd" &&
    price.type === "recurring" &&
    price.billing_scheme === "per_unit" &&
    price.unit_amount === PAID_MINIMUM_CENTS &&
    price.recurring?.interval === "month" &&
    (price.recurring.interval_count ?? 1) === 1 &&
    price.recurring.usage_type === "licensed" &&
    !price.recurring.meter
  );
}
