import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { connectionRemovedMessage } from "@shoko/connectors";
import { schema } from "@shoko/db";
import { lockConnection } from "@shoko/db/connections";
import { audit } from "../dashboard/audit";
import { NotFoundError, ValidationError, type DashboardContext } from "../dashboard/context";
import { requireManage, requireVerifiedEmail } from "../dashboard/roles";
import { providersOf } from "./flow";

/**
 * D25, issue #30: an organization's connections as owners and admins see and remove them.
 * Members see none of it. Every read here selects `connectionColumns`: web encrypted the
 * tokens at the callback and never selects them again; only the worker decrypts.
 */

const C = schema.connections;
const L = schema.libraries;

const connectionColumns = {
  id: C.id,
  provider: C.provider,
  displayName: C.displayName,
  status: C.status,
  lastError: C.lastError,
  connectedAt: C.connectedAt,
  verifiedAt: C.verifiedAt,
  connectedByExternalLogin: C.connectedByExternalLogin,
  connectedByName: schema.users.name,
  connectedByStillMember: sql<boolean>`exists (select 1 from ${schema.members} m where m.user_id = ${C.connectedByUserId} and m.organization_id = ${C.organizationId})`,
  libraries: sql<number>`(select count(*)::int from ${L} l where l.connection_id = ${C.id} and l.organization_id = ${C.organizationId} and l.deletion_requested_at is null)`,
};

function withProvider<T extends { provider: string }>(ctx: DashboardContext, row: T) {
  const provider = providersOf(ctx).get(row.provider);
  return {
    ...row,
    providerLabel: provider?.label ?? row.provider,
    /** False when this server has no client for the provider: it cannot be reconnected here. */
    configured: Boolean(provider),
  };
}

/** The organization's connections that were not removed, by provider and name. */
export async function listSourceConnections(ctx: DashboardContext) {
  await requireManage(ctx, "library.manage");
  const rows = await ctx.db
    .select(connectionColumns)
    .from(C)
    .leftJoin(schema.users, eq(schema.users.id, C.connectedByUserId))
    .where(and(eq(C.organizationId, ctx.actor.organizationId), ne(C.status, "removed")))
    .orderBy(C.provider, sql`lower(${C.displayName})`);
  return rows.map((row) => withProvider(ctx, row));
}

export type SourceConnection = Awaited<ReturnType<typeof listSourceConnections>>[number];

/** The connection behind a library, for its page; null when it is not this organization's. */
export async function libraryConnection(ctx: DashboardContext, connectionId: string) {
  await requireManage(ctx, "library.manage");
  const [row] = await ctx.db
    .select(connectionColumns)
    .from(C)
    .leftJoin(schema.users, eq(schema.users.id, C.connectedByUserId))
    .where(and(eq(C.organizationId, ctx.actor.organizationId), eq(C.id, connectionId)))
    .limit(1);
  return row ? withProvider(ctx, row) : null;
}

/**
 * Remove a connection. At once, in one transaction: the connection is `removed` (no sync
 * reads through it any more, whatever the worker does next), and its libraries are either
 * kept (they stop syncing with a message and stay searchable until deleted) or marked for
 * deletion, as the person chose. Then the worker is asked to revoke the tokens at the
 * provider and delete them; if that cannot be queued, the tick asks again.
 */
export async function removeConnection(
  ctx: DashboardContext,
  connectionId: string,
  options: { libraries: "keep" | "delete" },
  now = new Date(),
): Promise<{ libraries: number }> {
  await requireManage(ctx, "library.manage");
  await requireVerifiedEmail(ctx);
  if (options.libraries !== "keep" && options.libraries !== "delete") {
    throw new ValidationError({ libraries: "Choose what happens to the libraries." });
  }
  const orgId = ctx.actor.organizationId;
  const libraries = await ctx.db.transaction(async (tx) => {
    await lockConnection(tx, connectionId);
    const [connection] = await tx
      .select({ id: C.id, provider: C.provider, displayName: C.displayName })
      .from(C)
      .where(and(eq(C.id, connectionId), eq(C.organizationId, orgId), ne(C.status, "removed")))
      .limit(1);
    // Missing, already removed and another organization's answer alike.
    if (!connection) throw new NotFoundError("That connection");
    await tx
      .update(C)
      .set({ status: "removed", removedAt: now, revokeAttempts: 0, lastError: null })
      .where(eq(C.id, connection.id));
    // A picker left open must not add libraries to a removed connection.
    await tx
      .delete(schema.connectionFlows)
      .where(
        and(
          eq(schema.connectionFlows.connectionId, connection.id),
          eq(schema.connectionFlows.organizationId, orgId),
        ),
      );
    const mine = and(
      eq(L.connectionId, connection.id),
      eq(L.organizationId, orgId),
      isNull(L.deletionRequestedAt),
    );
    const label = providersOf(ctx).get(connection.provider)?.label ?? connection.provider;
    const affected =
      options.libraries === "delete"
        ? await tx
            .update(L)
            .set({ status: "deleting", deletionRequestedAt: now })
            .where(mine)
            .returning({ id: L.id })
        : await tx
            .update(L)
            .set({ status: "error", lastError: connectionRemovedMessage(label) })
            .where(mine)
            .returning({ id: L.id });
    await audit(
      tx,
      ctx.actor,
      "connection.remove",
      { type: "connection", id: connection.id },
      {
        provider: connection.provider,
        account: connection.displayName,
        libraries: options.libraries,
        libraryCount: affected.length,
      },
    );
    return affected;
  });
  if (options.libraries === "delete") {
    for (const library of libraries) {
      try {
        await ctx.jobs.enqueueLibraryDeletion({ organizationId: orgId, libraryId: library.id });
      } catch {
        // The tick re-sends deletions that did not finish.
      }
    }
  }
  try {
    await ctx.jobs.enqueueConnectionRevocation({ organizationId: orgId, connectionId });
  } catch {
    // The tick re-sends revocations of removed connections that still hold tokens.
  }
  return { libraries: libraries.length };
}
