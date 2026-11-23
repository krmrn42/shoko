/**
 * What `pnpm stack up --stripe` gives the apps so billing works against Stripe **test
 * mode**: the ids of the standing objects `pnpm stripe:setup` made there (found, never
 * created or changed here) and a signing secret made up for this stack. No webhook
 * endpoint exists in Stripe for a stack: whoever drives it reads events from the API and
 * posts them to `/api/stripe/webhook` signed with that secret (stripe-e2e.ts does).
 */
import { randomBytes } from "node:crypto";
import { STRIPE_IDS, createStripeClient, type Stripe } from "@shoko/billing/stripe";

export class StripeStackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StripeStackError";
  }
}

export interface StripeStandingObjects {
  account: string;
  usagePriceId: string;
  minimumPriceId: string;
  meterId: string;
  portalConfigurationId: string;
}

/**
 * No key in a command, and no command to paste: setup creates and changes standing objects
 * (and a webhook endpoint for a public URL), so it is run on purpose, by whoever owns the
 * Stripe account's test mode.
 */
const SETUP_HINT =
  "The standing test-mode objects are made once per Stripe account by `pnpm stripe:setup` (packages/billing/src/setup-cli.ts: it reads the key from its environment or the .env files, never from an argument, and refuses a live key unless --live is given). Ask the owner or the release agent to run it in test mode; this tooling only reads those objects.";

/** The standing test-mode objects, or an error saying which is missing. Read-only. */
export async function findStandingObjects(
  stripe: Stripe,
  meterEventName: string = STRIPE_IDS.defaultMeterEventName,
): Promise<StripeStandingObjects> {
  const { data: prices } = await stripe.prices.list({
    lookup_keys: [STRIPE_IDS.minimumPriceLookupKey, STRIPE_IDS.priceLookupKey],
    active: true,
    limit: 10,
  });
  if (prices.some((p) => p.livemode)) {
    throw new StripeStackError("Stripe answered with live-mode objects: refused.");
  }
  const minimum = prices.find((p) => p.lookup_key === STRIPE_IDS.minimumPriceLookupKey);
  const usage = prices.find((p) => p.lookup_key === STRIPE_IDS.priceLookupKey);
  if (!minimum || !usage) {
    throw new StripeStackError(
      `Stripe test mode has no active price ${!minimum ? STRIPE_IDS.minimumPriceLookupKey : STRIPE_IDS.priceLookupKey}. ${SETUP_HINT}`,
    );
  }
  let meterId: string | undefined;
  for await (const meter of stripe.billing.meters.list({ status: "active", limit: 100 })) {
    if (meter.event_name === meterEventName) meterId = meter.id;
  }
  if (!meterId) {
    throw new StripeStackError(
      `Stripe test mode has no active meter for ${meterEventName}. ${SETUP_HINT}`,
    );
  }
  let portalConfigurationId: string | undefined;
  for await (const c of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
    if (c.metadata?.[STRIPE_IDS.metadataKey] === "portal") portalConfigurationId = c.id;
  }
  if (!portalConfigurationId) {
    throw new StripeStackError(
      `Stripe test mode has no customer portal configuration made by setup. ${SETUP_HINT}`,
    );
  }
  const account = await stripe.accounts.retrieveCurrent();
  return {
    account: account.id,
    usagePriceId: usage.id,
    minimumPriceId: minimum.id,
    meterId,
    portalConfigurationId,
  };
}

export interface StripeStackEnv {
  /** Goes to the app processes only; never written to `.stack.json`. */
  secret: { STRIPE_SECRET_KEY: string };
  /** Ids and the stack's own signing secret: safe in `.stack.json` (mode 600). */
  settings: {
    STRIPE_PRICE_ID: string;
    STRIPE_PORTAL_CONFIGURATION_ID: string;
    STRIPE_WEBHOOK_SECRET: string;
    STRIPE_METER_EVENT_NAME: string;
  };
  objects: StripeStandingObjects;
}

export async function stripeStackEnv(testKey: string): Promise<StripeStackEnv> {
  const objects = await findStandingObjects(createStripeClient(testKey));
  return {
    secret: { STRIPE_SECRET_KEY: testKey },
    settings: {
      STRIPE_PRICE_ID: objects.usagePriceId,
      STRIPE_PORTAL_CONFIGURATION_ID: objects.portalConfigurationId,
      // Made here, known only to this stack: nothing in Stripe signs with it.
      STRIPE_WEBHOOK_SECRET: `whsec_${randomBytes(24).toString("base64url")}`,
      STRIPE_METER_EVENT_NAME: STRIPE_IDS.defaultMeterEventName,
    },
    objects,
  };
}
