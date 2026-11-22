import { schema, type Database } from "@shoko/db";
import type { Actor } from "./context";

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Executor = Database | Tx;

/** One row per management action. Never put tokens, keys or secrets in `metadata`. */
export async function audit(
  db: Executor,
  actor: Actor,
  action: string,
  target: { type: string; id: string } | null,
  metadata?: Record<string, unknown>,
  organizationId: string = actor.organizationId,
): Promise<void> {
  await db.insert(schema.auditLog).values({
    organizationId,
    actorType: "user",
    actorId: actor.userId,
    action,
    targetType: target?.type ?? null,
    targetId: target?.id ?? null,
    metadata: metadata ?? null,
  });
}
