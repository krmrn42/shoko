/**
 * @shoko/search: turbopuffer access, chunking, embeddings, and the glob/grep/search/read
 * operations behind the MCP tools (D12, D13). Owned by the search + ingestion agent
 * (phase 3a). Phase 1 fixes the namespace rule and the embedder interface.
 */
import { createHash } from "node:crypto";
import { EMBEDDING_DIMENSIONS } from "@shoko/config";

/**
 * D12/D16: the turbopuffer namespace for a library. Only call this with a library id that
 * came back from @shoko/access (readableLibraryIds / assertCanRead), never with input
 * from a tool call.
 */
export function namespaceForLibrary(libraryId: string): string {
  if (!/^[A-Za-z0-9-]{1,100}$/.test(libraryId)) throw new Error("invalid library id");
  return `lib_${libraryId}`;
}

export type EmbedKind = "document" | "query";

/** D13: one interface, 512 dimensions, provider recorded per library. */
export interface Embedder {
  readonly provider: "voyage" | "vertex" | "fake";
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[], kind: EmbedKind): Promise<number[][]>;
}

/**
 * Deterministic, offline embedder for tests and local development. Same text, same
 * vector; vectors are unit length. Not semantically meaningful.
 */
export function createFakeEmbedder(dimensions = EMBEDDING_DIMENSIONS): Embedder {
  return {
    provider: "fake",
    model: "fake",
    dimensions,
    async embed(texts) {
      return texts.map((text) => {
        const out = new Array<number>(dimensions);
        let block = Buffer.alloc(0);
        for (let i = 0; i < dimensions; i++) {
          if (i % 8 === 0) block = createHash("sha256").update(`${i}:${text}`).digest();
          out[i] = block.readInt32BE((i % 8) * 4) / 2 ** 31;
        }
        const norm = Math.hypot(...out) || 1;
        return out.map((v) => v / norm);
      });
    },
  };
}

export * from "./library-index";
