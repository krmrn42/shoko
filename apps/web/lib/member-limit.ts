import type { MemberLimit } from "@shoko/auth";
import { isPaid } from "@shoko/billing";
import { FREE_MEMBER_LIMIT_ON, memberLimitFor } from "@shoko/billing/units";
import { checkoutOpen, type Config } from "@shoko/config";
import type { Database } from "@shoko/db";

/**
 * #375 (D33): the member limit of an organization's plan, for `createAuth`, which enforces
 * it on every path that adds a member. `on` says whether it is enforced (`memberLimitOn`);
 * tests pass true to run the rule.
 */
export function planMemberLimit(db: Database, on = FREE_MEMBER_LIMIT_ON): MemberLimit {
  return async (organizationId) => memberLimitFor(await isPaid(db, organizationId), on);
}

/**
 * Whether this deployment enforces the free plan's member limit: the switch in
 * `@shoko/billing` (off until the Team plan, #379), and only where a new paid plan can be
 * bought (`checkoutOpen`: Stripe configured and `PAID_PLANS_ON_SALE`, #350). The refusal's
 * way out is Upgrade in Settings, Billing; without Stripe, or with Checkout closed, that
 * page offers no Upgrade, so a limit there would have no way out.
 */
export function memberLimitOn(config: Pick<Config, "stripe">, on = FREE_MEMBER_LIMIT_ON): boolean {
  return on && checkoutOpen(config);
}
