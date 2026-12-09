import Stripe from "stripe";

/**
 * An in-memory stand-in for the parts of the Stripe API the setup script and the billing
 * gateway call. Only the fields Shoko reads are modelled; it never touches the network.
 */
type Obj = Record<string, unknown> & { id: string };

function listOf<T>(items: T[]) {
  const promise = Promise.resolve({ object: "list", data: items, has_more: false });
  return Object.assign(promise, {
    async *[Symbol.asyncIterator]() {
      for (const item of items) yield item;
    },
  });
}

export function fakeStripeClient(options: { livemode?: boolean } = {}) {
  const livemode = options.livemode ?? false;
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}_fake_${++seq}`;
  const products = new Map<string, Obj>();
  const prices = new Map<string, Obj>();
  const meters = new Map<string, Obj>();
  const portals = new Map<string, Obj>();
  const endpoints = new Map<string, Obj>();
  const subscriptions = new Map<string, Obj>();
  const invoices: Obj[] = [];
  const checkoutSessions = new Map<string, Obj>();
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const record = (method: string, ...args: unknown[]) => calls.push({ method, args });

  const notFound = (what: string) =>
    new Stripe.errors.StripeInvalidRequestError({
      message: `No such ${what}`,
      statusCode: 404,
      code: "resource_missing",
    } as never);

  const priceView = (p: Obj) => ({ ...p });

  const client = {
    products: {
      async retrieve(id: string) {
        const p = products.get(id);
        if (!p) throw notFound("product");
        return { ...p };
      },
      async create(params: Record<string, unknown>) {
        record("products.create", params);
        const p = { active: true, unit_label: null, ...params, id: params.id as string } as Obj;
        products.set(p.id, p);
        return { ...p };
      },
      async update(id: string, params: Record<string, unknown>) {
        record("products.update", id, params);
        const p = { ...products.get(id)!, ...params } as Obj;
        products.set(id, p);
        return { ...p };
      },
    },
    billing: {
      meters: {
        list: () => listOf([...meters.values()]),
        async create(params: Record<string, unknown>) {
          record("meters.create", params);
          const m = { ...params, id: nextId("mtr"), status: "active" } as Obj;
          meters.set(m.id, m);
          return m;
        },
        async reactivate(id: string) {
          record("meters.reactivate", id);
          const m = { ...meters.get(id)!, status: "active" } as Obj;
          meters.set(id, m);
          return m;
        },
      },
      meterEvents: {
        async create(params: Record<string, unknown>) {
          record("meterEvents.create", params);
          return { ...params, object: "billing.meter_event" };
        },
      },
    },
    prices: {
      list(params: { lookup_keys?: string[]; active?: boolean }) {
        const data = [...prices.values()].filter(
          (p) =>
            (!params.lookup_keys || params.lookup_keys.includes(p.lookup_key as string)) &&
            (params.active === undefined || p.active === params.active),
        );
        return listOf(data.map(priceView));
      },
      async create(params: Record<string, unknown>) {
        record("prices.create", params);
        const { transfer_lookup_key, tiers, ...rest } = params;
        if (transfer_lookup_key) {
          for (const p of prices.values()) {
            if (p.lookup_key === rest.lookup_key) p.lookup_key = null;
          }
        }
        const recurring = rest.recurring as Record<string, unknown> | undefined;
        const p = {
          object: "price",
          active: true,
          livemode,
          type: recurring ? "recurring" : "one_time",
          billing_scheme: "per_unit",
          tiers_mode: null,
          unit_amount: null,
          ...rest,
          recurring: recurring ? { interval_count: 1, meter: null, ...recurring } : null,
          tiers: Array.isArray(tiers)
            ? tiers.map((t: Record<string, unknown>) => ({
                flat_amount: t.flat_amount ?? null,
                flat_amount_decimal: null,
                unit_amount: t.unit_amount ?? null,
                unit_amount_decimal:
                  t.unit_amount_decimal != null ? String(t.unit_amount_decimal) : null,
                up_to: t.up_to === "inf" ? null : t.up_to,
              }))
            : null,
          id: nextId("price"),
        } as Obj;
        prices.set(p.id, p);
        return priceView(p);
      },
      async update(id: string, params: Record<string, unknown>) {
        record("prices.update", id, params);
        const p = { ...prices.get(id)!, ...params } as Obj;
        prices.set(id, p);
        return priceView(p);
      },
    },
    billingPortal: {
      sessions: {
        async create(params: Record<string, unknown>) {
          record("portal.session", params);
          return { id: nextId("bps"), url: "https://billing.stripe.test/p/session/x" };
        },
      },
      configurations: {
        list: () => listOf([...portals.values()]),
        async create(params: Record<string, unknown>) {
          record("portal.create", params);
          const c = { ...params, id: nextId("bpc"), active: true } as Obj;
          portals.set(c.id, c);
          return c;
        },
        async update(id: string, params: Record<string, unknown>) {
          record("portal.update", id, params);
          const c = { ...portals.get(id)!, ...params } as Obj;
          portals.set(id, c);
          return c;
        },
      },
    },
    webhookEndpoints: {
      list: () => listOf([...endpoints.values()]),
      async create(params: Record<string, unknown>) {
        record("webhooks.create", params);
        const e = { ...params, id: nextId("we"), secret: "whsec_fake" } as Obj;
        endpoints.set(e.id, e);
        return e;
      },
      async update(id: string, params: Record<string, unknown>) {
        record("webhooks.update", id, params);
        const e = { ...endpoints.get(id)!, ...params } as Obj;
        endpoints.set(id, e);
        return e;
      },
      async del(id: string) {
        record("webhooks.del", id);
        endpoints.delete(id);
        return { id, deleted: true };
      },
    },
    customers: {
      async create(params: Record<string, unknown>, options?: Record<string, unknown>) {
        record("customers.create", params, options);
        return { ...params, id: nextId("cus") };
      },
    },
    checkout: {
      sessions: {
        async create(params: Record<string, unknown>) {
          record("checkout.create", params);
          return { id: nextId("cs_test"), url: "https://checkout.stripe.test/c/pay/x" };
        },
        async retrieve(id: string) {
          const c = checkoutSessions.get(id);
          if (!c) throw notFound("checkout session");
          return { ...c };
        },
      },
    },
    invoices: {
      async list(params: { customer: string; status: string }) {
        record("invoices.list", params);
        const data = invoices.filter(
          (i) => i.customer === params.customer && i.status === params.status,
        );
        return { object: "list", data, has_more: false };
      },
    },
    webhooks: {
      /** Stands in for the signature check: "bad" fails it, anything else passes. */
      async constructEventAsync(body: string, signature: string) {
        if (signature === "bad")
          throw new Error("No signatures found matching the expected signature");
        return JSON.parse(body);
      },
    },
    subscriptions: {
      async retrieve(id: string) {
        const s = subscriptions.get(id);
        if (!s) throw notFound("subscription");
        return { ...s };
      },
      async update(id: string, params: Record<string, unknown>) {
        record("subscriptions.update", id, params);
        const s = { ...subscriptions.get(id)!, ...params } as Obj;
        subscriptions.set(id, s);
        return { ...s };
      },
      async cancel(id: string, params: Record<string, unknown>) {
        record("subscriptions.cancel", id, params);
        const s = { ...subscriptions.get(id)!, status: "canceled" } as Obj;
        subscriptions.set(id, s);
        return { ...s };
      },
    },
  };

  return {
    client: client as unknown as Stripe,
    products,
    prices,
    meters,
    subscriptions,
    invoices,
    checkoutSessions,
    calls,
    created: () => calls.filter((c) => /\.create$/.test(c.method)).map((c) => c.method),
  };
}
