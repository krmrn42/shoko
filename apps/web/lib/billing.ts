import "server-only";
import { createBillingGateway, type BillingGateway } from "@shoko/billing/stripe";
import { billingAvailable, type Config } from "@shoko/config";

let cached: { key: string; gateway: BillingGateway } | undefined;

/** The Stripe gateway, or null when billing is not fully configured (D18). */
export function getBillingGateway(config: Config): BillingGateway | null {
  if (!billingAvailable(config) || !config.stripe) return null;
  const s = config.stripe;
  if (cached?.key !== s.secretKey) {
    cached = {
      key: s.secretKey,
      gateway: createBillingGateway({
        secretKey: s.secretKey,
        priceId: s.priceId,
        webhookSecret: s.webhookSecret,
        meterEventName: s.meterEventName,
        portalConfigurationId: s.portalConfigurationId,
        automaticTax: s.automaticTax,
        mode: s.mode,
      }),
    };
  }
  return cached.gateway;
}
