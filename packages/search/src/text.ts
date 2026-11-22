import { createHash } from "node:crypto";

/**
 * Text normalisation shared by chunking, grep and read. Everything the index stores and
 * every line number it reports refers to the *normalised* text:
 *
 * - a leading byte-order mark is dropped,
 * - lone UTF-16 surrogates (from badly decoded sources) become U+FFFD,
 * - CRLF and lone CR become LF.
 *
 * Line numbers are 1-based. A trailing newline does not start a new line, so "a\nb\n" has
 * two lines and "" has none (editors and `wc -l` agree on the first; we treat an empty
 * document as zero lines).
 */
export function normalizeText(content: string): string {
  let text = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  text = text.toWellFormed();
  if (text.includes("\r")) text = text.replace(/\r\n?/g, "\n");
  return text;
}

export function countLines(normalized: string): number {
  if (normalized.length === 0) return 0;
  let n = 0;
  for (let i = normalized.indexOf("\n"); i !== -1; i = normalized.indexOf("\n", i + 1)) n++;
  return normalized.endsWith("\n") ? n : n + 1;
}

/** Split normalised text into lines without their terminators. "" -> [], "a\n" -> ["a"]. */
export function splitLines(normalized: string): string[] {
  if (normalized.length === 0) return [];
  const lines = normalized.split("\n");
  if (normalized.endsWith("\n")) lines.pop();
  return lines;
}

/** `IndexedDocumentResult.contentHash`: sha256 (hex) of the content's UTF-8 bytes, as given. */
export function contentHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** `IndexedDocumentResult.bytes`: UTF-8 length of the content, as given (D5 billing unit). */
export function contentBytes(content: string): number {
  return Buffer.byteLength(content, "utf8");
}

/**
 * Decode raw file bytes for indexing (helper for connectors). UTF-8 (with or without a
 * BOM) and UTF-16 with a BOM decode exactly. Anything else that is not valid UTF-8 is
 * decoded as Windows-1252, which never fails and keeps Latin-1 prose readable. Returns
 * `null` for data that looks binary (NUL bytes in the first 8 KB), which D6 says to skip.
 */
export function decodeDocumentBytes(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  const head = bytes.subarray(0, 8192);
  if (head.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
