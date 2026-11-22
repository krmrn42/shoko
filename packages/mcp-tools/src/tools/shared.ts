import { z } from "zod";
import { EmbeddingError, SearchError } from "@shoko/search";
import type { LibraryTarget } from "../libraries";
import type { ToolContext } from "../types";

export const libraryArg = z
  .string()
  .min(1)
  .max(200)
  .optional()
  .describe("Library id or name from list_libraries. Omit to use every library you can read.");

/** A per-library failure as one line, without leaking internals. */
export function safeFailure(
  ctx: ToolContext,
  library: LibraryTarget,
  error: unknown,
  tool: string,
): string {
  if (error instanceof SearchError) return `Could not search ${library.name}: ${error.message}`;
  ctx.onError?.(error, { tool, libraryId: library.id });
  if (error instanceof EmbeddingError) {
    return `Could not search ${library.name}: semantic ranking is temporarily unavailable; try mode keyword.`;
  }
  return `Could not search ${library.name}: internal error, try again later.`;
}
