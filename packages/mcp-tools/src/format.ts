/**
 * Output for an LLM reader: compact text, one fact per line, and references of the form
 * `library:path:line` whose parts can be passed straight to `read` (library, path,
 * start_line). Truncation is always stated with the exact way to continue.
 */
import type { NumberedLine } from "@shoko/search";
import type { LibraryTarget } from "./libraries";

/** `library:path` (and `:line` or `:start-end` when given). */
export function ref(library: LibraryTarget, path: string, line?: number, end?: number): string {
  const base = `${library.name}:${path}`;
  if (line === undefined) return base;
  return end !== undefined && end !== line ? `${base}:${line}-${end}` : `${base}:${line}`;
}

/** ripgrep-style: `lib:path:12:text` for matches, `lib:path-11-text` for context. */
export function grepLine(library: LibraryTarget, path: string, l: NumberedLine, match: boolean) {
  const sep = match ? ":" : "-";
  return `${library.name}:${path}${sep}${l.line}${sep}${l.text}`;
}

/** Right-aligned line numbers and a tab, like `cat -n`. */
export function numbered(lines: string[], first: number): string[] {
  const width = String(first + lines.length - 1).length;
  return lines.map((text, i) => `${String(first + i).padStart(width)}\t${text}`);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Opaque glob cursor: which library and the last path returned in it. */
export function encodeCursor(libraryId: string, path: string): string {
  return Buffer.from(JSON.stringify([libraryId, path]), "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): { libraryId: string; path: string } | null {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (Array.isArray(v) && typeof v[0] === "string" && typeof v[1] === "string")
      return { libraryId: v[0], path: v[1] };
  } catch {
    // fall through
  }
  return null;
}
