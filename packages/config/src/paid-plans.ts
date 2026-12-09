/**
 * Issue #350: whether paid plans can be bought. Closed while a paid organization could
 * make Shoko re-embed without limit; since #379 every paid organization is on Team and held
 * at 1 GB of updates a billing period, but it stays closed until the pricing page, terms and
 * help quote Team's $20 (#381, D18). While it is off, Checkout is refused by the server
 * (`checkoutOpen` in `@shoko/config`), Billing shows no Upgrade and quotes no price, and the
 * pricing page, the help and the sync messages say paid plans cannot be bought yet. Existing
 * subscriptions are not touched: the webhook, the portal and the non-payment steps work as
 * before.
 *
 * Reopening Checkout is this one line, in the PR that carries #381's text. No imports, so
 * any package or page can read it.
 */
export const PAID_PLANS_ON_SALE: boolean = false;
