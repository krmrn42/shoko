/**
 * Plan limits for the sync engine (D5, D6). The rules live in @shoko/billing (limits.ts),
 * which owns plans, the free tier, the spending-limit projection and payment grace; this
 * file keeps the engine's imports stable.
 */
export {
  effectiveFrequency,
  isPaid,
  loadOrgLimits as loadLimits,
  type OrgLimits,
} from "@shoko/billing";
