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
 * cannot produce duplicate grep hits or break reassembly. It is bounded so that what the
 * embedding provider is sent stays within `EMBEDDED_BYTES_PER_COUNTED_BYTE` of what every
 * budget and limit counts (#398).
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
 * Every embedding budget and volume limit counts a document's content bytes (`contentBytes`,
 * D5, D33), and the provider is paid for what it is sent. For every document the UTF-8 bytes
 * of all texts sent for it are at most this many times its content bytes (#398): the context
 * prefixed to a chunk is never longer than the chunk, and an empty chunk sends nothing.
 */
export const EMBEDDED_BYTES_PER_COUNTED_BYTE = 2;

/** At most this many bytes of the title (its start) and of the path (its end) go in a header. */
const HEADER_PART_BYTES = 256;

function utf8Bytes(code: number): number {
  // A lone surrogate is sent as U+FFFD, 3 bytes, as `Buffer.byteLength` counts it.
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

function isHigh(code: number) {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLow(code: number) {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** The longest start of `text` of at most `max` UTF-8 bytes, never splitting a character. */
function headWithin(text: string, max: number): string {
  let bytes = 0;
  let i = 0;
  while (i < text.length) {
    const pair = isHigh(text.charCodeAt(i)) && isLow(text.charCodeAt(i + 1));
    const n = pair ? 4 : utf8Bytes(text.charCodeAt(i));
    if (bytes + n > max) break;
    bytes += n;
    i += pair ? 2 : 1;
  }
  return text.slice(0, i);
}

/** The longest end of `text` of at most `max` UTF-8 bytes, never splitting a character. */
function tailWithin(text: string, max: number): string {
  let bytes = 0;
  let i = text.length;
  while (i > 0) {
    const pair = isLow(text.charCodeAt(i - 1)) && i > 1 && isHigh(text.charCodeAt(i - 2));
    const n = pair ? 4 : utf8Bytes(text.charCodeAt(i - 1));
    if (bytes + n > max) break;
    bytes += n;
    i -= pair ? 2 : 1;
  }
  return text.slice(i);
}

/**
 * The text sent to the embedding model for one chunk: title and path for context, then
 * the tail of the previous chunk (cut at a line start when possible), then the chunk.
 *
 * Bounded (#398): the header keeps the first `HEADER_PART_BYTES` of the title and the last
 * of the path (where the file name is), and the whole context (header, blank line, overlap)
 * is cut to at most `EMBEDDED_BYTES_PER_COUNTED_BYTE - 1` times the chunk's own bytes: the
 * header first, keeping its end, then the overlap. A chunk too short for any header is sent
 * alone, and an empty chunk is sent as "" (the index sends no empty text).
 */
export function embeddingText(
  doc: { path: string; title?: string | undefined },
  chunks: Chunk[],
  index: number,
  overlapChars = DEFAULT_CHUNK_OPTIONS.overlapChars,
): string {
  const chunk = chunks[index]!;
  const path = tailWithin(doc.path, HEADER_PART_BYTES);
  const fullHeader =
    doc.title && doc.title !== doc.path
      ? `${headWithin(doc.title, HEADER_PART_BYTES)}\n${path}`
      : path;
  const room = Buffer.byteLength(chunk.content, "utf8") * (EMBEDDED_BYTES_PER_COUNTED_BYTE - 1) - 2; // "\n\n"
  const header = tailWithin(fullHeader, room);
  if (header.length === 0) return chunk.content;
  let overlap = "";
  if (index > 0 && overlapChars > 0) {
    const prev = chunks[index - 1]!.content;
    overlap = prev.slice(-overlapChars);
    if (isLow(overlap.charCodeAt(0))) overlap = overlap.slice(1); // half of a split pair
    const nl = overlap.indexOf("\n");
    if (nl !== -1 && nl < overlap.length - 1) overlap = overlap.slice(nl + 1);
    overlap = tailWithin(overlap, room - Buffer.byteLength(header, "utf8"));
  }
  return `${header}\n\n${overlap}${chunk.content}`;
}
