import { z } from "zod";
import { readableLibraries } from "@shoko/access";
import { defineTool, jsonResult } from "../types";

const library = z.object({
  id: z.string(),
  name: z.string(),
  source: z.string(),
  status: z.string(),
  sync_frequency: z.string(),
  documents: z.number(),
  stored_bytes: z.number(),
  last_synced_at: z.string().nullable(),
});

export const listLibraries = defineTool({
  name: "list_libraries",
  title: "List libraries",
  description:
    "List the libraries (connected data sources) you can read. Pass a returned id or name as library to the other tools. An empty list means no one has granted you a library yet.",
  inputSchema: z.object({}),
  outputSchema: z.object({ libraries: z.array(library) }),
  handler: async (_args, ctx) => {
    const rows = await readableLibraries(ctx.db, ctx.principal);
    return jsonResult({
      libraries: rows.map((l) => ({
        id: l.id,
        name: l.name,
        source: l.sourceType,
        status: l.status,
        sync_frequency: l.syncFrequency,
        documents: l.documentCount,
        stored_bytes: l.storedBytes,
        last_synced_at: l.lastSyncedAt?.toISOString() ?? null,
      })),
    });
  },
});
