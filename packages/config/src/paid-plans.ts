/**
 * Issue #350: whether paid plans can be bought. It was off from 2026-12-06 (PR #406) until
 * the bound on what a paid organization embeds was live (the metered updates limit,
 * `VOLUME_SWITCHES.meteredUpdatesEnforced` in `@shoko/billing`): without it a paid
 * organization could make Shoko re-embed without limit. Reopened by the PR that switched the
 * bound on; it must not be on while that switch is off.
 *
 * While it is off, Checkout is refused by the server (`checkoutOpen` in `@shoko/config`),
 * Billing shows no Upgrade, and the pricing page, the help and the sync messages say paid
 * plans cannot be bought yet. Existing subscriptions are not touched either way: the
 * webhook, the portal, usage reports and the non-payment steps work as before.
 *
 * Closing Checkout again is this one line, in a forward commit; never by reverting or rolling
 * back the change that switched the bound on, which would leave organizations that subscribed
 * meanwhile without it (D18). No imports, so any package or page can read it.
 */
export const PAID_PLANS_ON_SALE: boolean = true;
