/**
 * App-side line matching for grep. JavaScript regexes backtrack, so a pattern like
 * `(a+)+$` can take exponential time on one long line and would freeze the whole MCP
 * instance. Matching therefore runs in a short-lived worker thread that is terminated
 * when it exceeds its time budget (about 20 ms to start one; grep already waits on a
 * network round trip). turbopuffer's own regex engine is linear-time.
 */
import { Worker } from "node:worker_threads";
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
  source: string;
  flags: string;
  /** Stop after this many matching lines (the result says whether more existed). */
  maxMatches: number;
  timeoutMs?: number;
}

// Self-contained so it survives bundling (esbuild inlines this string as-is).
const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const { texts, source, flags, maxMatches } = workerData;
const re = new RegExp(source, flags);
const out = [];
let more = false;
outer: for (let t = 0; t < texts.length; t++) {
  const lines = texts[t].split("\\n");
  for (let l = 0; l < lines.length; l++) {
    const m = re.exec(lines[l]);
    if (m) {
      if (out.length >= maxMatches) { more = true; break outer; }
      out.push([t, l, m.index]);
    }
  }
}
parentPort.postMessage({ out, more });
`;

export async function matchLines(
  input: MatchLinesInput,
): Promise<{ matches: LineMatch[]; more: boolean }> {
  if (input.texts.length === 0) return { matches: [], more: false };
  const timeoutMs = input.timeoutMs ?? 2000;
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: {
        texts: input.texts,
        source: input.source,
        flags: input.flags,
        maxMatches: input.maxMatches,
      },
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(
            new PatternError(
              "The pattern took too long to evaluate (likely nested repetition such as (a+)+). Simplify it.",
            ),
          ),
        ),
      timeoutMs,
    );
    worker.once("message", (msg: { out: Array<[number, number, number]>; more: boolean }) =>
      finish(() =>
        resolve({
          matches: msg.out.map(([text, line, column]) => ({ text, line, column })),
          more: msg.more,
        }),
      ),
    );
    worker.once("error", (error) => finish(() => reject(error)));
    worker.once("exit", (code) =>
      finish(() => reject(new Error(`line matcher exited early with code ${code}`))),
    );
  });
}
