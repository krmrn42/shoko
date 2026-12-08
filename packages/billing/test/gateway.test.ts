/**
 * The Stripe gateway Shoko's web app calls (`createBillingGateway`), against the fake client:
 * what each call asks of Stripe and what it makes of the answer. Checkout's price and the
 * deletion's cancellation are in setup.test.ts.
 */
import { describe, expect, it } from "vitest";
import { ensureStripeObjects } from "../src/setup";
import { WebhookModeMismatchError, createBillingGateway, type StripeSettings } from "../src/stripe";
import { fakeStripeClient } from "./fake-stripe";

const settings = (over: Partial<StripeSettings> = {}): StripeSettings => ({
  secretKey: "sk_test_fixture",
  priceId: null,
  webhookSecret: "whsec_x",
  portalConfigurationId: null,
  automaticTax: false,
  mode: "test",
  ...over,
});

describe("the billing gateway", () => {
  it("creates one customer per organization, whatever the number of clicks", async () => {
    const s = fakeStripeClient();
    const gw = createBillingGateway(settings(), s.client);
    const id = await gw.createCustomer({
      organizationId: "org_1",
      name: "Acme",
      email: "o@x.test",
    });
    expect(id).toMatch(/^cus_/);
    expect(s.calls.find((c) => c.method === "customers.create")!.args).toEqual([
      { name: "Acme", email: "o@x.test", metadata: { organization_id: "org_1" } },
      { idempotencyKey: "shoko-customer-org_1" },
    ]);
  });

  it("Checkout: refuses with no price set, and collects the address and tax ids when tax is on", async () => {
    const s = fakeStripeClient();
    const input = {
      customerId: "cus_1",
      organizationId: "org_1",
      successUrl: "https://x/ok",
      cancelUrl: "https://x/no",
    };
    await expect(
      createBillingGateway(settings(), s.client).createCheckoutSession(input),
    ).rejects.toThrow(/STRIPE_PRICE_ID is not set/);
    const { priceId } = await ensureStripeObjects(s.client, { baseUrl: "https://x.example" });
    const url = await createBillingGateway(
      settings({ priceId, automaticTax: true }),
      s.client,
    ).createCheckoutSession(input);
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    expect(s.calls.find((c) => c.method === "checkout.create")!.args[0]).toMatchObject({
      mode: "subscription",
      customer: "cus_1",
      client_reference_id: "org_1",
      line_items: [{ price: priceId, quantity: 1 }],
      metadata: { organization_id: "org_1" },
      subscription_data: { metadata: { organization_id: "org_1" } },
      automatic_tax: { enabled: true },
      billing_address_collection: "required",
      customer_update: { address: "auto", name: "auto" },
      tax_id_collection: { enabled: true },
    });
  });

  it("opens the portal with setup's configuration when there is one", async () => {
    const s = fakeStripeClient();
    await createBillingGateway(settings(), s.client).createPortalSession({
      customerId: "cus_1",
      returnUrl: "https://x/billing",
    });
    await createBillingGateway(
      settings({ portalConfigurationId: "bpc_1" }),
      s.client,
    ).createPortalSession({ customerId: "cus_1", returnUrl: "https://x/billing" });
    expect(s.calls.filter((c) => c.method === "portal.session").map((c) => c.args[0])).toEqual([
      { customer: "cus_1", return_url: "https://x/billing" },
      { customer: "cus_1", return_url: "https://x/billing", configuration: "bpc_1" },
    ]);
  });

  it("reads a Checkout session: the organization from metadata, else the reference", async () => {
    const s = fakeStripeClient();
    s.checkoutSessions.set("cs_meta", {
      id: "cs_meta",
      metadata: { organization_id: "org_meta" },
      client_reference_id: "org_ref",
      customer: { id: "cus_1" },
      subscription: "sub_1",
      status: "complete",
    });
    s.checkoutSessions.set("cs_ref", {
      id: "cs_ref",
      metadata: {},
      client_reference_id: "org_ref",
      customer: null,
      subscription: null,
      status: "open",
    });
    const gw = createBillingGateway(settings(), s.client);
    expect(await gw.retrieveCheckoutSession("cs_meta")).toEqual({
      organizationId: "org_meta",
      customerId: "cus_1",
      subscriptionId: "sub_1",
      complete: true,
    });
    expect(await gw.retrieveCheckoutSession("cs_ref")).toEqual({
      organizationId: "org_ref",
      customerId: null,
      subscriptionId: null,
      complete: false,
    });
  });

  it("verifies a webhook: needs the secret, and refuses an event of the other mode (N9)", async () => {
    const s = fakeStripeClient();
    const body = (livemode: boolean) => JSON.stringify({ id: "evt_1", livemode });
    await expect(
      createBillingGateway(settings({ webhookSecret: null }), s.client).verifyWebhook(
        body(false),
        "sig",
      ),
    ).rejects.toThrow(/STRIPE_WEBHOOK_SECRET is not set/);
    const test = createBillingGateway(settings(), s.client);
    expect(await test.verifyWebhook(body(false), "sig")).toEqual({ id: "evt_1", livemode: false });
    await expect(test.verifyWebhook(body(false), "bad")).rejects.toThrow(/No signatures/);
    await expect(test.verifyWebhook(body(true), "sig")).rejects.toBeInstanceOf(
      WebhookModeMismatchError,
    );
    const live = createBillingGateway(settings({ mode: "live" }), s.client);
    await expect(live.verifyWebhook(body(false), "sig")).rejects.toBeInstanceOf(
      WebhookModeMismatchError,
    );
  });

  it("the webhook's own cancellation (a stray subscription) bills nothing more", async () => {
    const s = fakeStripeClient();
    s.subscriptions.set("sub_stray", { id: "sub_stray", status: "active" });
    const deps = createBillingGateway(settings(), s.client).webhookDeps();
    expect((await deps.retrieveSubscription("sub_stray")).id).toBe("sub_stray");
    await deps.cancelSubscription!("sub_stray");
    expect(s.calls.find((c) => c.method === "subscriptions.cancel")!.args).toEqual([
      "sub_stray",
      { prorate: false, invoice_now: false },
    ]);
  });

  it("lists what a customer still owes: open and uncollectible invoices with an amount", async () => {
    const s = fakeStripeClient();
    s.invoices.push(
      {
        id: "in_open",
        customer: "cus_1",
        status: "open",
        amount_remaining: 2000,
        hosted_invoice_url: "https://pay/1",
      },
      {
        id: "in_paid_off",
        customer: "cus_1",
        status: "open",
        amount_remaining: 0,
        hosted_invoice_url: null,
      },
      {
        id: "in_bad",
        customer: "cus_1",
        status: "uncollectible",
        amount_remaining: 2000,
        hosted_invoice_url: null,
      },
      {
        id: "in_other",
        customer: "cus_2",
        status: "open",
        amount_remaining: 2000,
        hosted_invoice_url: null,
      },
    );
    expect(await createBillingGateway(settings(), s.client).unpaidInvoices("cus_1")).toEqual([
      { id: "in_open", status: "open", amountDueCents: 2000, payUrl: "https://pay/1" },
      { id: "in_bad", status: "uncollectible", amountDueCents: 2000, payUrl: null },
    ]);
  });
});
