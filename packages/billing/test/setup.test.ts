import { describe, expect, it } from "vitest";
import { ensureStripeObjects } from "../src/setup";
import { STRIPE_IDS, createBillingGateway } from "../src/stripe";
import { fakeStripeClient } from "./fake-stripe";

const options = { baseUrl: "https://stillshoko.example", meterEventName: "shoko_gb_days" };

describe("stripe:setup (N7: the minimum is charged up front)", () => {
  it("creates a $5 licensed minimum and a usage price whose first 30 GB-days are $0", async () => {
    const s = fakeStripeClient();
    const r = await ensureStripeObjects(s.client, options);

    const minimum = s.prices.get(r.minimumPriceId)!;
    expect(minimum).toMatchObject({
      product: STRIPE_IDS.minimumProductId,
      lookup_key: STRIPE_IDS.minimumPriceLookupKey,
      currency: "usd",
      unit_amount: 500,
      tax_behavior: "exclusive",
      // Licensed prices are billed in advance: Checkout charges the $5 at once.
      recurring: { interval: "month", usage_type: "licensed" },
    });
    const usage = s.prices.get(r.priceId)!;
    expect(usage).toMatchObject({
      product: STRIPE_IDS.productId,
      lookup_key: STRIPE_IDS.priceLookupKey,
      billing_scheme: "tiered",
      tiers_mode: "graduated",
      recurring: { interval: "month", usage_type: "metered", meter: r.meterId },
    });
    // No flat $5 inside the usage price any more, so nobody pays the minimum twice.
    expect(usage.tiers).toEqual([
      {
        up_to: 30,
        flat_amount: null,
        flat_amount_decimal: null,
        unit_amount: 0,
        unit_amount_decimal: null,
      },
      {
        up_to: null,
        flat_amount: null,
        flat_amount_decimal: null,
        unit_amount: null,
        unit_amount_decimal: "16.666666666667",
      },
    ]);
    expect(s.products.get(STRIPE_IDS.minimumProductId)).toMatchObject({
      name: "Shoko monthly minimum",
    });
    // The minimum's product has no "GB-day" unit label (it would read "1 GB-day" on invoices).
    expect(s.products.get(STRIPE_IDS.minimumProductId)!.unit_label ?? null).toBeNull();
    expect(r.webhookSecret).toBe("whsec_fake");
  });

  it("is idempotent: a second run creates and archives nothing", async () => {
    const s = fakeStripeClient();
    const first = await ensureStripeObjects(s.client, options);
    const before = s.calls.length;
    const second = await ensureStripeObjects(s.client, options);
    const after = s.calls.slice(before).map((c) => c.method);
    expect(after.filter((m) => /create|prices\.update|products\.update|del/.test(m))).toEqual([]);
    expect(second).toMatchObject({
      priceId: first.priceId,
      minimumPriceId: first.minimumPriceId,
      meterId: first.meterId,
      webhookSecret: null,
    });
  });

  it("archives the v1 usage price (minimum inside it) and keeps its lookup key on it", async () => {
    const s = fakeStripeClient();
    const legacy = await s.client.prices.create({
      currency: "usd",
      product: STRIPE_IDS.productId,
      lookup_key: STRIPE_IDS.legacyPriceLookupKey,
      billing_scheme: "tiered",
      tiers_mode: "graduated",
      recurring: { interval: "month", usage_type: "metered", meter: "mtr_old" },
      tiers: [
        { up_to: 30, flat_amount: 500, unit_amount: 0 },
        { up_to: "inf", unit_amount_decimal: "16.666666666667" },
      ],
    } as never);
    const r = await ensureStripeObjects(s.client, options);
    expect(s.prices.get(legacy.id)).toMatchObject({
      active: false,
      lookup_key: STRIPE_IDS.legacyPriceLookupKey,
    });
    expect(r.priceId).not.toBe(legacy.id);
    expect(r.notes.join("\n")).toMatch(/archived; existing subscriptions keep it/);
    // Archived, never deleted: the price is still there.
    expect(s.prices.has(legacy.id)).toBe(true);
  });

  it("replaces a price whose definition changed and moves its lookup key", async () => {
    const s = fakeStripeClient();
    const first = await ensureStripeObjects(s.client, options);
    s.prices.get(first.minimumPriceId)!.unit_amount = 600;
    const second = await ensureStripeObjects(s.client, options);
    expect(second.minimumPriceId).not.toBe(first.minimumPriceId);
    expect(s.prices.get(first.minimumPriceId)).toMatchObject({ active: false, lookup_key: null });
    expect(s.prices.get(second.minimumPriceId)).toMatchObject({
      unit_amount: 500,
      lookup_key: STRIPE_IDS.minimumPriceLookupKey,
    });
  });
});

describe("Checkout (N7)", () => {
  const settings = (priceId: string) => ({
    secretKey: "sk_test_fixture",
    priceId,
    webhookSecret: "whsec_x",
    meterEventName: "shoko_gb_days",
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

  it("subscribes to the minimum (quantity 1, charged at once) and the usage price", async () => {
    const s = fakeStripeClient();
    const r = await ensureStripeObjects(s.client, options);
    const gw = createBillingGateway(settings(r.priceId), s.client);
    await gw.createCheckoutSession(input);
    const call = s.calls.find((c) => c.method === "checkout.create")!;
    expect((call.args[0] as { line_items: unknown }).line_items).toEqual([
      { price: r.minimumPriceId, quantity: 1 },
      { price: r.priceId },
    ]);
  });

  it("refuses a STRIPE_PRICE_ID that is not the current usage price (double minimum)", async () => {
    const s = fakeStripeClient();
    const legacy = await s.client.prices.create({
      currency: "usd",
      product: STRIPE_IDS.productId,
      lookup_key: STRIPE_IDS.legacyPriceLookupKey,
      recurring: { interval: "month", usage_type: "metered" },
    } as never);
    await ensureStripeObjects(s.client, options);
    const gw = createBillingGateway(settings(legacy.id), s.client);
    await expect(gw.createCheckoutSession(input)).rejects.toThrow(
      /STRIPE_PRICE_ID is not the current usage price/,
    );
    expect(s.calls.some((c) => c.method === "checkout.create")).toBe(false);
  });

  it("cancels for a deletion now, invoicing usage, with no proration credit (N8)", async () => {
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
            invoice_now: true,
            prorate: false,
            cancellation_details: { comment: "Organization deleted in Shoko" },
          },
        ],
      },
    ]);
    await expect(gw.cancelSubscriptionNow("sub_missing")).rejects.toThrow(/No such/);
  });

  it("refuses when setup has not created the prices", async () => {
    const s = fakeStripeClient();
    const gw = createBillingGateway(settings("price_x"), s.client);
    await expect(gw.createCheckoutSession(input)).rejects.toThrow(/Run pnpm stripe:setup/);
  });
});
