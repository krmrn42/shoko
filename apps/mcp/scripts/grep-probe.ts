/**
 * Checks grep's worker pool in a built bundle or image (security review N4): bundle this
 * next to `line-matcher-worker.mjs` and run it there. It greps an in-memory library
 * through the real search service, once with a normal pattern and once with a slow one
 * that must stop at the time budget, and prints wall time and the event loop's longest
 * stall. Exits non-zero on failure.
 *
 *   node ../../scripts/bundle.mjs scripts/grep-probe.ts dist/grep-probe.mjs
 *   node dist/grep-probe.mjs
 *   docker run --rm -v "$PWD/dist/grep-probe.mjs:/app/grep-probe.mjs:ro" shoko-mcp node grep-probe.mjs
 */
import {
  createFakeEmbedder,
  createLibraryIndex,
  createSearchService,
  grepLibraries,
} from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";

const tp = createMemoryTurbopuffer();
const index = createLibraryIndex({ client: tp, embedder: createFakeEmbedder() });
const libraries = Array.from({ length: 6 }, (_, i) => ({ id: `probe-${i}` }));
for (const lib of libraries) {
  await index.upsertDocuments(lib.id, [
    { sourceId: "a", path: "a.md", content: "hello world\nTODO: probe\n" },
    // Lines on which RE2 is slow for the pattern below (about 50 ms each). Each chunk
    // starts with a match, so the in-memory index's JavaScript filter stays cheap.
    { sourceId: "b", path: "b.md", content: `a1\n${"a".repeat(1995)}\n`.repeat(40) },
  ]);
}
const search = createSearchService({
  client: tp,
  embedderFor: () => createFakeEmbedder(),
  limits: { regexTimeoutMs: 1500 },
});

async function measure(pattern: string) {
  let last = performance.now();
  let stall = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    stall = Math.max(stall, now - last);
    last = now;
  }, 1);
  const started = performance.now();
  // A fixed organization key: the probe runs outside any tool call.
  const settled = await grepLibraries(search, libraries, pattern, { organization: "grep-probe" });
  stall = Math.max(stall, performance.now() - last);
  clearInterval(timer);
  const results = settled.map((s) =>
    "error" in s ? String(s.error) : { matches: s.value.matches.length, stopped: s.value.stopped },
  );
  return {
    pattern,
    wallMs: Math.round(performance.now() - started),
    maxStallMs: Math.round(stall),
    results,
  };
}

const quick = await measure("^TODO");
console.log(JSON.stringify(quick));
// Six libraries, one 1.5 s budget of matching time for the call: all must stop by then
// (the pool is otherwise idle, so matching time is wall time here).
const slow = await measure("[a-j]{1,1000}[0-9!]$");
console.log(JSON.stringify(slow));
const ok =
  quick.results.every((r) => typeof r === "object" && r.matches === 1 && !r.stopped) &&
  slow.results.every((r) => typeof r === "object" && r.stopped) &&
  slow.wallMs < 1500 + 300 &&
  slow.maxStallMs < 100;
console.log(ok ? "grep probe OK" : "grep probe FAILED");
process.exit(ok ? 0 : 1);
