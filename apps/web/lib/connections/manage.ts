import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { connectionRemovedMessage } from "@shoko/connectors";
import { schema } from "@shoko/db";
import { lockConnection } from "@shoko/db/connections";
import { audit } from "../dashboard/audit";
import { NotFoundError, ValidationError, type DashboardContext } from "../dashboard/context";
import { requireManage, requireMember, requireVerifiedEmail } from "../dashboard/roles";
import { providersOf, repairedFlow } from "./flow";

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
  clientId: C.clientId,
  lastError: C.lastError,
  connectedAt: C.connectedAt,
  verifiedAt: C.verifiedAt,
  connectedByExternalLogin: C.connectedByExternalLogin,
  connectedByName: schema.users.name,
  connectedByStillMember: sql<boolean>`exists (select 1 from ${schema.members} m where m.user_id = ${C.connectedByUserId} and m.organization_id = ${C.organizationId})`,
  libraries: sql<number>`(select count(*)::int from ${L} l where l.connection_id = ${C.id} and l.organization_id = ${C.organizationId} and l.deletion_requested_at is null)`,
};

function withProvider<T extends { provider: string; clientId: string }>(
  ctx: DashboardContext,
  { clientId, ...row }: T,
) {
  const provider = providersOf(ctx).get(row.provider);
  return {
    ...row,
    providerLabel: provider?.label ?? row.provider,
    /** False when this server has no client for the provider: it cannot be reconnected here. */
    configured: Boolean(provider),
    /**
     * The grant belongs to another of Shoko's clients than this server's (a client changed
     * on purpose, or a deploy with the wrong one). Not shown as a state: only an
     * authorization through this server's client would make the two agree.
     */
    otherClient: Boolean(provider) && clientId !== provider!.client.id,
    /**
     * Shoko can ask the provider to withdraw its authorization (the provider has a
     * revocation endpoint and this server a client for it). Otherwise removing only
     * deletes Shoko's tokens, and the person withdraws the authorization at the provider.
     */
    revocable: Boolean(provider?.revokeUrl),
  };
}

/**
 * The organization's connections, by provider and name: every one that was not removed,
 * and the removed ones that still have libraries (kept at the removal: they stay listed so
 * the person can connect the account again, which repairs them, issue #29). Each with the
 * names of its libraries, for the Remove dialog.
 */
export async function listSourceConnections(ctx: DashboardContext) {
  await requireManage(ctx, "library.manage");
  const orgId = ctx.actor.organizationId;
  const rows = await ctx.db
    .select(connectionColumns)
    .from(C)
    .leftJoin(schema.users, eq(schema.users.id, C.connectedByUserId))
    .where(
      and(
        eq(C.organizationId, orgId),
        sql`(${C.status} <> 'removed' or exists (select 1 from ${L} l where l.connection_id = ${C.id} and l.organization_id = ${C.organizationId} and l.deletion_requested_at is null))`,
      ),
    )
    .orderBy(C.provider, sql`lower(${C.displayName})`);
  const libraries = await ctx.db
    .select({ connectionId: L.connectionId, name: L.name })
    .from(L)
    .where(
      and(eq(L.organizationId, orgId), isNotNull(L.connectionId), isNull(L.deletionRequestedAt)),
    )
    .orderBy(sql`lower(${L.name})`);
  const sameName = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
    a.provider === b.provider && a.displayName.toLowerCase() === b.displayName.toLowerCase();
  return rows.map((row) => {
    const withLabel = withProvider(ctx, row);
    // Two people's connections to one account (Linear, issue #35): each title also names
    // the person at the provider, so Remove and Reconnect are not pressed on the wrong one.
    const who = row.connectedByExternalLogin ?? row.connectedByName;
    const shared =
      who !== null && rows.some((other) => other.id !== row.id && sameName(row, other));
    return {
      ...withLabel,
      title: `${withLabel.providerLabel}: ${row.displayName}${shared ? ` (${who})` : ""}`,
      libraryNames: libraries.filter((l) => l.connectionId === row.id).map((l) => l.name),
    };
  });
}

/**
 * The connection the flow `flowId` repaired, for the notice on Libraries; null unless that
 * flow, of this person, session and organization, recorded a repair (`repairedFlow`). The
 * URL gives only the flow's id; the names come from the database.
 */
export async function repairedConnection(ctx: DashboardContext, flowId: string) {
  const me = await requireMember(ctx);
  if (!me.can("library.manage")) return null;
  const connectionId = await repairedFlow(ctx, flowId);
  return connectionId ? libraryConnection(ctx, connectionId) : null;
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
  options: {
    libraries: "keep" | "delete";
    /**
     * The connection's account name, typed by the person: required when libraries read
     * through it (issue #29), as deleting a library asks for the library's name.
     */
    confirmation?: string;
  },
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
    const [{ reading } = { reading: 0 }] = await tx
      .select({ reading: sql<number>`count(*)::int` })
      .from(L)
      .where(
        and(
          eq(L.connectionId, connection.id),
          eq(L.organizationId, orgId),
          isNull(L.deletionRequestedAt),
        ),
      );
    if (reading > 0 && (options.confirmation ?? "").trim() !== connection.displayName) {
      throw new ValidationError({
        confirmation: `Type ${connection.displayName} to confirm. ${reading} ${reading === 1 ? "library is" : "libraries are"} read through this connection.`,
      });
    }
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
