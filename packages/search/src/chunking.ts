/**
 * Line-aware chunking (D12).
 *
 * Chunks PARTITION the normalised document: every character is in exactly one chunk, in
 * order, so concatenating a document's chunks reproduces it exactly (read) and a regex
 * hit belongs to exactly one chunk (grep never reports a line twice).
 *
 * Chunks break between lines, preferring paragraph breaks and headings once a chunk has
 * reached `softChars`, and always before it would exceed `maxChars`. A single line longer
 * than `maxChars` is cut into pieces of `maxChars`; each piece is its own chunk and reports
 * that line as both its start and end line.
 *
 * Overlap: the stored content never overlaps. For semantic search quality the *embedded*
 * text of a chunk is prefixed with the document title and path and the tail of the
 * previous chunk (`overlapChars`), see `embeddingText`. That context is not stored, so it
 * cannot produce duplicate grep hits or break reassembly.
 */
import { countLines, normalizeText } from "./text";

export interface ChunkOptions {
  /** Hard cap on characters per chunk. */
  maxChars: number;
  /** Once a chunk is this long, break at the next paragraph break or heading. */
  softChars: number;
  /** Characters of the previous chunk prepended to the embedded text (not stored). */
  overlapChars: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = {
  maxChars: 2000,
  softChars: 1200,
  overlapChars: 200,
};

export interface Chunk {
  index: number;
  /** Exact slice of the normalised document. */
  content: string;
  /** 1-based line of the first character. */
  startLine: number;
  /** 1-based line of the last character (the line a trailing "\n" terminates). */
  endLine: number;
}

export interface ChunkedDocument {
  normalized: string;
  lineCount: number;
  chunks: Chunk[];
}

const HEADING = /^(#{1,6}\s|={3,}\s*$|-{3,}\s*$)/;

function isBreakBefore(line: string, previous: string | undefined): boolean {
  if (previous === undefined) return false;
  if (previous.trim() === "") return line.trim() !== "";
  return HEADING.test(line);
}

/** Cut `text` into pieces of at most `max` UTF-16 units without splitting a surrogate pair. */
function cutLong(text: string, max: number): string[] {
  const out: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + max, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
    out.push(text.slice(start, end));
    start = end;
  }
  return out;
}

export function chunkText(content: string, options: Partial<ChunkOptions> = {}): ChunkedDocument {
  const opts = { ...DEFAULT_CHUNK_OPTIONS, ...options };
  const normalized = normalizeText(content);
  const lineCount = countLines(normalized);
  const chunks: Chunk[] = [];
  if (normalized.length === 0) {
    // One empty chunk (no lines: end before start) so the path still exists for glob/read.
    chunks.push({ index: 0, content: "", startLine: 1, endLine: 0 });
    return { normalized, lineCount, chunks };
  }

  // Lines WITH their terminating "\n" (the last one may lack it).
  const lines = normalized.match(/[^\n]*\n|[^\n]+$/g) ?? [];

  let current: string[] = [];
  let currentLen = 0;
  let currentStart = 1;
  let lineNo = 0;

  const flush = () => {
    if (current.length === 0) return;
    chunks.push({
      index: chunks.length,
      content: current.join(""),
      startLine: currentStart,
      endLine: currentStart + current.length - 1,
    });
    current = [];
    currentLen = 0;
  };

  let previous: string | undefined;
  for (const line of lines) {
    lineNo++;
    if (line.length > opts.maxChars) {
      flush();
      for (const piece of cutLong(line, opts.maxChars)) {
        chunks.push({ index: chunks.length, content: piece, startLine: lineNo, endLine: lineNo });
      }
      previous = line;
      continue;
    }
    if (
      current.length > 0 &&
      (currentLen + line.length > opts.maxChars ||
        (currentLen >= opts.softChars && isBreakBefore(line, previous)))
    ) {
      flush();
    }
    if (current.length === 0) currentStart = lineNo;
    current.push(line);
    currentLen += line.length;
    previous = line;
  }
  flush();
  return { normalized, lineCount, chunks };
}

/**
 * The text sent to the embedding model for one chunk: title and path for context, then
 * the tail of the previous chunk (cut at a line start when possible), then the chunk.
 */
export function embeddingText(
  doc: { path: string; title?: string | undefined },
  chunks: Chunk[],
  index: number,
  overlapChars = DEFAULT_CHUNK_OPTIONS.overlapChars,
): string {
  const header = doc.title && doc.title !== doc.path ? `${doc.title}\n${doc.path}` : doc.path;
  const chunk = chunks[index]!;
  let overlap = "";
  if (index > 0 && overlapChars > 0) {
    const prev = chunks[index - 1]!.content;
    overlap = prev.slice(-overlapChars);
    const nl = overlap.indexOf("\n");
    if (nl !== -1 && nl < overlap.length - 1) overlap = overlap.slice(nl + 1);
  }
  return `${header}\n\n${overlap}${chunk.content}`;
}

/**
 * A document chunked, and every text the embedding model is sent for it, in order. The one
 * place those texts are built: `LibraryIndex.upsertDocuments` embeds exactly `texts`, and
 * `LibraryIndex.embeddingBytes` measures exactly them, so a budget charged with the second
 * is charged with what the first sends, whatever the title, path or chunking (review of
 * #345). `title` and `path` must already be well-formed (`toWellFormed`).
 */
export function embeddingInputs(
  doc: { path: string; title?: string | undefined; content: string },
  chunking?: Partial<ChunkOptions>,
): { chunked: ChunkedDocument; texts: string[] } {
  const chunked = chunkText(doc.content, chunking);
  const texts = chunked.chunks.map((_, i) =>
    embeddingText({ path: doc.path, title: doc.title }, chunked.chunks, i, chunking?.overlapChars),
  );
  return { chunked, texts };
}

/** UTF-8 bytes of what the embedding model is sent for one document (`embeddingInputs`). */
export function embeddingInputBytes(
  doc: { path: string; title?: string | undefined; content: string },
  chunking?: Partial<ChunkOptions>,
): number {
  return embeddingInputs(doc, chunking).texts.reduce((n, t) => n + Buffer.byteLength(t, "utf8"), 0);
}
