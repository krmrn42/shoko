/**
 * Issue #350: whether paid plans can be bought. Off until the bound on what a paid
 * organization embeds is live for paid plans (the metered updates limit, #379): until then
 * a paid organization could make Shoko re-embed without limit. While it is off, Checkout is
 * refused by the server (`checkoutOpen` in `@shoko/config`), Billing shows no Upgrade, and
 * the pricing page, the help and the sync messages say paid plans cannot be bought yet.
 * Existing subscriptions are not touched: the webhook, the portal, usage reports and the
 * non-payment steps work as before.
 *
 * Reopening Checkout is this one line. No imports, so any package or page can read it.
 */
export const PAID_PLANS_ON_SALE: boolean = false;
