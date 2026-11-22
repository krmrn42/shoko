/**
 * grep's line matching in the worker pool (security reviews M1 and N4), and the grep
 * time budget end to end through the search service.
 */
import { afterAll, describe, expect, it } from "vitest";
import {
  compileGrepPattern,
  createGrepBudget,
  createLineMatcherPool,
  createSearchService,
  GrepBusyError,
  grepLibraries,
  poolSize,
  type LineMatcherPool,
} from "../src/index";
import type { TpufClient } from "../src/turbopuffer";

const pools: LineMatcherPool[] = [];
const pool = (opts: Parameters<typeof createLineMatcherPool>[0] = {}) => {
  const p = createLineMatcherPool(opts);
  pools.push(p);
  return p;
};
afterAll(() => Promise.all(pools.map((p) => p.close())));

/**
 * Start every worker of `p` first. Starting a thread costs the event loop a few ms once
 * per worker; the stall tests are about matching, which must never block it.
 */
async function warm(p: LineMatcherPool): Promise<LineMatcherPool> {
  await Promise.all(
    Array.from({ length: p.size }, () =>
      p.match({
        texts: ["x"],
        source: "x",
        flags: "",
        maxMatches: 1,
        maxLineChars: 10,
        deadline: Date.now() + 5000,
      }),
    ),
  );
  return p;
}

/** Largest gap between 1 ms interval ticks while `work` runs: the event loop's longest stall. */
async function maxStall<T>(
  work: () => Promise<T>,
): Promise<{ value: T; stall: number; ms: number }> {
  let last = performance.now();
  let stall = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    stall = Math.max(stall, now - last);
    last = now;
  }, 1);
  const started = performance.now();
  try {
    const value = await work();
    stall = Math.max(stall, performance.now() - last);
    return { value, stall, ms: performance.now() - started };
  } finally {
    clearInterval(timer);
  }
}

/**
 * Longest the event loop may stall while a slow grep runs. A blocked loop stalls for the whole
 * budget (hundreds of ms here, 3 to 25 s before N4); a free one stalls only for scheduling.
 * GitHub's 2-vCPU runners share those CPUs with the pool's worker threads, and saw 61 ms once
 * (2026-11-22), so the bound leaves room for that and still catches a blocked loop.
 */
const MAX_STALL_MS = 150;

/**
 * Under the program size limit (2,003 instructions) but slow in RE2: about 50-70 ms per
 * 2,000-character line on a laptop, so 300 such chunks take 15-20 s to match.
 */
const SLOW = compileGrepPattern("[a-j]{1,1000}[0-9!]$");
const slowLine = `${"a".repeat(1995)}`;
const slowTexts = (n: number) => Array.from({ length: n }, () => `${slowLine}\na1\n`);

const job = (texts: string[], deadlineMs: number, maxLineChars = 2000) => ({
  texts,
  source: SLOW.source,
  flags: SLOW.flags,
  maxMatches: 1000,
  maxLineChars,
  deadline: Date.now() + deadlineMs,
});

