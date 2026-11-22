import { sql } from "drizzle-orm";
import type { Database } from "./client";
import { mcpToolDays } from "./schema/shoko";

export interface ToolCall {
  organizationId: string;
  tool: string;
  principalType: "user" | "agent";
  now?: Date;
}

/**
 * Count one successful MCP tool call: add 1 to the row for this organization, UTC day, tool
 * and principal type (created on the first call of the day, which is also its `first_call_at`).
 * Takes no query text, arguments or results; it cannot store them.
 */
export async function recordToolCall(db: Pick<Database, "insert">, call: ToolCall): Promise<void> {
  const now = call.now ?? new Date();
  await db
    .insert(mcpToolDays)
    .values({
      organizationId: call.organizationId,
      day: now.toISOString().slice(0, 10),
      tool: call.tool,
      principalType: call.principalType,
      calls: 1,
      firstCallAt: now,
      lastCallAt: now,
    })
    .onConflictDoUpdate({
      target: [
        mcpToolDays.organizationId,
        mcpToolDays.day,
        mcpToolDays.tool,
        mcpToolDays.principalType,
      ],
      set: { calls: sql`${mcpToolDays.calls} + 1`, lastCallAt: now },
    });
}
