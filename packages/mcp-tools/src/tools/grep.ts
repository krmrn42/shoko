import { z } from "zod";
import {
  compileGrepPattern,
  GrepBusyError,
  grepLibraries,
  GrepQuotaError,
  PatternError,
} from "@shoko/search";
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

/**
 * Cap on the matching lines one grep prints, in UTF-8 bytes (security review N4): 500
 * matches with 10 lines of context each could otherwise come to megabytes.
 */
export const MAX_OUTPUT_BYTES = 256 * 1024;

/** Every library that could have matched waited too long for a matching worker (F3). */
const BUSY_BEFORE_ANY_MATCH =
  "The server is busy with other grep calls: matching stopped before any line matched. Retry in a few seconds.";

export const grep = defineTool({
  name: "grep",
  title: "Search text with a regex",
  description: [
    "Find lines matching a regular expression, like grep -n.",
    "Syntax: Rust regex, as in ripgrep; lines are matched with RE2.",
    "^ and $ match at line starts and ends. Matches never span lines.",
    "Not supported: look-around, backreferences, atomic groups (?>...), comments (?#...).",
    "Inline flags i, m, s: a bare (?i) only at the start of the pattern, a scoped (?i:...) anywhere.",
    "An unsupported pattern returns an error that says what to change.",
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

    // One time budget for the whole call, across every library (security review N4). The
    // matching pool shares its workers fairly between organizations and limits each one's
    // matching time (F3), so the organization comes from the principal, never from args.
    const settled = await grepLibraries(search, libraries, args.pattern, {
      limit,
      context,
      ignoreCase: args.ignore_case,
      organization: ctx.principal.organizationId,
      ...(args.glob ? { glob: args.glob } : {}),
    });

    const lines: string[] = [];
    const notes: string[] = [];
    const docs = new Set<string>();
    let shown = 0;
    let bytes = 0;
    let truncated = false;
    let tooBig = false;
    let stopped = false;
    let busy = false;
    let clippedLines = 0;
    for (const s of settled) {
      if ("error" in s) {
        if (
          s.error instanceof PatternError ||
          s.error instanceof GrepBusyError ||
          s.error instanceof GrepQuotaError
        )
          return toolError(s.error.message);
        notes.push(safeFailure(ctx, s.library, s.error, "grep"));
        continue;
      }
      truncated ||= s.value.truncated;
      // stopped: the call's matching time ran out; busy: a library waited too long for a
      // matching worker (the server was busy with other grep calls).
      if (s.value.stopped && s.value.busy) busy = true;
      else stopped ||= s.value.stopped;
      clippedLines += s.value.clippedLines;
      for (const m of s.value.matches) {
        if (shown === limit || tooBig) {
          truncated = true;
          break;
        }
        const block: string[] = [];
        if (context > 0 && shown > 0) block.push("--");
        for (const b of m.before) block.push(grepLine(s.library, m.path, b, false));
        block.push(grepLine(s.library, m.path, { line: m.line, text: m.text }, true));
        for (const a of m.after) block.push(grepLine(s.library, m.path, a, false));
        const size = block.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0);
        if (shown > 0 && bytes + size > MAX_OUTPUT_BYTES) {
          tooBig = true;
          truncated = true;
          break;
        }
        bytes += size;
        lines.push(...block);
        docs.add(`${s.library.id}\u0000${m.path}`);
        shown++;
      }
    }

    if (shown === 0 && busy) return toolError(BUSY_BEFORE_ANY_MATCH);
    if (shown === 0 && stopped) {
      return toolError(
        `The pattern took too long to evaluate: matching stopped at the ${search.limits.regexTimeoutMs / 1000} s matching time limit before any line matched. Narrow it with glob or library, or use a more specific pattern.`,
      );
    }
    const out =
      shown === 0
        ? [`No lines match ${JSON.stringify(args.pattern)}.`]
        : [
            `${plural(shown, "matching line")} in ${plural(docs.size, "document")}${truncated ? " (more exist)" : stopped || busy ? " (more may exist)" : ""}:`,
            ...documentBlock(lines),
          ];
    if (tooBig) {
      out.push(
        `Output truncated at ${MAX_OUTPUT_BYTES / 1024} KB after ${plural(shown, "matching line")}. Lower context or limit, narrow with glob or library, or make the pattern more specific.`,
      );
    } else if (truncated) {
      out.push(
        shown >= limit
          ? `Results truncated at ${limit}. Narrow with glob or library, make the pattern more specific, or raise limit (max 500).`
          : "Too many candidate passages to scan them all; some matches may be missing. Narrow with glob or library, or make the pattern more specific.",
      );
    }
    if (stopped) {
      out.push(
        `Matching stopped at the ${search.limits.regexTimeoutMs / 1000} s matching time limit before every candidate passage was checked; some matches may be missing. Narrow with glob or library, or make the pattern more specific.`,
      );
    }
    if (busy) {
      out.push(
        "The server was busy with other grep calls, so not every candidate passage was checked; some matches may be missing. Retry in a few seconds for complete results.",
      );
    }
    if (clippedLines > 0) {
      out.push(
        `${plural(clippedLines, "line")} longer than ${search.limits.grepLineChars.toLocaleString("en-US")} characters ${clippedLines === 1 ? "was" : "were"} matched only in ${clippedLines === 1 ? "its" : "their"} first ${search.limits.grepLineChars.toLocaleString("en-US")} characters.`,
      );
    }
    out.push(...syncNotes(libraries), ...notes);
    return textResult(out.join("\n"));
  },
});
