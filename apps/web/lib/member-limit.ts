import type { MemberLimit } from "@shoko/auth";
import { isPaid } from "@shoko/billing";
import { FREE_MEMBER_LIMIT_ON, memberLimitFor } from "@shoko/billing/units";
import type { Database } from "@shoko/db";

/**
 * #375 (D33): the member limit of an organization's plan, for `createAuth`, which enforces
 * it on every path that adds a member. `on` is the switch in `@shoko/billing` (off until the
 * Team plan, #379); tests pass true to run the rule.
 */
export function planMemberLimit(db: Database, on = FREE_MEMBER_LIMIT_ON): MemberLimit {
  return async (organizationId) => memberLimitFor(await isPaid(db, organizationId), on);
}