describe("line matcher pool", () => {
  it("returns 0-based lines and columns per text", async () => {
    const res = await pool({ size: 1 }).match({
      texts: ["alpha\nbeta TODO\n", "TODO first\nnone"],
      source: "TODO",
      flags: "",
      maxMatches: 10,
      maxLineChars: 2000,
      deadline: Date.now() + 5000,
    });
    expect(res).toEqual({
      matches: [
        { text: 0, line: 1, column: 5 },
        { text: 1, line: 0, column: 0 },
      ],
      more: false,
      stopped: false,
      clippedLines: 0,
    });
  });

  it("stops at maxMatches and reports more", async () => {
    const res = await pool({ size: 1 }).match({
      texts: ["a\na\na\n"],
      source: "a",
      flags: "",
      maxMatches: 2,
      maxLineChars: 2000,
      deadline: Date.now() + 5000,
    });
    expect(res.matches).toHaveLength(2);
    expect(res.more).toBe(true);
  });

  it("matches backtracking-bomb patterns in linear time (security review M1)", async () => {
    const p = pool({ size: 1 });
    const chunk = `aaaa\n${"a".repeat(40)}!\n`;
    const texts = Array.from({ length: 300 }, () => chunk);
    for (const pattern of ["^(a|aa)+$", "(a+)+$", "(a*)*b", "^(a|a?)+$", "(x+x+)+y"]) {
      const c = compileGrepPattern(pattern);
      const started = performance.now();
      const res = await p.match({
        texts,
        source: c.source,
        flags: c.flags,
        maxMatches: 1000,
        maxLineChars: 2000,
        deadline: Date.now() + 5000,
      });
      expect(performance.now() - started, pattern).toBeLessThan(1000);
      expect(res.stopped).toBe(false);
      if (pattern === "^(a|aa)+$") expect(res.matches).toHaveLength(300);
    }
  });

  it("matches only the first maxLineChars of a longer line and counts it", async () => {
    const res = await pool({ size: 1 }).match({
      texts: [`${"x".repeat(50)}NEEDLE\nNEEDLE\n`],
      source: "NEEDLE",
      flags: "",
      maxMatches: 10,
      maxLineChars: 40,
      deadline: Date.now() + 5000,
    });
    expect(res.matches).toEqual([{ text: 0, line: 1, column: 0 }]);
    expect(res.clippedLines).toBe(1);
  });

  it("stops at the deadline with what it found, and never stalls the event loop", async () => {
    // Five quick matches, then 300 slow chunks (15-20 s of matching).
    const texts = [...Array.from({ length: 5 }, () => "b1\n"), ...slowTexts(300)];
    const p = await warm(pool({ size: 1 }));
    const { value, stall, ms } = await maxStall(() => p.match(job(texts, 400)));
    expect(value.stopped).toBe(true);
    expect(value.matches.slice(0, 5)).toEqual(
      Array.from({ length: 5 }, (_, text) => ({ text, line: 0, column: 0 })),
    );
    expect(ms).toBeLessThan(400 + 150);
    expect(stall).toBeLessThan(MAX_STALL_MS);
  });

  it("terminates a worker stuck inside one line at the deadline and replaces it", async () => {
    const p = await warm(pool({ size: 1 }));
    // One 60,000-character line: seconds of matching with no line boundary to stop at.
    const texts = ["b1\n", `${"a".repeat(60_000)}\n`];
    const { value, stall, ms } = await maxStall(() => p.match(job(texts, 200, 100_000)));
    expect(value).toMatchObject({ stopped: true, matches: [{ text: 0, line: 0, column: 0 }] });
    expect(ms).toBeLessThan(200 + 150);
    expect(stall).toBeLessThan(MAX_STALL_MS);
    expect(p.started).toBe(1);
    // The next job runs on a fresh worker.
    const next = await p.match({ ...job(["b1\n"], 5000), source: "b", flags: "" });
    expect(next.matches).toHaveLength(1);
    expect(p.started).toBe(2);
  });

  it("answers queued jobs whose deadline passed without running them, and bounds the queue", async () => {
    const p = pool({ size: 1, maxQueue: 1 });
    const running = p.match(job(slowTexts(300), 300));
    const queued = p.match(job(slowTexts(300), 100));
    await expect(p.match(job(slowTexts(1), 1000))).rejects.toBeInstanceOf(GrepBusyError);
    const q = await queued;
    expect(q).toMatchObject({ stopped: true, matches: [] });
    expect((await running).stopped).toBe(true);
  });

  it("sizes itself to the CPUs: one left for the event loop, 1 to 4 workers", () => {
    expect([1, 2, 3, 4, 5, 8, 64].map((n) => poolSize(n))).toEqual([1, 1, 2, 3, 4, 4, 4]);
  });

  it("starts the budget's clock on first use", async () => {
    const budget = createGrepBudget(1000);
    await new Promise((r) => setTimeout(r, 50));
    const first = budget.deadline();
    expect(first - Date.now()).toBeGreaterThan(950);
    expect(budget.deadline()).toBe(first);
  });
});

/** A turbopuffer stand-in that answers every grep query with `rows` at once. */
function stubClient(rows: () => Array<Record<string, unknown>>): TpufClient {
  return {
    namespace: () =>
      ({
        query: async () => ({ rows: rows() }),
      }) as unknown as ReturnType<TpufClient["namespace"]>,
  };
}

const slowRows = (n: number) =>
  slowTexts(n).map((content, i) => ({
    id: `d${i}:0`,
    doc_id: `d${i}`,
    path: `doc${String(i).padStart(3, "0")}.md`,
    chunk: 0,
    start_line: 1,
    content,
  }));

describe("grep time budget (N4)", () => {
  it("one grep returns within the budget and never stalls the event loop", async () => {
    const service = createSearchService({
      client: stubClient(() => slowRows(300)),
      embedderFor: () => {
        throw new Error("unused");
      },
      limits: { regexTimeoutMs: 500 },
      lineMatcher: await warm(pool({ size: 2 })),
    });
    const { value, stall, ms } = await maxStall(() =>
      service.grep("lib-1", "[a-j]{1,1000}[0-9!]$"),
    );
    expect(value.stopped).toBe(true);
    expect(ms).toBeLessThan(500 + 200);
    expect(stall).toBeLessThan(MAX_STALL_MS);
  });

  it("shares one deadline across six libraries", async () => {
    const service = createSearchService({
      client: stubClient(() => slowRows(300)),
      embedderFor: () => {
        throw new Error("unused");
      },
      limits: { regexTimeoutMs: 500 },
      // Fewer workers than libraries: queued libraries get what is left of the budget.
      lineMatcher: await warm(pool({ size: 2 })),
    });
    const libraries = Array.from({ length: 6 }, (_, i) => ({ id: `lib-${i}` }));
    const { value, stall, ms } = await maxStall(() =>
      grepLibraries(service, libraries, "[a-j]{1,1000}[0-9!]$"),
    );
    expect(value).toHaveLength(6);
    for (const s of value) expect("value" in s && s.value.stopped).toBe(true);
    expect(ms).toBeLessThan(500 + 200);
    expect(stall).toBeLessThan(MAX_STALL_MS);
  });
});
