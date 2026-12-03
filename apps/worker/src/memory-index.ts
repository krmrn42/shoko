import { createHash } from "node:crypto";
import {
  embeddingInputBytes,
  type IndexableDocument,
  type IndexedDocumentResult,
  type LibraryIndex,
} from "@shoko/search";

/**
 * An in-memory `LibraryIndex` for tests and for local development without turbopuffer.
 * Same contract as the real one: content hash is sha256 hex, bytes are UTF-8 bytes.
 */
export class MemoryLibraryIndex implements LibraryIndex {
  readonly libraries = new Map<string, Map<string, IndexableDocument>>();
  /** Every call, for assertions. */
  readonly calls: Array<{
    op: "upsert" | "delete" | "deleteLibrary";
    libraryId: string;
    ids: string[];
  }> = [];
  /** Throw on the next N upserts (tests of retry behaviour). */
  failUpserts = 0;

  /** What the real index would send the embedding model (default chunking). */
  embeddingBytes(document: IndexableDocument): number {
    return embeddingInputBytes({
      path: document.path.toWellFormed(),
      title: document.title?.toWellFormed(),
      content: document.content,
    });
  }

  async upsertDocuments(
    libraryId: string,
    documents: IndexableDocument[],
  ): Promise<IndexedDocumentResult[]> {
    this.calls.push({ op: "upsert", libraryId, ids: documents.map((d) => d.sourceId) });
    if (this.failUpserts > 0) {
      this.failUpserts--;
      throw new Error("index unavailable (injected)");
    }
    const lib = this.libraries.get(libraryId) ?? new Map();
    this.libraries.set(libraryId, lib);
    return documents.map((d) => {
      lib.set(d.sourceId, d);
      return {
        sourceId: d.sourceId,
        contentHash: createHash("sha256").update(d.content).digest("hex"),
        bytes: Buffer.byteLength(d.content, "utf8"),
        chunkCount: Math.max(1, Math.ceil(d.content.length / 2000)),
      };
    });
  }

  async deleteDocuments(libraryId: string, sourceIds: string[]): Promise<void> {
    this.calls.push({ op: "delete", libraryId, ids: sourceIds });
    const lib = this.libraries.get(libraryId);
    for (const id of sourceIds) lib?.delete(id);
  }

  async deleteLibrary(libraryId: string): Promise<void> {
    this.calls.push({ op: "deleteLibrary", libraryId, ids: [] });
    this.libraries.delete(libraryId);
  }

  async libraryExists(libraryId: string): Promise<boolean> {
    return this.libraries.has(libraryId);
  }

  documents(libraryId: string): IndexableDocument[] {
    return [...(this.libraries.get(libraryId)?.values() ?? [])].sort((a, b) =>
      a.path.localeCompare(b.path),
    );
  }
}
