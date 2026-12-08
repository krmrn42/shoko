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
 * embedding provider is sent and bills stays within `EMBEDDED_TOKENS_PER_COUNTED_BYTE` of
 * what every budget and limit counts (#398, #400).
 */
import { countLines, estimateTokens, normalizeText } from "./text";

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
 * D5, D33), and the provider bills the tokens it is sent. For every document, the sum of
 * `estimateTokens` (UTF-8 bytes of the NFC form, never below the tokens billed) over all
 * texts sent for it is at most this many times its content bytes (#400), and so is the sum
 * of their UTF-8 bytes (#398): each chunk's text is cut to this many times the chunk's own
 * bytes, and an empty chunk sends nothing.
 */
export const EMBEDDED_TOKENS_PER_COUNTED_BYTE = 2;

/** The same bound in UTF-8 bytes sent (#398); `sentSize` counts both. */
export const EMBEDDED_BYTES_PER_COUNTED_BYTE = EMBEDDED_TOKENS_PER_COUNTED_BYTE;

/** At most this much of the title (its start) and of the path (its end) goes in a header. */
const HEADER_PART_BYTES = 256;

function isHigh(code: number) {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLow(code: number) {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** What a text sent costs against the bound: its token estimate, or its bytes if more. */
function sentSize(text: string): number {
  return Math.max(Buffer.byteLength(text, "utf8"), estimateTokens(text));
}

/**
 * The longest start (`head`) or end (`tail`) of `text` whose `sentSize` is at most `max`,
 * never splitting a surrogate pair. Bisected over its length, and only a cut that was
 * measured to fit is returned: NFC can make a longer cut cost less than a shorter one (it
 * composes a character with the one before), so fitting is checked, never assumed.
 *
 * Its cost depends on `max`, never on the length of `text`: every UTF-16 unit is at least
 * one byte, so a cut that fits has at most `max` units, and only `max + 1` of them are ever
 * measured (review of PR #474, L1: a title of 200,000 characters was normalized whole for
 * every chunk).
 */
export function cutWithin(text: string, max: number, keep: "head" | "tail"): string {
  const limit = Math.max(0, max) + 1;
  if (text.length > limit) text = keep === "head" ? text.slice(0, limit) : text.slice(-limit);
  if (sentSize(text) <= max) return text;
  const piece = (n: number) => {
    if (keep === "head") {
      const split = n > 0 && isHigh(text.charCodeAt(n - 1)) && isLow(text.charCodeAt(n));
      return text.slice(0, split ? n - 1 : n);
    }
    const start = text.length - n;
    const split = start > 0 && isLow(text.charCodeAt(start)) && isHigh(text.charCodeAt(start - 1));
    return text.slice(split ? start + 1 : start);
  };
  let lo = 0;
  let hi = text.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sentSize(piece(mid)) <= max) lo = mid;
    else hi = mid - 1;
  }
  return piece(lo);
}

/**
 * The text sent to the embedding model for one chunk: title and path for context, then
 * the tail of the previous chunk (cut at a line start when possible), then the chunk.
 *
 * Bounded (#398, #400): its `sentSize` is at most `EMBEDDED_TOKENS_PER_COUNTED_BYTE` times
 * the chunk's own bytes. The header keeps the first `HEADER_PART_BYTES` of the title and the
 * last of the path (where the file name is), and the context (header, blank line, overlap)
 * gets what the chunk leaves: the header first, keeping its end, then the overlap. A chunk
 * that leaves no room for a header is sent alone; a token-dense chunk (NFC expands it past
 * the bound on its own) is sent from its start, as much as fits, so its vector comes from
 * part of its text while the whole is stored. An empty chunk is sent as "" (the index sends
 * no empty text). Ordinary text (already NFC) is sent exactly as under the byte bound alone.
 */
export function embeddingText(
  doc: { path: string; title?: string | undefined },
  chunks: Chunk[],
  index: number,
  overlapChars = DEFAULT_CHUNK_OPTIONS.overlapChars,
): string {
  const chunk = chunks[index]!;
  const budget = Buffer.byteLength(chunk.content, "utf8") * EMBEDDED_TOKENS_PER_COUNTED_BYTE;
  const own = sentSize(chunk.content);
  if (own > budget) return cutWithin(chunk.content, budget, "head");
  const room = budget - own - 2; // "\n\n"
  const path = cutWithin(doc.path, HEADER_PART_BYTES, "tail");
  const fullHeader =
    doc.title && doc.title !== doc.path
      ? `${cutWithin(doc.title, HEADER_PART_BYTES, "head")}\n${path}`
      : path;
  const header = cutWithin(fullHeader, room, "tail");
  if (header.length === 0) return chunk.content;
  let overlap = "";
  if (index > 0 && overlapChars > 0) {
    const prev = chunks[index - 1]!.content;
    overlap = prev.slice(-overlapChars);
    if (isLow(overlap.charCodeAt(0))) overlap = overlap.slice(1); // half of a split pair
    const nl = overlap.indexOf("\n");
    if (nl !== -1 && nl < overlap.length - 1) overlap = overlap.slice(nl + 1);
    overlap = cutWithin(overlap, room - sentSize(header), "tail");
  }
  // NFC never joins a line break with its neighbours, so header, blank line and chunk add
  // up; the overlap's end can join the chunk's start and cost more (é then U+0323: a byte).
  const text = `${header}\n\n${overlap}${chunk.content}`;
  if (sentSize(text) <= budget) return text;
  const withoutOverlap = `${header}\n\n${chunk.content}`;
  return sentSize(withoutOverlap) <= budget ? withoutOverlap : chunk.content;
}
