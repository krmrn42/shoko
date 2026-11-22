import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { schema } from "@shoko/db";
import type { DashboardContext } from "./context";
import { viewerLibraryScope } from "./groups";
import { requireMember } from "./roles";

/**
 * First-run state (go-to-market 3.1): add a library, watch it sync, connect an agent.
 * "Connected" means a person approved an AI client in this organization, or an agent API
 * key here has been used.
 */
export async function onboardingState(ctx: DashboardContext) {
  const me = await requireMember(ctx);
  const orgId = ctx.actor.organizationId;
  const [row] = await ctx.db
    .select({
      libraries: sql<number>`(select count(*)::int from ${schema.libraries} l where l.organization_id = ${orgId} and l.deletion_requested_at is null)`,
      synced: sql<number>`(select count(*)::int from ${schema.libraries} l where l.organization_id = ${orgId} and l.deletion_requested_at is null and l.last_synced_at is not null)`,
      consents: sql<number>`(select count(*)::int from ${schema.oauthConsents} c where c.reference_id = ${orgId})`,
      keysUsed: sql<number>`(select count(*)::int from ${schema.agentApiKeys} k where k.organization_id = ${orgId} and k.last_used_at is not null)`,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  const firstLibrary = await ctx.db
    .select({
      id: schema.libraries.id,
      name: schema.libraries.name,
      status: schema.libraries.status,
    })
    .from(schema.libraries)
    .where(
      and(eq(schema.libraries.organizationId, orgId), isNull(schema.libraries.deletionRequestedAt)),
    )
    .orderBy(schema.libraries.createdAt)
    .limit(1);
  const added = (row?.libraries ?? 0) > 0;
  const synced = (row?.synced ?? 0) > 0;
  const connected = (row?.consents ?? 0) + (row?.keysUsed ?? 0) > 0;
  // A plain member is not shown the name of a library they cannot read (L4).
  const scope = me.isAdmin ? null : await viewerLibraryScope(ctx);
  const first =
    firstLibrary[0] && (!scope || scope.has(firstLibrary[0].id)) ? firstLibrary[0] : null;
  return {
    added,
    synced,
    connected,
    done: added && synced && connected,
    firstLibrary: first,
    canManage: me.isAdmin,
  };
}

/** Whether any library in the organization is mid-sync (drives polling). */
export async function anySyncing(ctx: DashboardContext) {
  const rows = await ctx.db
    .select({ id: schema.libraries.id })
    .from(schema.libraries)
    .where(
      and(
        eq(schema.libraries.organizationId, ctx.actor.organizationId),
        isNotNull(schema.libraries.id),
        sql`(${schema.libraries.status} in ('pending', 'syncing') or ${schema.libraries.deletionRequestedAt} is not null)`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}
