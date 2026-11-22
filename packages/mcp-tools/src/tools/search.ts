import { z } from "zod";
import { searchLibraries } from "@shoko/search";
import { documentBlock, ref } from "../format";
import {
  isToolResult,
  NO_LIBRARIES,
  requireSearch,
  resolveLibraries,
  syncNotes,
} from "../libraries";
import { defineTool, textResult } from "../types";
import { libraryArg, safeFailure } from "./shared";

export const search = defineTool({
  name: "search",
  title: "Search documents",
  description: [
    "Rank document passages by relevance to a query.",
    "mode: hybrid (default, best for most questions), keyword (BM25 on exact words), semantic (meaning; finds paraphrases).",
    "Each hit is library:path:start-end with a short excerpt; read that range for the full text.",
  ].join(" "),
  inputSchema: z.strictObject({
    query: z
      .string()
      .min(1)
      .max(1000)
      .describe("What you are looking for, in words or as a question."),
    library: libraryArg,
    mode: z
      .enum(["hybrid", "keyword", "semantic"])
      .optional()
      .describe("hybrid (default), keyword or semantic."),
    glob: z
      .string()
      .min(1)
      .max(500)
      .optional()
      .describe("Only search paths matching this glob, e.g. docs/**"),
    limit: z.number().int().min(1).max(50).optional().describe("Max hits. Default 10."),
  }),
  handler: async (args, ctx) => {
    const service = requireSearch(ctx);
    if (isToolResult(service)) return service;
    const libraries = await resolveLibraries(ctx, args.library);
    if (libraries.length === 0) return textResult(NO_LIBRARIES);
    const mode = args.mode ?? "hybrid";

    const res = await searchLibraries(service, libraries, args.query, {
      mode,
      limit: args.limit ?? 10,
      ...(args.glob ? { glob: args.glob } : {}),
    });

    const out: string[] = [];
    if (res.hits.length === 0) out.push(`No results for ${JSON.stringify(args.query)}.`);
    const hits: string[] = [];
    res.hits.forEach((h, i) => {
      const title = h.title && h.title !== h.path.split("/").pop() ? `  ${h.title}` : "";
      hits.push(`${i + 1}. ${ref(h.library, h.path, h.startLine, h.endLine)}${title}`);
      if (h.url) hits.push(`   ${h.url}`);
      for (const l of h.snippet) hits.push(`   ${l.line}: ${l.text}`);
    });
    out.push(...documentBlock(hits));
    if (res.keywordOnly.length > 0) {
      out.push(
        `Note: semantic ranking was unavailable for ${res.keywordOnly.map((l) => l.name).join(", ")}; keyword results shown.`,
      );
    }
    out.push(
      ...syncNotes(libraries),
      ...res.failures.map((f) => safeFailure(ctx, f.library, f.error, "search")),
    );
    return textResult(out.join("\n"));
  },
});
