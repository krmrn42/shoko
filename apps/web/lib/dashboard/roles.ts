import {
  assertCanManage,
  getMemberRoles,
  rolesCan,
  type ManagementAction,
  type OrgRole,
} from "@shoko/access";
import { eq } from "drizzle-orm";
import { schema } from "@shoko/db";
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

/** Thrown when an operation needs a verified email (security review H2). */
export const VERIFY_EMAIL_FIRST = "Verify your email address first: open the link we sent you.";

/**
 * Adding libraries, inviting people and creating agents or keys cost money or reach other
 * people, so they need a verified email address (security review H2). Since N1 no session
 * exists before verification, so this is a second line behind sign-in.
 */
export async function requireVerifiedEmail(ctx: DashboardContext): Promise<void> {
  const rows = await ctx.db
    .select({ verified: schema.users.emailVerified })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.actor.userId))
    .limit(1);
  if (!rows[0]?.verified) throw new ActionError(VERIFY_EMAIL_FIRST);
}
