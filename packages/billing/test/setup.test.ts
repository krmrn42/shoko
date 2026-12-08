import { describe, expect, it } from "vitest";
import { ensureStripeObjects } from "../src/setup";
import { STRIPE_IDS, createBillingGateway } from "../src/stripe";
import { fakeStripeClient } from "./fake-stripe";

const options = { baseUrl: "https://stillshoko.example" };

/** D5's two prices as setup made them before #379: a $5 minimum and metered usage. */
async function d5Prices(s: ReturnType<typeof fakeStripeClient>) {
  const minimum = await s.client.prices.create({
    currency: "usd",
    product: "shoko_minimum",
    lookup_key: "shoko_minimum_monthly_v1",
    unit_amount: 500,
    recurring: { interval: "month", usage_type: "licensed" },
  } as never);
  const usage = await s.client.prices.create({
    currency: "usd",
    product: "shoko_index",
    lookup_key: "shoko_weighted_gb_days_v2",
    billing_scheme: "tiered",
    tiers_mode: "graduated",
    recurring: { interval: "month", usage_type: "metered", meter: "mtr_old" },
    tiers: [
      { up_to: 30, unit_amount: 0 },
      { up_to: "inf", unit_amount_decimal: "16.666666666667" },
    ],
  } as never);
  return { minimum, usage };
}

describe("stripe:setup (D33: Team, $20 a month in advance)", () => {
  it("creates Team's product and one licensed $20.00 monthly price, billed in advance", async () => {
    const s = fakeStripeClient();
    const r = await ensureStripeObjects(s.client, options);
    const price = s.prices.get(r.priceId)!;
    expect(price).toMatchObject({
      product: STRIPE_IDS.productId,
      lookup_key: "shoko_team_monthly_v1",
      currency: "usd",
      unit_amount: 2000,
      billing_scheme: "per_unit",
      tax_behavior: "exclusive",
      // Licensed prices are billed in advance: Checkout charges the $20 at once, and each
      // renewal the next month's. Nothing is metered.
      recurring: { interval: "month", interval_count: 1, usage_type: "licensed", meter: null },
    });
    expect(r.productId).toBe("shoko_team");
    expect(s.products.get("shoko_team")).toMatchObject({
      name: "Shoko Team",
      description: "One team on Shoko, billed monthly in advance.",
    });
    // No meter: nothing is reported to Stripe any more.
    expect(s.calls.some((c) => c.method.startsWith("meters."))).toBe(false);
    expect(r.webhookSecret).toBe("whsec_fake");
    expect(r).not.toHaveProperty("meterId");
  });

  it("is idempotent: a second run creates and archives nothing", async () => {
    const s = fakeStripeClient();
    const first = await ensureStripeObjects(s.client, options);
    const before = s.calls.length;
    const second = await ensureStripeObjects(s.client, options);
    const after = s.calls.slice(before).map((c) => c.method);
    expect(after.filter((m) => /create|prices\.update|products\.update|del/.test(m))).toEqual([]);
    expect(second).toMatchObject({ priceId: first.priceId, webhookSecret: null });
  });

  it("brings an archived or renamed Team product back as it should be", async () => {
    const s = fakeStripeClient();
    s.products.set("shoko_team", {
      id: "shoko_team",
      active: false,
      name: "Old name",
      description: "Old",
      unit_label: null,
    } as never);
    await ensureStripeObjects(s.client, options);
    expect(s.products.get("shoko_team")).toMatchObject({ active: true, name: "Shoko Team" });
    expect(s.calls.some((c) => c.method === "products.create")).toBe(false);
  });

  it("makes no webhook endpoint for a local or malformed base URL, and says why", async () => {
    for (const baseUrl of ["http://localhost:3200", "https://shoko.localhost", "not a url"]) {
      const r = await ensureStripeObjects(fakeStripeClient().client, { baseUrl });
      expect(r).toMatchObject({ webhookEndpointId: null, webhookSecret: null });
      expect(r.notes.join(" ")).toMatch(/Stripe only delivers to a public HTTPS URL/);
    }
  });

  it("keeps an endpoint on another API version unless told to recreate it", async () => {
    const s = fakeStripeClient();
    const first = await ensureStripeObjects(s.client, options);
    await s.client.webhookEndpoints.update(first.webhookEndpointId!, {
      api_version: "2020-08-27",
    } as never);
    const kept = await ensureStripeObjects(s.client, options);
    expect(kept.webhookEndpointId).toBe(first.webhookEndpointId);
    expect(kept.webhookSecret).toBeNull();
    expect(kept.notes.join(" ")).toMatch(/uses API version 2020-08-27.*--recreate-webhook/);
    const recreated = await ensureStripeObjects(s.client, { ...options, recreateWebhook: true });
    expect(s.calls.filter((c) => c.method === "webhooks.del").map((c) => c.args[0])).toEqual([
      first.webhookEndpointId,
    ]);
    expect(recreated.webhookEndpointId).not.toBe(first.webhookEndpointId);
    expect(recreated.webhookSecret).toBe("whsec_fake");
  });

  it("leaves D5's prices as they are: other branches' test-mode runs still read them", async () => {
    const s = fakeStripeClient();
    const d5 = await d5Prices(s);
    await ensureStripeObjects(s.client, options);
    expect(s.prices.get(d5.minimum.id)).toMatchObject({ active: true });
    expect(s.prices.get(d5.usage.id)).toMatchObject({ active: true });
  });

  it("replaces a price whose definition changed and moves its lookup key", async () => {
    const s = fakeStripeClient();
    const first = await ensureStripeObjects(s.client, options);
    s.prices.get(first.priceId)!.unit_amount = 2500;
    const second = await ensureStripeObjects(s.client, options);
    expect(second.priceId).not.toBe(first.priceId);
    expect(s.prices.get(first.priceId)).toMatchObject({ active: false, lookup_key: null });
    expect(s.prices.get(second.priceId)).toMatchObject({
      unit_amount: 2000,
      lookup_key: STRIPE_IDS.priceLookupKey,
    });
    expect(second.notes.join("\n")).toMatch(/archived; existing subscriptions keep it/);
  });

  it.each<[string, Record<string, unknown>]>([
    [
      "billed after the month (metered)",
      { recurring: { interval: "month", usage_type: "metered" } },
    ],
    ["yearly", { recurring: { interval: "year", usage_type: "licensed" } }],
    [
      "every two months",
      { recurring: { interval: "month", interval_count: 2, usage_type: "licensed" } },
    ],
    ["in another currency", { currency: "eur" }],
    ["on another product", { product: "shoko_minimum" }],
  ])("replaces a price that is not $20 a month in advance: %s", async (_, change) => {
    const s = fakeStripeClient();
    const first = await ensureStripeObjects(s.client, options);
    Object.assign(s.prices.get(first.priceId)!, change);
    const second = await ensureStripeObjects(s.client, options);
    expect(second.priceId).not.toBe(first.priceId);
  });
});

