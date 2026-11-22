/**
 * Output for an LLM reader: compact text, one fact per line, and references of the form
 * `library:path:line` whose parts can be passed straight to `read` (library, path,
 * start_line). Truncation is always stated with the exact way to continue.
 */
import { randomBytes } from "node:crypto";
import type { NumberedLine } from "@shoko/search";
import type { LibraryTarget } from "./libraries";

/**
 * Security review I4: everything that comes from documents (paths, titles, URLs, text) is
 * attacker-influenced. Tools print it between an opening and a closing line that carry a
 * random id, fresh for every call:
 *
 *   <document-text id="Xk3v9QaZ">
 *   handbook:docs/setup.md:3:Install with pnpm.
 *   </document-text id="Xk3v9QaZ">
 *
 * Tool framing (counts, truncation and continuation hints, sync notes) stays outside.
 * A document cannot close the block early because it cannot know the id, and any
 * `<document-text` or `</document-text` it contains is defused, so the boundary is
 * unambiguous while the lines inside keep their `library:path:line` form.
 */
export const DOCUMENT_TEXT_TAG = "document-text";

const FORGED_TAG = /<(\/?)(document-text)/gi;

export function documentBlock(lines: string[]): string[] {
  if (lines.length === 0) return [];
  const id = randomBytes(6).toString("base64url");
  return [
    `<${DOCUMENT_TEXT_TAG} id="${id}">`,
    ...lines.map((l) => l.replace(FORGED_TAG, "‹$1$2")),
    `</${DOCUMENT_TEXT_TAG} id="${id}">`,
  ];
}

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
