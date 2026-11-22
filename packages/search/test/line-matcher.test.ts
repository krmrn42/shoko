/**
 * grep's line matching in the worker pool (security reviews M1 and N4, third review F3),
 * and the grep time budget end to end through the search service.
 */
import { afterAll, describe, expect, it } from "vitest";
import {
  compileGrepPattern,
  createGrepBudget,
  createLineMatcherPool,
  createSearchService,
  GrepBusyError,
  GrepQuotaError,
  grepLibraries,
  poolSize,
  UNATTRIBUTED_ORGANIZATION,
  type LineMatcherPool,
  type MatchLinesInput,
} from "../src/index";
import type { TpufClient } from "../src/turbopuffer";

const pools: LineMatcherPool[] = [];
const pool = (opts: Parameters<typeof createLineMatcherPool>[0] = {}) => {
  const p = createLineMatcherPool(opts);
  pools.push(p);
  return p;
};
afterAll(() => Promise.all(pools.map((p) => p.close())));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Start every worker of `p` first. Starting a thread costs the event loop a few ms once
 * per worker; the stall tests are about matching, which must never block it.
 */
async function warm(p: LineMatcherPool): Promise<LineMatcherPool> {
  await Promise.all(
    Array.from({ length: p.size }, (_, i) =>
      p.match({
        texts: ["x"],
        source: "x",
        flags: "",
        maxMatches: 1,
        maxLineChars: 10,
        budget: createGrepBudget(5000),
        organization: `warm-${i}`,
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

/** A job with the slow pattern; each call to `job` is its own grep call (own budget). */
const job = (
  texts: string[],
  budgetMs: number,
  organization = "org-a",
  maxLineChars = 2000,
): MatchLinesInput => ({
  texts,
  source: SLOW.source,
  flags: SLOW.flags,
  maxMatches: 1000,
  maxLineChars,
  budget: createGrepBudget(budgetMs),
  organization,
});

/** A trivial grep: 300 chunks of 40 lines of prose, one "needle" on the very last line. */
const prose = "the quick brown fox jumps over the lazy dog and keeps on running far away";
const haystack = Array.from({ length: 300 }, (_, i) =>
  Array.from({ length: 40 }, (_, j) => (i === 299 && j === 39 ? "const needle = 1;" : prose)).join(
    "\n",
  ),
);
const needle = (organization: string, budgetMs = 1500): MatchLinesInput => ({
  texts: haystack,
  source: "needle",
  flags: "",
  maxMatches: 10,
  maxLineChars: 2000,
  budget: createGrepBudget(budgetMs),
  organization,
});

describe("line matcher pool", () => {
  it("returns 0-based lines and columns per text", async () => {
    const res = await pool({ size: 1 }).match({
      texts: ["alpha\nbeta TODO\n", "TODO first\nnone"],
      source: "TODO",
      flags: "",
      maxMatches: 10,
      maxLineChars: 2000,
      budget: createGrepBudget(5000),
      organization: "org-a",
    });
    expect(res).toEqual({
      matches: [
        { text: 0, line: 1, column: 5 },
        { text: 1, line: 0, column: 0 },
      ],
      more: false,
      stopped: false,
      busy: false,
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
      budget: createGrepBudget(5000),
      organization: "org-a",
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
        budget: createGrepBudget(5000),
        organization: "org-a",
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
      budget: createGrepBudget(5000),
      organization: "org-a",
    });
    expect(res.matches).toEqual([{ text: 0, line: 1, column: 0 }]);
    expect(res.clippedLines).toBe(1);
  });

  it("runs a long job in time slices and resumes each where the last stopped (F3)", async () => {
    // 60 texts, each a clipped slow line (a few ms) and then a match: many 2 ms slices.
    const texts = Array.from({ length: 60 }, () => `${slowLine}\nb1\n`);
    const p = pool({ size: 1, sliceMs: 2 });
    const res = await p.match(job(texts, 60_000, "org-a", 300));
    expect(res).toMatchObject({ stopped: false, busy: false, more: false, clippedLines: 60 });
    expect(res.matches).toEqual(
      Array.from({ length: 60 }, (_, text) => ({ text, line: 1, column: 0 })),
    );
  });

  it("stops at the budget with what it found, and never stalls the event loop", async () => {
    // Five quick matches, then 300 slow chunks (15-20 s of matching).
    const texts = [...Array.from({ length: 5 }, () => "b1\n"), ...slowTexts(300)];
    const p = await warm(pool({ size: 1 }));
    const { value, stall, ms } = await maxStall(() => p.match(job(texts, 400)));
    expect(value).toMatchObject({ stopped: true, busy: false });
    expect(value.matches.slice(0, 5)).toEqual(
      Array.from({ length: 5 }, (_, text) => ({ text, line: 0, column: 0 })),
    );
    expect(ms).toBeLessThan(400 + 150);
    expect(stall).toBeLessThan(MAX_STALL_MS);
  });

  it("terminates a worker stuck inside one line at the end of the budget and replaces it", async () => {
    const p = await warm(pool({ size: 1 }));
    // One 60,000-character line: seconds of matching with no line boundary to stop at.
    const texts = ["b1\n", `${"a".repeat(60_000)}\n`];
    const input = job(texts, 200, "org-a", 100_000);
    const { value, stall, ms } = await maxStall(() => p.match(input));
    expect(value).toMatchObject({ stopped: true, matches: [{ text: 0, line: 0, column: 0 }] });
    expect(ms).toBeLessThan(200 + 150);
    expect(stall).toBeLessThan(MAX_STALL_MS);
    expect(input.budget.remainingMs).toBeLessThanOrEqual(0);
    expect(p.started).toBe(1);
    // The next job runs on a fresh worker.
    const next = await p.match({ ...job(["b1\n"], 5000), source: "b", flags: "" });
    expect(next.matches).toHaveLength(1);
    expect(p.started).toBe(2);
  });

  it("charges the budget for running only: the run starts when a worker takes the job (F3)", async () => {
    // Long slices, so the first job keeps the only worker until its 600 ms budget is spent.
    const p = await warm(pool({ size: 1, sliceMs: 5000 }));
    const first = p.match(job(slowTexts(300), 600, "org-a"));
    await sleep(20);
    // Its budget (300 ms) is shorter than its wait for the worker (about 600 ms).
    const victim = needle("org-b", 300);
    const started = performance.now();
    const res = await p.match(victim);
    expect(performance.now() - started).toBeGreaterThan(400);
    expect(res).toMatchObject({ stopped: false, busy: false, matches: [{ text: 299, line: 39 }] });
    // Charged for the few ms it ran, not for the wait.
    expect(victim.budget.remainingMs).toBeGreaterThan(150);
    expect((await first).stopped).toBe(true);
  });

  it("answers a job that waited longer than maxWaitMs busy, without running it (F3)", async () => {
    const p = await warm(pool({ size: 1, sliceMs: 5000, maxWaitMs: 200 }));
    const first = p.match(job(slowTexts(300), 1000, "org-a"));
    await sleep(20);
    const waiting = needle("org-b", 1500);
    const started = performance.now();
    const res = await p.match(waiting);
    const ms = performance.now() - started;
    expect(res).toEqual({ matches: [], more: false, stopped: true, busy: true, clippedLines: 0 });
    expect(ms).toBeGreaterThan(150);
    expect(ms).toBeLessThan(200 + 300);
    // Never ran: nothing charged.
    expect(waiting.budget.remainingMs).toBe(1500);
    expect((await first).stopped).toBe(true);
  });

  it("caps unfinished jobs per organization; other organizations are unaffected (F3)", async () => {
    const p = await warm(pool({ size: 1, maxJobsPerOrg: 2 }));
    const a1 = p.match(job(slowTexts(300), 300, "org-a"));
    const a2 = p.match(job(slowTexts(300), 300, "org-a"));
    await expect(p.match(job(slowTexts(1), 300, "org-a"))).rejects.toThrow(
      /Too many grep calls from your organization/,
    );
    await expect(p.match(job(slowTexts(1), 300, "org-a"))).rejects.toBeInstanceOf(GrepBusyError);
    const b = await p.match(needle("org-b"));
    expect(b).toMatchObject({ stopped: false, matches: [{ text: 299, line: 39 }] });
    await Promise.all([a1, a2]);
    // Finished jobs free the organization's places.
    expect((await p.match(needle("org-a"))).matches).toHaveLength(1);
  });

  it("caps unfinished jobs in all, as a backstop above any one organization's cap (F3)", async () => {
    const p = await warm(pool({ size: 1, maxJobsPerOrg: 2, maxJobs: 3 }));
    const held = [
      p.match(job(slowTexts(300), 300, "org-a")),
      p.match(job(slowTexts(300), 300, "org-a")),
      p.match(job(slowTexts(300), 300, "org-b")),
    ];
    await expect(p.match(needle("org-c"))).rejects.toThrow(
      "The server is busy with other grep calls. Retry in a few seconds.",
    );
    await Promise.all(held);
    expect((await p.match(needle("org-c"))).matches).toHaveLength(1);
  });

  it("keeps another organization's trivial grep fast while many organizations run slow ones (F3)", async () => {
    // The reviewer's scenario: one worker (a 1-2 vCPU instance), six attacker
    // organizations with two slow greps each in flight (1.5 s budget apiece, 18 s of
    // work), then a victim organization's trivial grep with the same 1.5 s budget. With
    // one FIFO queue the victim waited behind all twelve and came back empty ("took too
    // long"); taking turns, it waits about one slice per attacker organization.
    const p = await warm(pool({ size: 1 }));
    const attackers = Array.from({ length: 12 }, (_, i) =>
      p.match(job(slowTexts(300), 1500, `attacker-${i % 6}`)),
    );
    await sleep(50);
    const victim = needle("victim");
    const started = performance.now();
    const res = await p.match(victim);
    const ms = performance.now() - started;
    expect(res).toMatchObject({ stopped: false, busy: false, matches: [{ text: 299, line: 39 }] });
    // Six turns of one slice (one or two slow lines, 50-150 ms) each, with room for slow CI.
    expect(ms).toBeLessThan(2500);
    expect(victim.budget.remainingMs).toBeGreaterThan(1000);
    await p.close();
    for (const a of await Promise.all(attackers)) expect(a.stopped).toBe(true);
  });

  it("takes turns between organizations: one slice each, not first come first served (F3)", async () => {
    // Org A queues four slow single-library calls before org B's one. a0 runs at once; then
    // A (queued first) and B take turns, so B runs third, not fifth. Long slices make each
    // job one turn.
    const p = await warm(pool({ size: 1, sliceMs: 5000 }));
    const order: string[] = [];
    const a = Array.from({ length: 4 }, (_, i) =>
      p.match(job(slowTexts(300), 150, "org-a")).then(() => order.push(`a${i}`)),
    );
    const b = p.match(job(slowTexts(300), 150, "org-b")).then(() => order.push("b"));
    await Promise.all([...a, b]);
    expect(order).toEqual(["a0", "a1", "b", "a2", "a3"]);
  });

  it("limits each organization's worker time per window; other organizations are unaffected (F3)", async () => {
    const p = await warm(pool({ size: 1, orgWorkMs: 300, orgWindowMs: 1000 }));
    // One call that spends its whole 400 ms budget: over org A's 300 ms per second.
    expect((await p.match(job(slowTexts(300), 400, "org-a"))).stopped).toBe(true);
    const refused = await p.match(job(slowTexts(1), 400, "org-a")).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(GrepQuotaError);
    expect((refused as GrepQuotaError).retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect((refused as GrepQuotaError).retryAfterSeconds).toBeLessThanOrEqual(3);
    expect((refused as GrepQuotaError).message).toMatch(
      /Your organization's grep calls have used their matching time on this server for now \(0\.3 s per 1 s\)\. Retry in \d s/,
    );
    expect((await p.match(needle("org-b"))).matches).toHaveLength(1);
  });

  it("lets a call that started finish its libraries after its organization's window fills (F3)", async () => {
    const p = await warm(pool({ size: 1, orgWorkMs: 100, orgWindowMs: 60_000 }));
    const first = job(slowTexts(300), 600, "org-a");
    const second = { ...needle("org-a"), budget: first.budget };
    const one = p.match(first);
    await sleep(250);
    // Same call (same budget): accepted. A new call from the same organization: refused.
    const two = p.match(second);
    await expect(p.match(needle("org-a"))).rejects.toBeInstanceOf(GrepQuotaError);
    expect((await two).matches).toHaveLength(1);
    expect((await one).stopped).toBe(true);
  });

  it("sizes itself to the CPUs: one left for the event loop, 1 to 4 workers", () => {
    expect([1, 2, 3, 4, 5, 8, 64].map((n) => poolSize(n))).toEqual([1, 1, 2, 3, 4, 4, 4]);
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
    expect(value).toMatchObject({ stopped: true, busy: false });
    expect(ms).toBeLessThan(500 + 200);
    expect(stall).toBeLessThan(MAX_STALL_MS);
  });

  it("shares one budget of matching time across six libraries", async () => {
    const service = createSearchService({
      client: stubClient(() => slowRows(300)),
      embedderFor: () => {
        throw new Error("unused");
      },
      limits: { regexTimeoutMs: 500 },
      // More workers than one call may use: a call's libraries run one at a time.
      lineMatcher: await warm(pool({ size: 2 })),
    });
    const libraries = Array.from({ length: 6 }, (_, i) => ({ id: `lib-${i}` }));
    const { value, stall, ms } = await maxStall(() =>
      grepLibraries(service, libraries, "[a-j]{1,1000}[0-9!]$", { organization: "org-a" }),
    );
    expect(value).toHaveLength(6);
    for (const s of value) expect("value" in s && s.value.stopped).toBe(true);
    expect(ms).toBeLessThan(500 + 200);
    expect(stall).toBeLessThan(MAX_STALL_MS);
  });

  it("passes the organization and one budget per call to the pool", async () => {
    const seen: MatchLinesInput[] = [];
    const recorder: LineMatcherPool = {
      size: 1,
      started: 0,
      close: async () => undefined,
      match: async (input) => {
        seen.push(input);
        return { matches: [], more: false, stopped: false, busy: false, clippedLines: 0 };
      },
    };
    const service = createSearchService({
      client: stubClient(() => slowRows(1)),
      embedderFor: () => {
        throw new Error("unused");
      },
      lineMatcher: recorder,
    });
    const libraries = [{ id: "lib-1" }, { id: "lib-2" }];
    await grepLibraries(service, libraries, "x", { organization: "org-42" });
    await grepLibraries(service, libraries, "x", { organization: "org-42" });
    await service.grep("lib-1", "x");
    expect(seen.map((s) => s.organization)).toEqual([
      "org-42",
      "org-42",
      "org-42",
      "org-42",
      UNATTRIBUTED_ORGANIZATION,
    ]);
    expect(seen[0]!.budget).toBe(seen[1]!.budget);
    expect(seen[2]!.budget).not.toBe(seen[0]!.budget);
    expect(seen[4]!.budget.remainingMs).toBe(1500);
  });
});
