import { and, eq } from "drizzle-orm";
import type { Logger } from "@shoko/config/logger";
import { reconnectMessage, type ConnectionProvider } from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import { lockConnection, markNeedsReauth } from "@shoko/db/connections";

/**
 * D25, issue #35: a provider's signed notice that Shoko's application was de-authorized
 * for an external account (Linear's "OAuthApp revoked", sent when the application is
 * removed from a workspace). It only flags: every working connection to that account,
 * holding a grant of this server's client, needs reconnecting, with the same message and
 * the same effect as the worker's finding (`invalid_grant`, a refused token). Nothing is
 * read from the provider and nothing is granted; an unsigned, wrongly signed or stale
 * request changes nothing. Redeliveries find the connections already marked.
 *
 * The account is the provider's (a Linear workspace), so connections of every Shoko
 * organization that read that workspace are marked: the application was removed from the
 * workspace, not from one person's grant.
 */

const C = schema.connections;

export type ConnectionWebhookOutcome =
  | { status: 401; result: "refused" }
  | { status: 200; result: "ignored" }
  | { status: 200; result: "marked"; connections: number };

export async function handleConnectionWebhook(
  db: Database,
  provider: ConnectionProvider,
  input: { body: string; headers: Headers },
  logger?: Logger,
  now = Date.now(),
): Promise<ConnectionWebhookOutcome> {
  if (!provider.revocationWebhook) return { status: 200, result: "ignored" };
  const notice = provider.revocationWebhook.read({ ...input, now });
  if (notice.kind === "refused") return { status: 401, result: "refused" };
  if (notice.kind === "ignored") return { status: 200, result: "ignored" };

  const targets = await db
    .select({ id: C.id })
    .from(C)
    .where(
      and(
        eq(C.provider, provider.id),
        eq(C.externalAccountId, notice.externalAccountId),
        eq(C.status, "active"),
        eq(C.clientId, provider.client.id),
      ),
    );
  let marked = 0;
  for (const { id } of targets) {
    marked += await db.transaction(async (tx) => {
      // The worker may be refreshing it: wait, then decide on the row as it is now.
      await lockConnection(tx, id);
      const [row] = await tx
        .select({
          id: C.id,
          organizationId: C.organizationId,
          status: C.status,
          clientId: C.clientId,
        })
        .from(C)
        .where(eq(C.id, id))
        .limit(1);
      // Removed, already stopped, or reconnected through another client meanwhile.
      if (!row || row.status !== "active" || row.clientId !== provider.client.id) return 0;
      await markNeedsReauth(tx, row, reconnectMessage(provider.label));
      return 1;
    });
  }
  logger?.info("connection revoked at the provider", {
    provider: provider.id,
    connections: marked,
  });
  return { status: 200, result: "marked", connections: marked };
}
