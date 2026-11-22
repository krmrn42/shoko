/**
 * The line-matching worker thread for grep (security review N4). See line-matcher.ts for
 * the pool that runs it.
 *
 * The pool hands a job over in time slices: each message says where to start (text and
 * line) and how long to run before stopping between lines (`sliceMs`); "done" says where
 * to resume (`next`) when the slice ended before the last line, and how long the slice ran
 * (`elapsedMs`). Both are measured here, from the message's arrival, so a slice that ran
 * to its end is charged at least `sliceMs`.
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

/** A position in a job's texts: line `line` of text `text`. */
export interface TextPosition {
  text: number;
  line: number;
}

export interface MatchJob {
  /**
   * The texts. Null on a later slice of the job this worker received last (the pool
   * tracks that), so they are not copied again.
   */
  texts: string[] | null;
  /** RE2 syntax, as produced by `compileGrepPattern` (`source`). */
  source: string;
  /** "i" for case-insensitive, "" otherwise. */
  flags: string;
  /** Stop after this many matching lines in all (`more` says whether another existed). */
  maxMatches: number;
  /** Only the first this-many characters of a longer line are matched. */
  maxLineChars: number;
  /**
   * Length of this slice: stop between lines once this many ms have passed since the
   * worker received the message (measured in the worker, like `elapsedMs`).
   */
  sliceMs: number;
  /** Where this slice starts ({0, 0} for the first). */
  start: TextPosition;
  /** Matching lines found by earlier slices (they count toward `maxMatches`). */
  found: number;
  /** Clipped lines counted by earlier slices; `clippedLines` counts on from here. */
  clippedLines: number;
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
      /** Where to resume: the slice reached its deadline first. Null when finished. */
      next: TextPosition | null;
      /** Time this slice spent matching, measured in the worker. */
      elapsedMs: number;
    }
  /** `pattern`: RE2 rejected the pattern (the agent's fault); otherwise an internal error. */
  | { id: number; type: "error"; message: string; pattern: boolean };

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
 * Match one slice of a job synchronously, until `performance.now()` reaches `deadline`.
 * `onText` receives each text's matches as soon as that text is done, so a caller that is
 * cut off still has everything found so far.
 */
export function scanTexts(
  re: RE2JS,
  job: Omit<MatchJob, "source" | "flags" | "texts" | "sliceMs"> & {
    texts: string[];
    deadline: number;
  },
  onText: (matches: LineMatch[], clippedLines: number) => void = () => undefined,
): { matches: LineMatch[]; clippedLines: number; more: boolean; next: TextPosition | null } {
  let found = job.found;
  let clippedLines = job.clippedLines;
  let pending: LineMatch[] = [];
  for (let t = job.start.text; t < job.texts.length; t++) {
    const lines = job.texts[t]!.split("\n");
    for (let l = t === job.start.text ? job.start.line : 0; l < lines.length; l++) {
      if (performance.now() >= job.deadline)
        return { matches: pending, clippedLines, more: false, next: { text: t, line: l } };
      let line = lines[l]!;
      if (line.length > job.maxLineChars) {
        line = line.slice(0, job.maxLineChars);
        clippedLines++;
      }
      const column = firstMatch(re, line);
      if (column === -1) continue;
      if (found >= job.maxMatches)
        return { matches: pending, clippedLines, more: true, next: null };
      pending.push({ text: t, line: l, column });
      found++;
    }
    if (pending.length > 0 && t < job.texts.length - 1) {
      onText(pending, clippedLines);
      pending = [];
    }
  }
  return { matches: pending, clippedLines, more: false, next: null };
}

if (parentPort && workerData === WORKER_MARKER) {
  const port = parentPort;
  let cached: { key: string; re: RE2JS } | null = null;
  // The texts of the job this worker received last, kept for its later slices.
  let held: { id: number; texts: string[] } | null = null;
  port.on("message", (msg: MatchJob & { id: number }) => {
    const { id } = msg;
    const started = performance.now();
    const fail = (message: string, pattern: boolean) => {
      held = null;
      port.postMessage({ id, type: "error", message, pattern } satisfies WorkerMessage);
    };
    if (msg.texts) held = { id, texts: msg.texts };
    if (held?.id !== id) return fail("the grep worker no longer holds this job's texts", false);
    const key = `${msg.flags}\u0000${msg.source}`;
    if (cached?.key !== key) {
      try {
        cached = { key, re: compileLineRegex(msg.source, msg.flags) };
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error), true);
      }
    }
    try {
      const result = scanTexts(
        cached.re,
        { ...msg, texts: held.texts, deadline: started + msg.sliceMs },
        (matches, clippedLines) =>
          port.postMessage({ id, type: "progress", matches, clippedLines } satisfies WorkerMessage),
      );
      if (!result.next) held = null;
      port.postMessage({
        id,
        type: "done",
        ...result,
        elapsedMs: performance.now() - started,
      } satisfies WorkerMessage);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error), false);
    }
  });
}
