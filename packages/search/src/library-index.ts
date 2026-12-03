/**
 * Contract between ingestion (apps/worker) and search (this package). Phase 3: the search
 * agent implements `LibraryIndex`; the ingestion agent calls it. Change it only by
 * agreement of both sides.
 */
export interface IndexableDocument {
  /** Stable id in the source; the turbopuffer `doc_id`. */
  sourceId: string;
  /** Glob-able path, unique within a library. */
  path: string;
  title?: string;
  url?: string;
  /** Extracted plain text or markdown. */
  content: string;
  updatedAt?: Date;
}

export interface IndexedDocumentResult {
  sourceId: string;
  /** sha256 of the content, hex. Stored in `documents.content_hash`. */
  contentHash: string;
  /** UTF-8 bytes of the content. This is the billed "GB" (D5). */
  bytes: number;
  chunkCount: number;
}

export interface LibraryIndex {
  /**
   * Replace every chunk of each document (old chunks of the same `sourceId` are removed,
   * new ones written and embedded). Safe to retry.
   */
  upsertDocuments(
    libraryId: string,
    documents: IndexableDocument[],
  ): Promise<IndexedDocumentResult[]>;
  /**
   * The UTF-8 bytes `upsertDocuments` would send the embedding model for this document:
   * every chunk with its title, path and overlap (`embeddingInputs`). What an embedding
   * budget is charged with (N7, review of #345).
   */
  embeddingBytes(document: IndexableDocument): number;
  /** Remove every chunk of the given documents. Unknown ids are ignored. */
  deleteDocuments(libraryId: string, sourceIds: string[]): Promise<void>;
  /** Delete the whole namespace. Safe when it does not exist. */
  deleteLibrary(libraryId: string): Promise<void>;
  /**
   * Whether the library's namespace exists (second security review I-5: the worker checks
   * a deleted namespace stayed deleted before it removes the library row).
   */
  libraryExists(libraryId: string): Promise<boolean>;
}
