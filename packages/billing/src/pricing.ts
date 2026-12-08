/**
 * Prices and the rules that end a paid plan (D33, issue #379). Owner-only (CODEOWNERS): a
 * price, and switching on what a cancellation removes, change what customers pay or keep.
 *
 * Team is one licensed Stripe price, $20 a team a month, billed in advance: Checkout charges
 * the first month at once and every renewal charges the next month's. Nothing is metered,
 * nothing is billed after a month, and nothing is prorated (setup.ts, stripe.ts). Team's
 * limits are in volume.ts (`TEAM_VOLUME_BYTES`).
 */

/** D33: Team, a team a month, in US cents, paid in advance. */
export const TEAM_PRICE_CENTS = 2_000;

/**
 * D33: a cancelled team's content over the free plan stays searchable this many days after
 * its paid month ends, then follows the non-payment schedule (hidden, then deleted), after an
 * email to its owners.
 */
export const CANCELLED_SEARCHABLE_DAYS = 30;

/**
 * The switch for that schedule: a team whose last paid month started at or after this
 * instant follows it; one whose last month started earlier keeps everything, as the terms
 * promised when it paid for that month (`terms.md`: "a change applies to you from your next
 * billing period"). `null`: switched off, every cancelled team keeps everything searchable
 * (the terms say so today: "then the free plan applies and nothing is deleted").
 *
 * Switched on only by the PR that publishes the new terms (#381), after the owners have been
 * emailed about the change, set to an instant no earlier than that email.
 */
export const CANCELLED_TEAM_SCHEDULE_FROM: Date | null = null;
