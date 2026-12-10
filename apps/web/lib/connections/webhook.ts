import { and, eq, gt, isNull, like, or } from "drizzle-orm";
import type { Logger } from "@shoko/config/logger";
import type { ConnectionProvider } from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import { lockConnection } from "@shoko/db/connections";

/**
 * D25, issue #35: a provider's signed notice that Shoko's application was de-authorized
 * for an external account (Linear's "OAuthApp revoked", sent when the application is
 * removed from a workspace). It changes no connection's state itself. Each working
 * connection to that account, holding a grant of this server's client, has its tokens made
 * due now: the next sync renews the access token first, and the worker's 5-minute tick
 * renews the refresh token, so the provider's own answer about each grant decides, as
 * everywhere in D25 (`invalid_grant` stops it with the reconnect message; a new pair means
 * the grant still stands and nothing changes). So a notice stops only connections whose
 * own grant the provider refuses, whatever made it send the notice (review of PR #540, R3).
 *
 * The notice names a workspace; a Linear connection's external account id is
 * `<workspace>/<Linear user>` (linear.ts), so every person's connection to the workspace,
 * in every Shoko organization, is checked.
 */

const C = schema.connections;

export type ConnectionWebhookOutcome =
  | { status: 401; result: "refused" }
  | { status: 200; result: "ignored" }
  | { status: 200; result: "checking"; connections: number };

/** The LIKE pattern of ids under `value/`, its wildcards taken literally. */
const under = (value: string) => `${value.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`;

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

  const due = new Date(now);
  const owned = (id?: string) =>
    and(
      id === undefined ? undefined : eq(C.id, id),
      eq(C.provider, provider.id),
      or(
        eq(C.externalAccountId, notice.externalAccountId),
        like(C.externalAccountId, under(notice.externalAccountId)),
      ),
      eq(C.status, "active"),
      eq(C.clientId, provider.client.id),
    );
  const targets = await db.select({ id: C.id }).from(C).where(owned());
  let checking = 0;
  for (const { id } of targets) {
    checking += await db.transaction(async (tx) => {
      // The worker may be refreshing it: wait, then act on the row as it is now.
      await lockConnection(tx, id);
      const changed = await tx
        .update(C)
        .set({ accessExpiresAt: due, refreshExpiresAt: due })
        .where(
          and(
            owned(id),
            // Already due (a redelivery, or a refresh token without a known end): only
            // the access token is moved then.
            or(
              gt(C.refreshExpiresAt, due),
              isNull(C.refreshExpiresAt),
              gt(C.accessExpiresAt, due),
              isNull(C.accessExpiresAt),
            ),
          ),
        )
        .returning({ id: C.id });
      return changed.length;
    });
  }
  logger?.info("provider says the authorization was withdrawn: checking its grants", {
    provider: provider.id,
    connections: checking,
  });
  return { status: 200, result: "checking", connections: checking };
}
