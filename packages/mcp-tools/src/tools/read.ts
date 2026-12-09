import { z } from "zod";
import { SearchError } from "@shoko/search";
import { documentBlock, numbered, ref } from "../format";
import { isToolResult, requireSearch, resolveLibraries, syncNotes } from "../libraries";
import { defineTool, textResult, toolError } from "../types";
import { LIBRARY_DESCRIPTION } from "./shared";

export const read = defineTool({
  name: "read",
  title: "Read a document",
  description: [
    "Return a document's text with line numbers, optionally only start_line..end_line.",
    "Long documents come back in pages of up to 2000 lines (less for very long lines); the last line says where to continue.",
    "Use the library and path from glob, grep or search.",
  ].join(" "),
  inputSchema: z.strictObject({
    library: z.string().min(1).max(200).describe(LIBRARY_DESCRIPTION),
    path: z
      .string()
      .min(1)
      .max(4000)
      .describe("Document path exactly as glob, grep or search printed it."),
    start_line: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("First line to return (1-based). Default 1."),
    end_line: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("Last line to return. Default: as much as fits."),
  }),
  handler: async (args, ctx) => {
    const search = requireSearch(ctx);
    if (isToolResult(search)) return search;
    const [library] = await resolveLibraries(ctx, args.library);
    if (!library) return toolError("Library not found or not accessible");

    let doc;
    try {
      doc = await search.read(library.id, args.path, {
        ...(args.start_line !== undefined ? { startLine: args.start_line } : {}),
        ...(args.end_line !== undefined ? { endLine: args.end_line } : {}),
      });
    } catch (error) {
      if (error instanceof SearchError) return toolError(error.message);
      throw error;
    }
    if (!doc) {
      return toolError(
        `No document at ${ref(library, args.path)}. Paths are case-sensitive; use glob to find the exact path.`,
      );
    }

    const title = doc.title && doc.title !== doc.path.split("/").pop() ? `  ${doc.title}` : "";
    const head =
      doc.lines.length > 0
        ? `${ref(library, doc.path)}${title} (lines ${doc.startLine}-${doc.endLine} of ${doc.lineCount})`
        : doc.lineCount === 0
          ? `${ref(library, doc.path)}${title} (empty document)`
          : `${ref(library, doc.path)}${title}: start_line ${doc.startLine} is past the end (${doc.lineCount} lines).`;
    const text = [head];
    if (doc.url) text.push(doc.url);
    if (doc.lines.length > 0) text.push("", ...numbered(doc.lines, doc.startLine));
    const out = documentBlock(text);
    if (doc.nextLine !== null) {
      out.push(
        "",
        `[Truncated at line ${doc.endLine} of ${doc.lineCount}. Continue with read start_line=${doc.nextLine}.]`,
      );
    }
    out.push(...syncNotes([library]));
    return textResult(out.join("\n"));
  },
});
