import { createHash } from "node:crypto";
import { EMBEDDING_DIMENSIONS } from "@shoko/config";

export type EmbedKind = "document" | "query";

/**
 * Called after each provider request that was answered, with the indices (into the `texts`
 * of the call) it embedded. Those are embedded and paid for whatever fails after, so a
 * caller that counts embedding knows what a call that fails part way spent. Every call
 * happens before `embed()` settles, never after.
 */
export type OnEmbedded = (indices: number[]) => void;

/** D13: one interface, 512 dimensions, provider recorded per library. */
export interface Embedder {
  readonly provider: "voyage" | "vertex" | "fake";
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[], kind: EmbedKind, onEmbedded?: OnEmbedded): Promise<number[][]>;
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
    async embed(texts, _kind, onEmbedded) {
      const vectors = texts.map((text) => {
        const out = new Array<number>(dimensions);
        let block = Buffer.alloc(0);
        for (let i = 0; i < dimensions; i++) {
          if (i % 8 === 0) block = createHash("sha256").update(`${i}:${text}`).digest();
          out[i] = block.readInt32BE((i % 8) * 4) / 2 ** 31;
        }
        const norm = Math.hypot(...out) || 1;
        return out.map((v) => v / norm);
      });
      onEmbedded?.(texts.map((_, i) => i));
      return vectors;
    },
  };
}
