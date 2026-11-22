import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { FREE_TIER, PRICE_CENTS_PER_GB_MONTH } from "@shoko/billing";
import { schema } from "@shoko/db";
import type { DashboardContext } from "./context";
import { viewerLibraryScope } from "./groups";
import { planFor, usageFor } from "./plan";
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
      libraries: sql<number>`(select count(*)::int from ${schema.libraries} l where l.organization_id = ${orgId} and l.status <> 'deleting')`,
      synced: sql<number>`(select count(*)::int from ${schema.libraries} l where l.organization_id = ${orgId} and l.status <> 'deleting' and l.last_synced_at is not null)`,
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
    .where(and(eq(schema.libraries.organizationId, orgId), ne(schema.libraries.status, "deleting")))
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

/** Billing page: read-only usage against the plan (D5, D6). Stripe comes later. */
export async function usageSummary(ctx: DashboardContext) {
  const scope = await viewerLibraryScope(ctx);
  const orgId = ctx.actor.organizationId;
  const [plan, usage, libraries] = await Promise.all([
    planFor(ctx.db, orgId),
    usageFor(ctx.db, orgId),
    ctx.db
      .select({
        id: schema.libraries.id,
        name: schema.libraries.name,
        storedBytes: schema.libraries.storedBytes,
        syncFrequency: schema.libraries.syncFrequency,
        documentCount: schema.libraries.documentCount,
      })
      .from(schema.libraries)
      .where(
        and(eq(schema.libraries.organizationId, orgId), ne(schema.libraries.status, "deleting")),
      )
      .orderBy(sql`${schema.libraries.storedBytes} desc`),
  ]);
  return {
    plan,
    usage,
    // Plain members see only the libraries they can read by name (L4).
    libraries: scope ? libraries.filter((l) => scope.has(l.id)) : libraries,
    limits: FREE_TIER,
    prices: PRICE_CENTS_PER_GB_MONTH,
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
        sql`${schema.libraries.status} in ('pending', 'syncing', 'deleting')`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}
