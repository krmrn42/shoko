/**
 * App-side line matching for grep (security review M1).
 *
 * turbopuffer finds the chunks with its own linear-time (Rust) regex engine; this module
 * re-runs the pattern on each line of those chunks to get line numbers. It used to do that
 * with JavaScript's backtracking RegExp in a worker thread per grep: a pattern like
 * `^(a|aa)+$` over a crafted line burnt the whole time budget, and a burst of greps
 * started enough 128 MB threads to exhaust the instance.
 *
 * Now the re-match runs on RE2 (re2js, a pure-JavaScript port of RE2: no native code, no
 * WebAssembly, bundles as is). RE2 matches in time linear in the input, has the same
 * dialect family as turbopuffer's engine (no look-around, no backreferences), and runs in
 * the request's own thread: the loop yields to the event loop every few milliseconds and
 * stops at a total time budget, so one grep can neither freeze the process nor hold it.
 */
import { RE2JS } from "re2js";
import { PatternError } from "./regex";

export interface LineMatch {
  /** Index into the `texts` array. */
  text: number;
  /** 0-based line within that text. */
  line: number;
  /** UTF-16 offset of the first match within the line. */
  column: number;
}

export interface MatchLinesInput {
  texts: string[];
  /** RE2 syntax, as produced by `compileGrepPattern` (`source`). */
  source: string;
  /** "i" for case-insensitive, "" otherwise. */
  flags: string;
  /** Stop after this many matching lines (the result says whether more existed). */
  maxMatches: number;
  /** Total time budget for the whole match. */
  timeoutMs?: number;
}

/** Yield to the event loop after this much uninterrupted matching. */
const SLICE_MS = 5;

/** Compile a pattern from `compileGrepPattern` for RE2. Throws PatternError. */
export function compileLinePattern(source: string, flags: string): RE2JS {
  try {
    return RE2JS.compile(`${flags.includes("i") ? "(?i)" : ""}${source}`);
  } catch (error) {
    throw new PatternError(`Invalid regular expression: ${(error as Error).message}`);
  }
}

/** Column of the first match in `line`, or -1. */
export function firstMatch(re: RE2JS, line: string): number {
  const m = re.matcher(line);
  return m.find() ? m.start() : -1;
}

const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export async function matchLines(
  input: MatchLinesInput,
): Promise<{ matches: LineMatch[]; more: boolean }> {
  if (input.texts.length === 0) return { matches: [], more: false };
  const re = compileLinePattern(input.source, input.flags);
  const deadline = performance.now() + (input.timeoutMs ?? 1500);
  let sliceEnd = performance.now() + SLICE_MS;
  const matches: LineMatch[] = [];
  for (let t = 0; t < input.texts.length; t++) {
    const lines = input.texts[t]!.split("\n");
    for (let l = 0; l < lines.length; l++) {
      const column = firstMatch(re, lines[l]!);
      if (column !== -1) {
        if (matches.length >= input.maxMatches) return { matches, more: true };
        matches.push({ text: t, line: l, column });
      }
      const now = performance.now();
      if (now >= sliceEnd) {
        if (now >= deadline) {
          throw new PatternError(
            "The pattern took too long to evaluate over these documents. Narrow it with glob or a more specific pattern.",
          );
        }
        await yieldToLoop();
        sliceEnd = performance.now() + SLICE_MS;
      }
    }
  }
  return { matches, more: false };
}
