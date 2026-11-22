import {
  assertCanManage,
  getMemberRoles,
  rolesCan,
  type ManagementAction,
  type OrgRole,
} from "@shoko/access";
import type { DashboardContext } from "./context";
import { ActionError } from "./context";

export interface Membership {
  roles: OrgRole[];
  isOwner: boolean;
  isAdmin: boolean;
  can: (action: ManagementAction) => boolean;
}

/**
 * The actor's roles in the active organization. A session can outlive its membership
 * (an admin removed the person), so every read starts here.
 */
export async function requireMember(ctx: DashboardContext): Promise<Membership> {
  const roles = await getMemberRoles(ctx.db, ctx.actor.userId, ctx.actor.organizationId);
  if (!roles) throw new ActionError("You are not a member of this organization.");
  return {
    roles,
    isOwner: roles.includes("owner"),
    isAdmin: roles.includes("owner") || roles.includes("admin"),
    can: (action) => rolesCan(roles, action),
  };
}

/** Management guard (D17): owners and admins, through @shoko/access. */
export function requireManage(ctx: DashboardContext, action: ManagementAction) {
  return assertCanManage(ctx.db, ctx.actor.userId, ctx.actor.organizationId, action);
}
