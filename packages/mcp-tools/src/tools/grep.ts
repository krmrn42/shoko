import { z } from "zod";
import { compileGrepPattern, fanOut, PatternError } from "@shoko/search";
import { documentBlock, grepLine, plural } from "../format";
import {
  isToolResult,
  NO_LIBRARIES,
  requireSearch,
  resolveLibraries,
  syncNotes,
} from "../libraries";
import { defineTool, textResult, toolError } from "../types";
import { libraryArg, safeFailure } from "./shared";

export const grep = defineTool({
  name: "grep",
  title: "Search text with a regex",
  description: [
    "Find lines matching a regular expression (ripgrep / Rust syntax), like grep -n.",
    "^ and $ match at line starts and ends. No look-around or backreferences. Matches never span lines.",
    "Output lines are library:path:line:text (context lines use - instead of :).",
    "Use for exact names, identifiers and error strings; use search for topics.",
  ].join(" "),
  inputSchema: z.strictObject({
    pattern: z.string().min(1).max(1000).describe("Regular expression, e.g. ^export function \\w+"),
    library: libraryArg,
    glob: z
      .string()
      .min(1)
      .max(500)
      .optional()
      .describe("Only search paths matching this glob, e.g. src/**/*.ts"),
    ignore_case: z.boolean().optional().describe("Case-insensitive match. Default false."),
    context: z
      .number()
      .int()
      .min(0)
      .max(10)
      .optional()
      .describe("Lines of context before and after each match. Default 0."),
    limit: z.number().int().min(1).max(500).optional().describe("Max matching lines. Default 50."),
  }),
  handler: async (args, ctx) => {
    const search = requireSearch(ctx);
    if (isToolResult(search)) return search;
    try {
      compileGrepPattern(args.pattern, { ignoreCase: args.ignore_case });
    } catch (error) {
      if (error instanceof PatternError) return toolError(error.message);
      throw error;
    }
    const libraries = await resolveLibraries(ctx, args.library);
    if (libraries.length === 0) return textResult(NO_LIBRARIES);
    const limit = args.limit ?? 50;
    const context = args.context ?? 0;

    const settled = await fanOut(libraries, (lib) =>
      search.grep(lib.id, args.pattern, {
        limit,
        context,
        ignoreCase: args.ignore_case,
        ...(args.glob ? { glob: args.glob } : {}),
      }),
    );

    const lines: string[] = [];
    const notes: string[] = [];
    const docs = new Set<string>();
    let shown = 0;
    let truncated = false;
    for (const s of settled) {
      if ("error" in s) {
        if (s.error instanceof PatternError) return toolError(s.error.message);
        notes.push(safeFailure(ctx, s.library, s.error, "grep"));
        continue;
      }
      truncated ||= s.value.truncated;
      for (const m of s.value.matches) {
        if (shown === limit) {
          truncated = true;
          break;
        }
        if (context > 0 && shown > 0) lines.push("--");
        for (const b of m.before) lines.push(grepLine(s.library, m.path, b, false));
        lines.push(grepLine(s.library, m.path, { line: m.line, text: m.text }, true));
        for (const a of m.after) lines.push(grepLine(s.library, m.path, a, false));
        docs.add(`${s.library.id}\u0000${m.path}`);
        shown++;
      }
    }

    const out =
      shown === 0
        ? [`No lines match ${JSON.stringify(args.pattern)}.`]
        : [
            `${plural(shown, "matching line")} in ${plural(docs.size, "document")}${truncated ? " (more exist)" : ""}:`,
            ...documentBlock(lines),
          ];
    if (truncated) {
      out.push(
        shown >= limit
          ? `Results truncated at ${limit}. Narrow with glob or library, make the pattern more specific, or raise limit (max 500).`
          : "Too many candidate passages to scan them all; some matches may be missing. Narrow with glob or library, or make the pattern more specific.",
      );
    }
    out.push(...syncNotes(libraries), ...notes);
    return textResult(out.join("\n"));
  },
});
