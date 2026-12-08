import type Stripe from "stripe";
import { HANDLED_EVENT_TYPES } from "./webhook";
import { TEAM_PRICE_CENTS } from "./pricing";
import { STRIPE_API_VERSION, STRIPE_IDS, Stripe as StripeSdk } from "./stripe";

/**
 * Creates or finds every Stripe object billing needs (D18, D33). Safe to run any number of
 * times, in test mode first and then in live mode (objects do not copy between modes):
 *
 * - product `shoko_team` (Stripe lets us choose product ids); its name and description are
 *   kept current;
 * - Team's price: licensed, $20.00 a month, billed in advance, so Checkout charges the first
 *   month at once and each renewal charges the next one's (lookup key `shoko_team_monthly_v1`;
 *   this is STRIPE_PRICE_ID);
 * - a price whose definition changed is replaced: a new price takes over the lookup key
 *   (`transfer_lookup_key`) and the old one is archived, never deleted;
 * - a customer-portal configuration (marked with metadata): invoices, card, billing
 *   details, cancel at the end of the period with no proration, no plan switching. Every
 *   run rewrites the marked configuration to these settings, so a Dashboard edit to it is
 *   undone (the other configurations are not touched);
 * - the webhook endpoint `<base>/api/stripe/webhook` for the events the handler uses, on
 *   the SDK's API version. Its signing secret is only returned when it is created.
 *
 * D5's objects (products `shoko_index` and `shoko_minimum`, their prices and the meter
 * `shoko_gb_days`) are left as they are: nothing subscribes to them any more, and other
 * branches' test-mode runs may still read them until they merge.
 */
export interface SetupOptions {
  baseUrl: string;
  /** Delete and recreate an existing webhook endpoint (new secret, current API version). */
  recreateWebhook?: boolean;
  log?: (line: string) => void;
}

export interface SetupResult {
  livemode: boolean;
  productId: string;
  /** Team's price: STRIPE_PRICE_ID. */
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

const TEAM_PRODUCT = {
  name: "Shoko Team",
  description: "One team on Shoko, billed monthly in advance.",
};

export async function ensureStripeObjects(
  stripe: Stripe,
  options: SetupOptions,
): Promise<SetupResult> {
  const log = options.log ?? (() => {});
  const notes: string[] = [];
  const base = options.baseUrl.replace(/\/+$/, "");

  const product = await ensureProduct(stripe, log, STRIPE_IDS.productId, "product", TEAM_PRODUCT);
  const price = await ensurePrice(stripe, log, notes, {
    lookupKey: STRIPE_IDS.priceLookupKey,
    matches: (p) => teamPriceMatches(p, product.id),
    create: {
      currency: "usd",
      product: product.id,
      nickname: "Team, monthly, in advance",
      unit_amount: TEAM_PRICE_CENTS,
      tax_behavior: "exclusive",
      recurring: { interval: "month", usage_type: "licensed" },
      metadata: { [STRIPE_IDS.metadataKey]: "price" },
    },
  });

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
    priceId: price.id,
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

/** Team's price is still $20.00 a month, licensed (billed in advance), on its product. */
export function teamPriceMatches(price: Stripe.Price, productId: string): boolean {
  const product = typeof price.product === "string" ? price.product : price.product.id;
  return (
    product === productId &&
    price.currency === "usd" &&
    price.type === "recurring" &&
    price.billing_scheme === "per_unit" &&
    price.unit_amount === TEAM_PRICE_CENTS &&
    price.recurring?.interval === "month" &&
    (price.recurring.interval_count ?? 1) === 1 &&
    price.recurring.usage_type === "licensed" &&
    !price.recurring.meter
  );
}
