/**
 * `LibraryIndex` on turbopuffer (D12). See library-index.ts for the contract.
 *
 * Replacing a document, and why it is safe in any failure order:
 *
 * - Chunk row ids are deterministic: `<sha256(sourceId)[0:32]>:<chunk index>`. Writing
 *   the new version overwrites chunk 0..n-1 of the old one in place.
 * - The same request carries `delete_by_filter: doc_id = X AND chunk >= n`, which removes
 *   only the old version's surplus chunks. turbopuffer applies `delete_by_filter` before
 *   upserts and commits the request as one write (verified by the live suite), and because
 *   the filter cannot match any new row, the result is also correct if it ran afterwards.
 * - A reader therefore never sees the document missing. At worst (if a request were split)
 *   it would briefly see new chunks plus not-yet-deleted old tail chunks.
 * - A document's rows always travel in one request; requests are cut between documents.
 */
import type { Logger } from "@shoko/config/logger";
import { chunkText, embeddingText, type ChunkOptions } from "./chunking";
import type { Embedder } from "./embedder";
import { namespaceForLibrary, PRODUCTION_NAMESPACE_PREFIX } from "./namespace";
import type {
  IndexableDocument,
  IndexedDocumentResult,
  LibraryIndex,
  UpsertOptions,
} from "./library-index";
import { contentBytes, contentHash } from "./text";
import {
  CHUNK_SCHEMA,
  DISTANCE_METRIC,
  isNotFound,
  type ChunkRow,
  type Filter,
  type TpufClient,
} from "./turbopuffer";
import { createHash } from "node:crypto";

export interface WriteReport {
  libraryId: string;
  documents: number;
  rows: number;
  /** UTF-8 bytes of the stored chunk text in this request. */
  contentBytes: number;
  /** turbopuffer's `billing.billable_logical_bytes_written`. */
  billableBytes: number | null;
  ms: number;
}

export interface LibraryIndexOptions {
  client: TpufClient;
  /** Namespace prefix of this environment (I5). Default: production's `lib_`. */
  namespacePrefix?: string;
  /** One embedder for every library, or one per library (D13: recorded per library). */
  embedder: Embedder | ((libraryId: string) => Embedder | Promise<Embedder>);
  chunking?: Partial<ChunkOptions>;
  /** Target JSON size of one write request. Large documents go alone in a bigger request. */
  maxRequestBytes?: number;
  logger?: Logger;
  onWrite?: (report: WriteReport) => void;
}

/** Filterable string attributes are capped at 4 KiB by turbopuffer. */
const MAX_KEY_BYTES = 4000;
const DELETE_IDS_PER_REQUEST = 1000;

/**
 * The vector of a chunk that sends no text (an empty document): every row needs one, and
 * the path must stay listable for glob and read. A fixed unit vector, so it ranks by one
 * coordinate of the query in semantic search, where an empty chunk has nothing to match.
 */
function textlessVector(dimensions: number): number[] {
  const v = new Array<number>(dimensions).fill(0);
  v[0] = 1;
  return v;
}

export function rowId(sourceId: string, chunk: number): string {
  return `${createHash("sha256").update(sourceId).digest("hex").slice(0, 32)}:${chunk}`;
}

interface Prepared {
  doc: IndexableDocument;
  result: IndexedDocumentResult;
  rows: Omit<ChunkRow, "vector">[];
  texts: string[];
  estimatedBytes: number;
}

function prepare(doc: IndexableDocument, chunking?: Partial<ChunkOptions>): Prepared {
  if (!doc.sourceId) throw new Error("IndexableDocument.sourceId is empty");
  if (!doc.path) throw new Error(`IndexableDocument.path is empty (sourceId ${doc.sourceId})`);
  if (Buffer.byteLength(doc.sourceId) > MAX_KEY_BYTES)
    throw new Error("IndexableDocument.sourceId is longer than 4000 bytes");
  if (Buffer.byteLength(doc.path) > MAX_KEY_BYTES)
    throw new Error(`IndexableDocument.path is longer than 4000 bytes (sourceId ${doc.sourceId})`);
  const hash = contentHash(doc.content);
  const chunked = chunkText(doc.content, chunking);
  const title = doc.title?.toWellFormed();
  const path = doc.path.toWellFormed();
  const rows = chunked.chunks.map((c) => ({
    id: rowId(doc.sourceId, c.index),
    doc_id: doc.sourceId,
    path,
    ...(title ? { title } : {}),
    ...(doc.url ? { url: doc.url } : {}),
    chunk: c.index,
    start_line: c.startLine,
    end_line: c.endLine,
    line_count: chunked.lineCount,
    content: c.content,
    content_hash: hash,
    ...(doc.updatedAt ? { updated_at: doc.updatedAt.toISOString() } : {}),
  }));
  const texts = chunked.chunks.map((_, i) =>
    embeddingText({ path, title }, chunked.chunks, i, chunking?.overlapChars),
  );
  const estimatedBytes = rows.reduce(
    (n, r) => n + Buffer.byteLength(r.content) * 1.2 + 512 * 22 + 400 + path.length,
    0,
  );
  return {
    doc,
    result: {
      sourceId: doc.sourceId,
      contentHash: hash,
      bytes: contentBytes(doc.content),
      chunkCount: rows.length,
    },
    rows,
    texts,
    estimatedBytes,
  };
}