describe("Checkout (D33)", () => {
  const settings = (priceId: string) => ({
    secretKey: "sk_test_fixture",
    priceId,
    webhookSecret: "whsec_x",
    portalConfigurationId: null,
    automaticTax: false,
    mode: "test" as const,
  });
  const input = {
    customerId: "cus_1",
    organizationId: "org_1",
    successUrl: "https://x/ok",
    cancelUrl: "https://x/no",
  };

  it("subscribes to Team's price once (quantity 1, charged at once), and nothing else", async () => {
    const s = fakeStripeClient();
    const r = await ensureStripeObjects(s.client, options);
    const gw = createBillingGateway(settings(r.priceId), s.client);
    await gw.createCheckoutSession(input);
    const call = s.calls.find((c) => c.method === "checkout.create")!;
    expect((call.args[0] as { line_items: unknown }).line_items).toEqual([
      { price: r.priceId, quantity: 1 },
    ]);
  });

  it("refuses a STRIPE_PRICE_ID that is not Team's price (D5's metered price, still configured)", async () => {
    const s = fakeStripeClient();
    const d5 = await d5Prices(s);
    await ensureStripeObjects(s.client, options);
    const gw = createBillingGateway(settings(d5.usage.id), s.client);
    await expect(gw.createCheckoutSession(input)).rejects.toThrow(
      /STRIPE_PRICE_ID is not Team's price/,
    );
    expect(s.calls.some((c) => c.method === "checkout.create")).toBe(false);
  });

  it("cancels for a deletion now, with no final invoice and no proration credit (N8)", async () => {
    const s = fakeStripeClient();
    s.subscriptions.set("sub_live", { id: "sub_live", status: "active" });
    s.subscriptions.set("sub_done", { id: "sub_done", status: "canceled" });
    const gw = createBillingGateway(settings("price_x"), s.client);
    await gw.cancelSubscriptionNow("sub_live");
    await gw.cancelSubscriptionNow("sub_done");
    const cancels = s.calls.filter((c) => c.method === "subscriptions.cancel");
    expect(cancels).toEqual([
      {
        method: "subscriptions.cancel",
        args: [
          "sub_live",
          {
            invoice_now: false,
            prorate: false,
            cancellation_details: { comment: "Organization deleted in Shoko" },
          },
        ],
      },
    ]);
    await expect(gw.cancelSubscriptionNow("sub_missing")).rejects.toThrow(/No such/);
  });

  it("refuses when setup has not created the price", async () => {
    const s = fakeStripeClient();
    const gw = createBillingGateway(settings("price_x"), s.client);
    await expect(gw.createCheckoutSession(input)).rejects.toThrow(/Run pnpm stripe:setup/);
  });
});
