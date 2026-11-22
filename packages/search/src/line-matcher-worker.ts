/**
 * The line-matching worker thread for grep (security review N4). See line-matcher.ts for
 * the pool that runs it.
 *
 * Node starts this file directly: the TypeScript source under tsx and vitest (Node strips
 * the types), `line-matcher-worker.mjs` next to the bundle in apps/mcp (a second esbuild
 * entry, see its `build` script). So it imports nothing relative, only `re2js` and
 * `node:` modules, and uses only erasable TypeScript.
 */
import { parentPort, workerData } from "node:worker_threads";
import { RE2JS } from "re2js";

export interface LineMatch {
  /** Index into the `texts` array. */
  text: number;
  /** 0-based line within that text. */
  line: number;
  /** UTF-16 offset of the first match within the line. */
  column: number;
}

export interface MatchJob {
  texts: string[];
  /** RE2 syntax, as produced by `compileGrepPattern` (`source`). */
  source: string;
  /** "i" for case-insensitive, "" otherwise. */
  flags: string;
  /** Stop after this many matching lines (`more` says whether another existed). */
  maxMatches: number;
  /** Only the first this-many characters of a longer line are matched. */
  maxLineChars: number;
  /** `Date.now()` at which to stop between lines. */
  deadline: number;
}

/** Worker to pool. `matches` arrive in order across "progress" messages and "done". */
export type WorkerMessage =
  | { id: number; type: "progress"; matches: LineMatch[]; clippedLines: number }
  | {
      id: number;
      type: "done";
      matches: LineMatch[];
      clippedLines: number;
      more: boolean;
      stopped: boolean;
    }
  | { id: number; type: "error"; message: string };

/** Marker in `workerData` so importing this module elsewhere never starts a listener. */
export const WORKER_MARKER = "shoko-line-matcher";

/** Compile a pattern from `compileGrepPattern` for RE2. Throws RE2's syntax error. */
export function compileLineRegex(source: string, flags: string): RE2JS {
  return RE2JS.compile(`${flags.includes("i") ? "(?i)" : ""}${source}`);
}

/** Column of the first match in `line`, or -1. */
export function firstMatch(re: RE2JS, line: string): number {
  const m = re.matcher(line);
  return m.find() ? m.start() : -1;
}

/**
 * Match `job` synchronously. `onText` receives each text's matches as soon as that text
 * is done, so a caller that is cut off still has everything found so far.
 */
export function scanTexts(
  re: RE2JS,
  job: Omit<MatchJob, "source" | "flags">,
  onText: (matches: LineMatch[], clippedLines: number) => void = () => undefined,
): { matches: LineMatch[]; clippedLines: number; more: boolean; stopped: boolean } {
  let found = 0;
  let clippedLines = 0;
  let pending: LineMatch[] = [];
  for (let t = 0; t < job.texts.length; t++) {
    const lines = job.texts[t]!.split("\n");
    for (let l = 0; l < lines.length; l++) {
      if (Date.now() >= job.deadline)
        return { matches: pending, clippedLines, more: false, stopped: true };
      let line = lines[l]!;
      if (line.length > job.maxLineChars) {
        line = line.slice(0, job.maxLineChars);
        clippedLines++;
      }
      const column = firstMatch(re, line);
      if (column === -1) continue;
      if (found >= job.maxMatches)
        return { matches: pending, clippedLines, more: true, stopped: false };
      pending.push({ text: t, line: l, column });
      found++;
    }
    if (pending.length > 0 && t < job.texts.length - 1) {
      onText(pending, clippedLines);
      pending = [];
    }
  }
  return { matches: pending, clippedLines, more: false, stopped: false };
}

if (parentPort && workerData === WORKER_MARKER) {
  const port = parentPort;
  let cached: { key: string; re: RE2JS } | null = null;
  port.on("message", (msg: MatchJob & { id: number }) => {
    const { id } = msg;
    try {
      const key = `${msg.flags}\u0000${msg.source}`;
      if (cached?.key !== key) cached = { key, re: compileLineRegex(msg.source, msg.flags) };
      const result = scanTexts(cached.re, msg, (matches, clippedLines) =>
        port.postMessage({ id, type: "progress", matches, clippedLines } satisfies WorkerMessage),
      );
      port.postMessage({ id, type: "done", ...result } satisfies WorkerMessage);
    } catch (error) {
      port.postMessage({
        id,
        type: "error",
        message: error instanceof Error ? error.message : String(error),
      } satisfies WorkerMessage);
    }
  });
}
