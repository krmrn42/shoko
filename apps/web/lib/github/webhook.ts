import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Logger } from "@shoko/config/logger";
import { verifyWebhookSignature } from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";

/**
 * D24: GitHub App webhooks, only to flag libraries sooner than their next sync would. The
 * sync-time check (worker, every slice) stays the authority: a webhook can only mark
 * libraries failed or make them sync again, never grant access or change what a library
 * reads. Signed with the webhook secret (`X-Hub-Signature-256`, verified over the exact
 * body before parsing); every update is idempotent, so redeliveries are harmless.
 *
 * - `installation` `deleted`: links get `removed_at`, their libraries fail.
 * - `installation` `suspend`: links get `suspended_at`, their libraries fail.
 * - `installation` `unsuspend`: `suspended_at` cleared, the failed libraries sync at the
 *   next tick (which re-checks everything).
 * - `installation_repositories` `removed`: libraries of the removed repositories fail.
 * Everything else is acknowledged and ignored. No push-triggered syncs.
 */

export const UNINSTALLED =
  "The Shoko GitHub App was uninstalled from this repository's account, so Shoko stopped syncing this library and reads nothing from it. What was indexed stays searchable until you delete the library. To sync it again, install the app and add the repository as a new library.";
export const SUSPENDED =
  "The Shoko GitHub App installation for this repository was suspended on GitHub, so Shoko stopped syncing this library. What was indexed stays searchable. Once it is unsuspended, the next sync continues.";
export const REPOSITORY_REMOVED =
  "This repository was removed from the Shoko GitHub App installation, so Shoko stopped syncing it. What was indexed stays searchable until you delete the library. Add the repository to the installation on GitHub again, then use Sync now.";

const L = schema.libraries;
const G = schema.githubInstallations;

interface Payload {
  action?: string;
  installation?: { id?: number };
  repositories_removed?: Array<{ id?: number }>;
}

export type WebhookOutcome =
  | { status: 401; result: "bad_signature" }
  | { status: 400; result: "bad_payload" }
  | { status: 200; result: "ignored" | "flagged" | "resumed"; libraries: number };

export async function handleGithubWebhook(
  db: Database,
  input: { secret: string; body: string; signature: string | null; event: string | null },
  logger?: Logger,
  now = new Date(),
): Promise<WebhookOutcome> {
  if (!verifyWebhookSignature(input.secret, input.body, input.signature)) {
    return { status: 401, result: "bad_signature" };
  }
  let payload: Payload;
  try {
    payload = JSON.parse(input.body) as Payload;
  } catch {
    return { status: 400, result: "bad_payload" };
  }
  const installationId = payload.installation?.id;
  if (!Number.isSafeInteger(installationId))
    return { status: 200, result: "ignored", libraries: 0 };
  const id = installationId!;

  const fail = async (message: string, repositoryIds?: number[]) => {
    const rows = await db
      .update(L)
      .set({ status: "error", lastError: message })
      .where(
        and(
          eq(L.githubInstallationId, id),
          isNull(L.deletionRequestedAt),
          ...(repositoryIds ? [inArray(L.githubRepositoryId, repositoryIds)] : []),
        ),
      )
      .returning({ id: L.id });
    return rows.length;
  };

  let outcome: WebhookOutcome = { status: 200, result: "ignored", libraries: 0 };
  if (input.event === "installation" && payload.action === "deleted") {
    await db
      .update(G)
      .set({ removedAt: sql`coalesce(${G.removedAt}, ${now})` })
      .where(eq(G.installationId, id));
    outcome = { status: 200, result: "flagged", libraries: await fail(UNINSTALLED) };
  } else if (input.event === "installation" && payload.action === "suspend") {
    await db
      .update(G)
      .set({ suspendedAt: sql`coalesce(${G.suspendedAt}, ${now})` })
      .where(eq(G.installationId, id));
    outcome = { status: 200, result: "flagged", libraries: await fail(SUSPENDED) };
  } else if (input.event === "installation" && payload.action === "unsuspend") {
    await db.update(G).set({ suspendedAt: null }).where(eq(G.installationId, id));
    const rows = await db
      .update(L)
      .set({ nextSyncAt: now })
      .where(
        and(
          eq(L.githubInstallationId, id),
          isNull(L.deletionRequestedAt),
          eq(L.status, "error"),
          eq(L.lastError, SUSPENDED),
        ),
      )
      .returning({ id: L.id });
    outcome = { status: 200, result: "resumed", libraries: rows.length };
  } else if (input.event === "installation_repositories" && payload.action === "removed") {
    const removed = (payload.repositories_removed ?? [])
      .map((r) => r.id)
      .filter((r): r is number => Number.isSafeInteger(r));
    if (removed.length > 0) {
      outcome = {
        status: 200,
        result: "flagged",
        libraries: await fail(REPOSITORY_REMOVED, removed),
      };
    }
  }
  if (outcome.result !== "ignored") {
    logger?.info("github webhook", {
      event: input.event,
      action: payload.action,
      installationId: id,
      ...outcome,
    });
  }
  return outcome;
}
