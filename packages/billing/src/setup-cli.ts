/**
 * pnpm stripe:setup -- --base-url https://stillshoko.com [--secret-file path] [--recreate-webhook] [--live]
 *
 * Creates or finds the Stripe objects for billing (setup.ts) with the key in
 * STRIPE_SECRET_KEY (or STRIPE_SK). Prints only object ids, never a key or secret. Refuses a
 * live key unless --live is given. A new webhook signing secret is written to
 * --secret-file (mode 600) when given; otherwise reveal it in the Stripe Dashboard.
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadLocalEnvFiles } from "@shoko/config";
import { createStripeClient, STRIPE_API_VERSION, STRIPE_IDS } from "./stripe";
import { ensureStripeObjects } from "./setup";

const { values } = parseArgs({
  options: {
    "base-url": { type: "string" },
    "meter-event-name": { type: "string" },
    "secret-file": { type: "string" },
    "recreate-webhook": { type: "boolean", default: false },
    live: { type: "boolean", default: false },
  },
});

loadLocalEnvFiles();
const key = (process.env.STRIPE_SECRET_KEY?.trim() || process.env.STRIPE_SK?.trim()) ?? "";
const baseUrl = values["base-url"] ?? process.env.WEB_PUBLIC_URL;
if (!key) fail("Set STRIPE_SECRET_KEY (or STRIPE_SK) in the environment.");
if (!baseUrl) fail("Pass --base-url (the web app's public URL), or set WEB_PUBLIC_URL.");
const live = /^(sk|rk)_live_/.test(key);
if (!/^(sk|rk)_(test|live)_/.test(key)) fail("That does not look like a Stripe secret key.");
if (live && !values.live) fail("This is a live key. Run with --live to set up live mode.");

const meterEventName =
  values["meter-event-name"] ??
  (process.env.STRIPE_METER_EVENT_NAME?.trim() || STRIPE_IDS.defaultMeterEventName);

const result = await ensureStripeObjects(createStripeClient(key), {
  baseUrl,
  meterEventName,
  recreateWebhook: values["recreate-webhook"],
  log: (line) => console.log(`  ${line}`),
});

console.log(
  `\nStripe ${result.livemode ? "LIVE" : "test"} mode, API version ${STRIPE_API_VERSION}.`,
);
console.log("\nSet these (none of them is secret):");
console.log(`  STRIPE_PRICE_ID=${result.priceId}`);
console.log(`  STRIPE_METER_EVENT_NAME=${meterEventName}`);
console.log(`  STRIPE_PORTAL_CONFIGURATION_ID=${result.portalConfigurationId}`);
console.log(
  `\nFor reference: products ${result.productId} and ${result.minimumProductId}, meter ${result.meterId}, minimum price ${result.minimumPriceId} (Checkout finds it by lookup key ${STRIPE_IDS.minimumPriceLookupKey})` +
    (result.webhookEndpointId ? `, webhook endpoint ${result.webhookEndpointId}` : "") +
    ".",
);

if (result.webhookSecret) {
  if (values["secret-file"]) {
    writeFileSync(values["secret-file"], `STRIPE_WEBHOOK_SECRET=${result.webhookSecret}\n`, {
      mode: 0o600,
    });
    console.log(
      `\nThe new webhook signing secret was written to ${values["secret-file"]} (mode 600).`,
    );
  } else {
    console.log(
      "\nA webhook endpoint was created. Its signing secret is not printed: reveal it in the Stripe Dashboard (Developers > Webhooks > the endpoint > Signing secret), or rerun with --recreate-webhook --secret-file <path>.",
    );
  }
  console.log("Store it as STRIPE_WEBHOOK_SECRET (Secret Manager in production).");
}
console.log(
  "Also set STRIPE_SECRET_KEY (secret). Billing turns on when the key, price and webhook secret are all set.",
);
for (const note of result.notes) console.log(`\nNote: ${note}`);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
