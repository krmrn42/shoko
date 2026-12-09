import { z } from "zod";
import { EmbeddingError, SearchError } from "@shoko/search";
import type { LibraryTarget } from "../libraries";
import type { ToolContext } from "../types";

/**
 * What `library` takes (issue #490). A reference prints the library's name (`format.ts`,
 * `ref`), and a name may hold ':' and spaces (`validateLibraryName`), so the text never tells
 * an agent to cut a reference at its first ':'.
 */
export const LIBRARY_DESCRIPTION =
  "Library id or name, exactly as list_libraries prints it. Result references (library:path:line) begin with that name. A name may contain ':' or spaces: pass the whole name, not the text before the first ':' (list_libraries shows the names).";

export const libraryArg = z
  .string()
  .min(1)
  .max(200)
  .optional()
  .describe(`${LIBRARY_DESCRIPTION} Omit to use every library you can read.`);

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
