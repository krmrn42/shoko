/**
 * Fixed identifiers the setup script creates or finds (setup.ts). No imports: the webhook
 * reads them, and `@shoko/billing`'s entry must not load the Stripe SDK (index.ts).
 */
export const STRIPE_IDS = {
  /**
   * Team's product. Custom product id: Stripe allows choosing it, which makes setup
   * idempotent. A subscription is Team's by this product (webhook.ts), which a new price
   * for Team does not change.
   */
  productId: "shoko_team",
  /**
   * Team's current price (STRIPE_PRICE_ID, D33): $20 a month, licensed, billed in advance,
   * so Checkout charges the first month at once and each renewal the next one's. Setup moves
   * the key to a new price when Team's definition changes; subscriptions keep their price.
   */
  priceLookupKey: "shoko_team_monthly_v1",
  /** Metadata marker on the portal configuration and webhook endpoint. */
  metadataKey: "shoko",
} as const;
