import { z } from "zod";
import { fanOut } from "@shoko/search";
import { decodeCursor, documentBlock, encodeCursor, plural, ref } from "../format";
import {
  isToolResult,
  NO_LIBRARIES,
  requireSearch,
  resolveLibraries,
  syncNotes,
} from "../libraries";
import { defineTool, textResult, toolError } from "../types";
import { libraryArg, safeFailure } from "./shared";

export const glob = defineTool({
  name: "glob",
  title: "Find documents by path",
  description: [
    "List document paths that match a glob, sorted by path.",
    "Syntax: ** any depth, * any characters including /, ? one character, {a,b} either, [abc] one of.",
    "Examples: docs/**/*.md, **/*.{ts,tsx}, **/README*.",
    "Each line is library:path (N lines); pass the library and path to read.",
  ].join(" "),
  inputSchema: z.strictObject({
    pattern: z
      .string()
      .min(1)
      .max(500)
      .describe("Glob matched against the whole path, e.g. docs/**/*.md"),
    library: libraryArg,
    ignore_case: z.boolean().optional().describe("Match case-insensitively. Default false."),
    limit: z.number().int().min(1).max(1000).optional().describe("Max paths. Default 200."),
    cursor: z
      .string()
      .max(2000)
      .optional()
      .describe("Cursor from a previous glob call, for the next page."),
  }),
  handler: async (args, ctx) => {
    const search = requireSearch(ctx);
    if (isToolResult(search)) return search;
    const libraries = await resolveLibraries(ctx, args.library);
    if (libraries.length === 0) return textResult(NO_LIBRARIES);
    const limit = args.limit ?? 200;

    let start = 0;
    let after = "";
    if (args.cursor) {
      const c = decodeCursor(args.cursor);
      const at = c ? libraries.findIndex((l) => l.id === c.libraryId) : -1;
      if (!c || at === -1)
        return toolError("Invalid cursor. Repeat the glob call without a cursor.");
      start = at;
      after = c.path;
    }
    const targets = libraries.slice(start);
    const settled = await fanOut(targets, (lib) =>
      search.glob(lib.id, args.pattern, {
        limit,
        cursor: lib.id === targets[0]!.id && after ? after : null,
        ignoreCase: args.ignore_case,
      }),
    );

    const lines: string[] = [];
    const notes: string[] = [];
    let next: string | null = null;
    for (let i = 0; i < settled.length && next === null; i++) {
      const s = settled[i]!;
      if ("error" in s) {
        notes.push(safeFailure(ctx, s.library, s.error, "glob"));
        continue;
      }
      const { entries, nextCursor } = s.value;
      for (let j = 0; j < entries.length; j++) {
        const e = entries[j]!;
        const name = e.path.split("/").pop();
        const title = e.title && e.title !== name ? `  ${e.title}` : "";
        lines.push(`${ref(s.library, e.path)} (${plural(e.lineCount, "line")})${title}`);
        if (lines.length === limit) {
          const moreHere = j < entries.length - 1 || nextCursor !== null;
          if (moreHere) next = encodeCursor(s.library.id, e.path);
          else if (settled.slice(i + 1).some((x) => "value" in x && x.value.entries.length > 0)) {
            const following = settled
              .slice(i + 1)
              .find((x) => "value" in x && x.value.entries.length > 0)!;
            next = encodeCursor(following.library.id, "");
          }
          break;
        }
      }
      if (lines.length === limit) break;
    }

    const scope = args.library
      ? libraries[0]!.name
      : plural(libraries.length, "library", "libraries");
    const out = [
      lines.length === 0
        ? `No paths in ${scope} match ${JSON.stringify(args.pattern)}.`
        : `${plural(lines.length, "path")} in ${scope} matching ${JSON.stringify(args.pattern)}:`,
      ...documentBlock(lines),
    ];
    if (next) out.push(`More paths exist. Call glob again with cursor "${next}".`);
    out.push(...syncNotes(libraries), ...notes);
    return textResult(out.join("\n"));
  },
});
