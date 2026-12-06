import { nameKey } from "@shoko/config/names";
import { and, eq, inArray } from "drizzle-orm";
import { LibraryNotAccessibleError, readableLibraries } from "@shoko/access";
import { schema } from "@shoko/db";
import type { EmbeddingSpec, SearchService } from "@shoko/search";
import { toolError, type ToolContext, type ToolResult } from "./types";

/** A library the caller may read (D16: it came from @shoko/access). */
export interface LibraryTarget {
  id: string;
  name: string;
  status: string;
  /** Null until the first sync finished. */
  lastSyncedAt: Date | null;
  embedding: EmbeddingSpec;
}

/**
 * Resolve the `library` argument (an id or a name as list_libraries prints them) against
 * the libraries the caller may read. Omitted: every readable library. A library that
 * does not exist and one the caller may not read both throw the same
 * `LibraryNotAccessibleError` (D11).
 */
export async function resolveLibraries(
  ctx: ToolContext,
  library: string | undefined,
): Promise<LibraryTarget[]> {
  const readable = await readableLibraries(ctx.db, ctx.principal);
  let chosen = readable;
  if (library !== undefined) {
    const wanted = library.trim();
    const byId = readable.filter((l) => l.id === wanted);
    const byName = readable.filter((l) => l.name === wanted);
    // The same comparison the dashboard refuses duplicate names by (D25): an agent that
    // writes a name in another case or width, or loses an emoji's joiner, means that one.
    const byFold = readable.filter((l) => nameKey(l.name) === nameKey(wanted));
    chosen = byId.length ? byId : byName.length ? byName : byFold.length === 1 ? byFold : [];
    if (chosen.length === 0) throw new LibraryNotAccessibleError();
  }
  if (chosen.length === 0) return [];
  const ids = chosen.map((l) => l.id);
  const rows = await ctx.db
    .select({
      id: schema.libraries.id,
      provider: schema.libraries.embeddingProvider,
      model: schema.libraries.embeddingModel,
      dimensions: schema.libraries.embeddingDimensions,
    })
    .from(schema.libraries)
    .where(
      and(
        eq(schema.libraries.organizationId, ctx.principal.organizationId),
        inArray(schema.libraries.id, ids),
      ),
    );
  const embedding = new Map(rows.map((r) => [r.id, r]));
  return chosen.flatMap((l) => {
    const e = embedding.get(l.id);
    if (!e) return [];
    return [
      {
        id: l.id,
        name: l.name,
        status: l.status,
        lastSyncedAt: l.lastSyncedAt,
        embedding: { provider: e.provider, model: e.model, dimensions: e.dimensions },
      },
    ];
  });
}

export const NO_LIBRARIES =
  "You cannot read any library yet. Ask an admin of your Shoko organization to grant you one.";

/** The search service, or a tool error when this deployment has no search backend. */
export function requireSearch(ctx: ToolContext): SearchService | ToolResult {
  return ctx.search ?? toolError("Search is not available on this server right now.");
}

export function isToolResult(v: unknown): v is ToolResult {
  return typeof v === "object" && v !== null && "content" in v;
}

/**
 * Notes for libraries whose index may be incomplete because their first sync has not
 * finished, or because a limit of the plan left documents out (`limit_reached`: the text it
 * stores, or on a paid plan the text it updates in a period, #350). Search still runs on
 * whatever is already indexed.
 */
export function syncNotes(libraries: LibraryTarget[]): string[] {
  return libraries.flatMap((l) => {
    if (l.status === "limit_reached") {
      return [
        `Note: ${l.name} reached a limit of its plan; some new or changed documents are not indexed.`,
      ];
    }
    if (l.lastSyncedAt === null && l.status !== "ready") {
      return [`Note: ${l.name} has not finished its first sync; results may be incomplete.`];
    }
    return [];
  });
}