export function createLibraryIndex(options: LibraryIndexOptions): LibraryIndex {
  const { client, logger } = options;
  const prefix = options.namespacePrefix ?? PRODUCTION_NAMESPACE_PREFIX;
  const maxRequestBytes = options.maxRequestBytes ?? 8 * 1024 * 1024;
  const embedderFor = async (libraryId: string) =>
    typeof options.embedder === "function" ? options.embedder(libraryId) : options.embedder;

  async function writeBatch(
    libraryId: string,
    ns: string,
    batch: Prepared[],
    embedder: Embedder,
    onEmbedded: UpsertOptions["onEmbedded"],
  ) {
    const started = performance.now();
    // An empty text (an empty document's one chunk) is not sent: it would cost a request
    // for no meaning, and a document's texts must stay within 2 x its counted bytes (#398).
    const sent = batch.flatMap((p) =>
      p.texts.flatMap((text) => (text ? [{ text, owner: p.doc.sourceId }] : [])),
    );
    const vectors = sent.length
      ? await embedder.embed(
          sent.map((s) => s.text),
          "document",
          onEmbedded && ((indices) => onEmbedded([...new Set(indices.map((i) => sent[i]!.owner))])),
        )
      : [];
    if (vectors.length !== sent.length) throw new Error("embedder returned too few vectors");
    let v = 0;
    const upsertRows = batch.flatMap((p) =>
      p.rows.map((r, i) => ({
        ...r,
        vector: p.texts[i] ? vectors[v++]! : textlessVector(embedder.dimensions),
      })),
    );
    const stale: Filter[] = batch.map((p) => [
      "And",
      [
        ["doc_id", "Eq", p.doc.sourceId],
        ["chunk", "Gte", p.rows.length],
      ],
    ]);
    const res = await client.namespace(ns).write(
      {
        upsert_rows: upsertRows,
        delete_by_filter: stale.length === 1 ? stale[0]! : ["Or", stale],
        distance_metric: DISTANCE_METRIC,
        schema: CHUNK_SCHEMA,
      },
      { timeout: 120_000 },
    );
    const report: WriteReport = {
      libraryId,
      documents: batch.length,
      rows: upsertRows.length,
      contentBytes: batch.reduce((n, p) => n + p.result.bytes, 0),
      billableBytes: res.billing?.billable_logical_bytes_written ?? null,
      ms: Math.round(performance.now() - started),
    };
    logger?.debug("index write", { ...report });
    options.onWrite?.(report);
  }

  return {
    async upsertDocuments(libraryId, documents, upsert?: UpsertOptions) {
      const ns = namespaceForLibrary(libraryId, prefix);
      // Last version of a sourceId wins; one id twice in one write is a 400.
      const unique = new Map<string, IndexableDocument>();
      for (const d of documents) {
        unique.delete(d.sourceId);
        unique.set(d.sourceId, d);
      }
      if (unique.size === 0) return [];
      const prepared = [...unique.values()].map((d) => prepare(d, options.chunking));
      const embedder = await embedderFor(libraryId);

      let batch: Prepared[] = [];
      let size = 0;
      for (const p of prepared) {
        if (batch.length > 0 && size + p.estimatedBytes > maxRequestBytes) {
          await writeBatch(libraryId, ns, batch, embedder, upsert?.onEmbedded);
          batch = [];
          size = 0;
        }
        batch.push(p);
        size += p.estimatedBytes;
      }
      if (batch.length > 0) await writeBatch(libraryId, ns, batch, embedder, upsert?.onEmbedded);
      return prepared.map((p) => p.result);
    },

    async deleteDocuments(libraryId, sourceIds) {
      const ns = client.namespace(namespaceForLibrary(libraryId, prefix));
      const ids = [...new Set(sourceIds)];
      for (let i = 0; i < ids.length; i += DELETE_IDS_PER_REQUEST) {
        try {
          await ns.write({
            delete_by_filter: ["doc_id", "In", ids.slice(i, i + DELETE_IDS_PER_REQUEST)],
          });
        } catch (error) {
          if (isNotFound(error)) return;
          throw error;
        }
      }
    },

    async deleteLibrary(libraryId) {
      try {
        await client.namespace(namespaceForLibrary(libraryId, prefix)).deleteAll();
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
    },

    async libraryExists(libraryId) {
      try {
        await client.namespace(namespaceForLibrary(libraryId, prefix)).metadata();
        return true;
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },
  };
}
