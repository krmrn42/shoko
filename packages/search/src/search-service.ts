/**
 * Read-side operations behind the MCP tools (D3, D12): glob, grep, search, read, stats.
 *
 * Every function takes a library id that the caller has ALREADY authorised through
 * @shoko/access (D16). Nothing here checks access; nothing here accepts a namespace.
 * Results are plain typed values; formatting for agents lives in @shoko/mcp-tools.
 */
import type { Embedder } from "./embedder";
import type { EmbeddingSpec } from "./embedders";
import { SearchError, SearchUnavailableError } from "./errors";
import {
  createGrepBudget,
  sharedLineMatcherPool,
  type GrepBudget,
  type LineMatcherPool,
} from "./line-matcher";
import { namespaceForLibrary, PRODUCTION_NAMESPACE_PREFIX } from "./namespace";
import { compileGrepPattern, PatternError } from "./regex";
import {
  isBadRequest,
  isNotFound,
  type Filter,
  type QueryParams,
  type Row,
  type TpufClient,
} from "./turbopuffer";

export interface SearchLimits {
  /** Max paths per glob page. */
  globMax: number;
  /** Max matching lines grep returns. */
  grepMaxMatches: number;
  /** Max chunks grep fetches and scans per library. */
  grepMaxChunks: number;
  grepMaxContext: number;
  searchMax: number;
  /** Max lines and characters one read returns. */
  readMaxLines: number;
  readMaxChars: number;
  /** Lines longer than this are clipped in grep, search and read output. */
  lineChars: number;
  queryTimeoutMs: number;
  /**
   * Budget for app-side regex evaluation of one grep call, shared by all its libraries
   * (`grepLibraries`): worker time actually spent matching, not time spent waiting for a
   * worker (that is capped by the pool, line-matcher.ts). Matching stops there and returns
   * what it found (N4, F3).
   */
  regexTimeoutMs: number;
  /**
   * grep matches only the first this-many characters of a longer line (N4). The chunker
   * already cuts lines at 2,000 characters, so this only guards against other content.
   */
  grepLineChars: number;
}

export const DEFAULT_LIMITS: SearchLimits = {
  globMax: 1000,
  grepMaxMatches: 500,
  grepMaxChunks: 300,
  grepMaxContext: 10,
  searchMax: 50,
  readMaxLines: 2000,
  readMaxChars: 60_000,
  lineChars: 500,
  queryTimeoutMs: 15_000,
  regexTimeoutMs: 1500,
  grepLineChars: 2000,
};

export interface GlobEntry {
  path: string;
  title: string | null;
  url: string | null;
  lineCount: number;
}

export interface GlobResult {
  entries: GlobEntry[];
  /** Pass back as `cursor` for the next page; null when this was the last page. */
  nextCursor: string | null;
}

export interface NumberedLine {
  line: number;
  text: string;
}

export interface GrepMatch {
  path: string;
  line: number;
  text: string;
  before: NumberedLine[];
  after: NumberedLine[];
}

export interface GrepResult {
  matches: GrepMatch[];
  /** More matches exist than were returned (or not every candidate chunk was scanned). */
  truncated: boolean;
  /**
   * Not every candidate line was checked; matches are those found before matching
   * stopped: the call's time budget ran out, or (`busy`) it waited too long for a worker.
   */
  stopped: boolean;
  /** With `stopped`: the matching pool was busy, not the time budget used up. */
  busy: boolean;
  /** Lines longer than `grepLineChars` that were matched only in their first part. */
  clippedLines: number;
}

export interface GrepOptions {
  glob?: string;
  ignoreCase?: boolean;
  limit?: number;
  context?: number;
  /** Time budget of the whole grep call; a fresh `regexTimeoutMs` budget when absent. */
  budget?: GrepBudget;
  /**
   * The organization the grep runs for, from the authenticated principal (never from tool
   * input): the matching pool queues fairly between organizations and limits each one's
   * matching time. Scripts and tests may leave it out (`UNATTRIBUTED_ORGANIZATION`).
   */
  organization?: string;
}

/** Organization key for grep calls made outside a tool call (scripts, tests). */
export const UNATTRIBUTED_ORGANIZATION = "unattributed";

export type SearchMode = "keyword" | "semantic" | "hybrid";

export interface SearchHit {
  path: string;
  title: string | null;
  url: string | null;
  startLine: number;
  endLine: number;
  /** Higher is better. Keyword: BM25; semantic: 1 - cosine distance; hybrid: RRF sum. */
  score: number;
  snippet: NumberedLine[];
}

export interface ReadResult {
  path: string;
  title: string | null;
  url: string | null;
  /** Lines in the whole document. */
  lineCount: number;
  /** First and last line returned (endLine < startLine when nothing was returned). */
  startLine: number;
  endLine: number;
  lines: string[];
  /** Set when the requested range was cut short; continue from `nextLine`. */
  nextLine: number | null;
}

export interface LibraryStats {
  documents: number;
  /** Approximate; lags writes by the indexing delay (research 1.1). */
  approxChunks: number;
  approxBytes: number;
}

export interface SearchServiceOptions {
  client: TpufClient;
  /** Namespace prefix of this environment (I5). Default: production's `lib_`. */
  namespacePrefix?: string;
  /** Embedder matching a library's recorded provider; throws SearchUnavailableError. */
  embedderFor: (spec: EmbeddingSpec) => Embedder;
  limits?: Partial<SearchLimits>;
  /** Worker pool for grep's line matching. Default: the process-wide pool. */
  lineMatcher?: LineMatcherPool;
}

type R = Row & Record<string, unknown>;
const READ_CHUNK_LIMIT = 400;
const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" ? v : 0);
const clampInt = (v: number | undefined, lo: number, hi: number, dflt: number) =>
  Math.max(lo, Math.min(hi, Math.floor(v ?? dflt)));

/** Clip a long line to `max` characters, keeping `column` in view. */
export function clipLine(text: string, max: number, column = 0): string {
  if (text.length <= max) return text;
  const start = Math.max(0, Math.min(column - Math.floor(max / 4), text.length - max));
  const body = text.slice(start, start + max);
  return `${start > 0 ? "…" : ""}${body}${start + max < text.length ? "…" : ""}`;
}

/** Lines of a chunk (no terminators), keeping a final partial line. */
function chunkLines(content: string): string[] {
  if (content.length === 0) return [];
  const lines = content.split("\n");
  if (content.endsWith("\n")) lines.pop();
  return lines;
}

const queryTerms = (q: string) =>
  [...new Set(q.toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? [])].slice(0, 32);

/** A few lines of a chunk around the line that mentions most query terms. */
export function pickSnippet(
  content: string,
  startLine: number,
  query: string,
  lineChars: number,
  size = 4,
): NumberedLine[] {
  const lines = chunkLines(content);
  if (lines.length === 0) return [];
  const terms = queryTerms(query);
  let best = -1;
  let bestHits = 0;
  lines.forEach((line, i) => {
    const lower = line.toLowerCase();
    const hits = terms.reduce((n, t) => n + (lower.includes(t) ? 1 : 0), 0);
    if (hits > bestHits) {
      bestHits = hits;
      best = i;
    }
  });
  let from = best === -1 ? lines.findIndex((l) => l.trim() !== "") : Math.max(0, best - 1);
  if (from === -1) from = 0;
  while (from < best && lines[from]!.trim() === "") from++;
  return lines.slice(from, from + size).map((text, i) => ({
    line: startLine + from + i,
    text: clipLine(text, lineChars),
  }));
}

export interface SearchService {
  readonly limits: SearchLimits;
  embedderFor(spec: EmbeddingSpec): Embedder;
  glob(
    libraryId: string,
    pattern: string,
    options?: { limit?: number; cursor?: string | null; ignoreCase?: boolean },
  ): Promise<GlobResult>;
  grep(libraryId: string, pattern: string, options?: GrepOptions): Promise<GrepResult>;
  search(
    libraryId: string,
    query: string,
    options: {
      mode: SearchMode;
      glob?: string;
      limit?: number;
      /** Query embedding (semantic/hybrid). Computed from `embedding` when absent. */
      queryVector?: number[];
      embedding?: EmbeddingSpec;
    },
  ): Promise<SearchHit[]>;
  read(
    libraryId: string,
    path: string,
    options?: { startLine?: number; endLine?: number; maxLines?: number },
  ): Promise<ReadResult | null>;
  stats(libraryId: string): Promise<LibraryStats>;
}

export function createSearchService(options: SearchServiceOptions): SearchService {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const { client } = options;
  const reqOpts = { timeout: limits.queryTimeoutMs };
  const prefix = options.namespacePrefix ?? PRODUCTION_NAMESPACE_PREFIX;
  const ns = (libraryId: string) => client.namespace(namespaceForLibrary(libraryId, prefix));

  /** Query, treating a missing namespace (library never indexed) as no rows. */
  async function query(libraryId: string, params: QueryParams): Promise<R[]> {
    try {
      const res = await ns(libraryId).query(params, reqOpts);
      return (res.rows ?? []) as R[];
    } catch (error) {
      if (isNotFound(error)) return [];
      throw error;
    }
  }

  const globFilter = (glob: string | undefined, ignoreCase = false): Filter[] =>
    glob ? [["path", ignoreCase ? "IGlob" : "Glob", glob]] : [];

  const and = (filters: Filter[]): Filter | undefined =>
    filters.length === 0 ? undefined : filters.length === 1 ? filters[0] : ["And", filters];

  return {
    limits,
    embedderFor: options.embedderFor,

    async glob(libraryId, pattern, opts = {}) {
      const limit = clampInt(opts.limit, 1, limits.globMax, 100);
      const filters: Filter[] = [["chunk", "Eq", 0], ...globFilter(pattern, opts.ignoreCase)];
      if (opts.cursor) filters.push(["path", "Gt", opts.cursor]);
      const rows = await query(libraryId, {
        filters: and(filters),
        rank_by: ["path", "asc"],
        limit: limit + 1,
        include_attributes: ["path", "title", "url", "line_count"],
      });
      const entries = rows.slice(0, limit).map((r) => ({
        path: String(r.path),
        title: str(r.title),
        url: str(r.url),
        lineCount: num(r.line_count),
      }));
      return {
        entries,
        nextCursor: rows.length > limit ? entries[entries.length - 1]!.path : null,
      };
    },

    async grep(libraryId, pattern, opts = {}) {
      const compiled = compileGrepPattern(pattern, { ignoreCase: opts.ignoreCase });
      const limit = clampInt(opts.limit, 1, limits.grepMaxMatches, 50);
      const context = clampInt(opts.context, 0, limits.grepMaxContext, 0);
      let rows: R[];
      try {
        rows = await query(libraryId, {
          filters: and([["content", "Regex", compiled.remote], ...globFilter(opts.glob)]),
          rank_by: [
            ["path", "asc"],
            ["chunk", "asc"],
          ],
          limit: limits.grepMaxChunks + 1,
          include_attributes: ["doc_id", "path", "chunk", "start_line", "content"],
        });
      } catch (error) {
        if (isBadRequest(error)) {
          throw new PatternError(
            `The search index rejected the pattern: ${(error as Error).message.replace(/\b[a-z][a-z0-9_-]*lib_[A-Za-z0-9-]+/g, "")}`,
          );
        }
        throw error;
      }
      const moreChunks = rows.length > limits.grepMaxChunks;
      rows = rows.slice(0, limits.grepMaxChunks);
      const budget = opts.budget ?? createGrepBudget(limits.regexTimeoutMs);
      const found = await (options.lineMatcher ?? sharedLineMatcherPool()).match({
        texts: rows.map((r) => String(r.content ?? "")),
        source: compiled.source,
        flags: compiled.flags,
        // Pieces of one very long line can match separately; leave room to dedupe.
        maxMatches: limit * 2 + 10,
        maxLineChars: limits.grepLineChars,
        budget,
        organization: opts.organization ?? UNATTRIBUTED_ORGANIZATION,
      });

      // doc_id -> line number -> text, from every chunk we hold (neighbours added below).
      const docs = new Map<string, { path: string; chunks: Map<number, R> }>();
      for (const r of rows) {
        const id = String(r.doc_id);
        const d = docs.get(id) ?? { path: String(r.path), chunks: new Map() };
        d.chunks.set(num(r.chunk), r);
        docs.set(id, d);
      }

      const seen = new Set<string>();
      const hits: Array<{ doc: string; line: number; column: number }> = [];
      let more = found.more || moreChunks;
      for (const m of found.matches) {
        const r = rows[m.text]!;
        const line = num(r.start_line) + m.line;
        const key = `${String(r.doc_id)}\u0000${line}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (hits.length >= limit) {
          more = true;
          break;
        }
        hits.push({ doc: String(r.doc_id), line, column: m.column });
      }

      if (context > 0 && hits.length > 0) {
        // Fetch the neighbouring chunks that context lines spill into.
        const wanted = new Map<string, Set<number>>();
        for (const h of hits) {
          const d = docs.get(h.doc)!;
          for (const [idx, r] of d.chunks) {
            const start = num(r.start_line);
            const end = start + chunkLines(String(r.content ?? "")).length - 1;
            if (h.line < start || h.line > end) continue;
            const need = wanted.get(h.doc) ?? new Set<number>();
            if (h.line - context < start && idx > 0 && !d.chunks.has(idx - 1)) need.add(idx - 1);
            if (h.line + context > end && !d.chunks.has(idx + 1)) need.add(idx + 1);
            wanted.set(h.doc, need);
          }
        }
        const pairs: Filter[] = [];
        for (const [doc, idxs] of wanted)
          for (const idx of idxs)
            pairs.push([
              "And",
              [
                ["doc_id", "Eq", doc],
                ["chunk", "Eq", idx],
              ],
            ]);
        if (pairs.length > 0) {
          const extra = await query(libraryId, {
            filters: pairs.length === 1 ? pairs[0]! : ["Or", pairs.slice(0, 200)],
            rank_by: ["chunk", "asc"],
            limit: Math.min(pairs.length, 200),
            include_attributes: ["doc_id", "chunk", "start_line", "content"],
          });
          for (const r of extra) docs.get(String(r.doc_id))?.chunks.set(num(r.chunk), r);
        }
      }

      const lineMaps = new Map<string, Map<number, string>>();
      const linesOf = (doc: string) => {
        let map = lineMaps.get(doc);
        if (map) return map;
        map = new Map();
        const d = docs.get(doc)!;
        for (const idx of [...d.chunks.keys()].sort((a, b) => a - b)) {
          const r = d.chunks.get(idx)!;
          chunkLines(String(r.content ?? "")).forEach((text, i) => {
            const n = num(r.start_line) + i;
            // Pieces of one long line share its number; join them.
            map!.set(n, (map!.get(n) ?? "") + text);
          });
        }
        lineMaps.set(doc, map);
        return map;
      };

      const matches = hits.map((h) => {
        const lines = linesOf(h.doc);
        const around = (from: number, to: number) => {
          const out: NumberedLine[] = [];
          for (let n = from; n <= to; n++) {
            const text = lines.get(n);
            if (text !== undefined) out.push({ line: n, text: clipLine(text, limits.lineChars) });
          }
          return out;
        };
        return {
          path: docs.get(h.doc)!.path,
          line: h.line,
          text: clipLine(lines.get(h.line) ?? "", limits.lineChars, h.column),
          before: context ? around(h.line - context, h.line - 1) : [],
          after: context ? around(h.line + 1, h.line + context) : [],
        };
      });
      return {
        matches,
        truncated: more,
        stopped: found.stopped,
        busy: found.busy,
        clippedLines: found.clippedLines,
      };
    },

    async search(libraryId, text, opts) {
      const limit = clampInt(opts.limit, 1, limits.searchMax, 10);
      const filters = and(globFilter(opts.glob));
      const include = ["path", "title", "url", "start_line", "end_line", "content"];
      const keyword: QueryParams = {
        rank_by: ["content", "BM25", text],
        ...(filters ? { filters } : {}),
        limit,
        include_attributes: include,
      };
      let vector = opts.queryVector;
      if (opts.mode !== "keyword" && !vector) {
        if (!opts.embedding) throw new SearchUnavailableError("Semantic search needs an embedder.");
        [vector] = await options.embedderFor(opts.embedding).embed([text], "query");
      }
      const semantic = (n: number): QueryParams => ({
        rank_by: ["vector", "ANN", vector!],
        ...(filters ? { filters } : {}),
        limit: n,
        include_attributes: include,
      });

      let rows: R[];
      if (opts.mode === "keyword") rows = await query(libraryId, keyword);
      else if (opts.mode === "semantic") rows = await query(libraryId, semantic(limit));
      else {
        const depth = Math.max(limit * 2, 20);
        try {
          const res = await ns(libraryId).multiQuery(
            {
              queries: [{ ...keyword, limit: depth }, semantic(depth)],
              rerank_by: ["RRF"],
              limit,
            },
            reqOpts,
          );
          rows = (res.results[0]?.rows ?? []) as R[];
        } catch (error) {
          if (!isNotFound(error)) throw error;
          rows = [];
        }
      }
      return rows.map((r) => {
        // turbopuffer reports every score in `$dist`: BM25 score and RRF score (higher is
        // better) or cosine distance (lower is better). Verified live, research 1.5.
        const dist = num(r.$dist);
        const score = opts.mode === "semantic" ? 1 - dist : dist;
        return {
          path: String(r.path),
          title: str(r.title),
          url: str(r.url),
          startLine: num(r.start_line),
          endLine: num(r.end_line),
          score,
          snippet: pickSnippet(String(r.content ?? ""), num(r.start_line), text, 200),
        };
      });
    },

    async read(libraryId, path, opts = {}) {
      const startLine = Math.max(1, Math.floor(opts.startLine ?? 1));
      const maxLines = clampInt(opts.maxLines, 1, limits.readMaxLines, limits.readMaxLines);
      const requestedEnd = opts.endLine !== undefined ? Math.floor(opts.endLine) : Infinity;
      if (requestedEnd < startLine)
        throw new SearchError(`end_line (${requestedEnd}) is before start_line (${startLine}).`);
      const endLine = Math.min(requestedEnd, startLine + maxLines - 1);
      const rows = await query(libraryId, {
        filters: [
          "And",
          [
            ["path", "Eq", path],
            [
              "Or",
              [
                ["chunk", "Eq", 0],
                [
                  "And",
                  [
                    ["end_line", "Gte", startLine],
                    ["start_line", "Lte", endLine],
                  ],
                ],
              ],
            ],
          ],
        ],
        rank_by: ["chunk", "asc"],
        limit: READ_CHUNK_LIMIT,
        include_attributes: [
          "doc_id",
          "chunk",
          "start_line",
          "end_line",
          "line_count",
          "title",
          "url",
          "content",
        ],
      });
      if (rows.length === 0) return null;
      // A path should be unique per library; if a connector broke that, read one document.
      const docId = String((rows.find((r) => num(r.chunk) === 0) ?? rows[0]!).doc_id);
      const own = rows.filter((r) => String(r.doc_id) === docId);
      const head = own.find((r) => num(r.chunk) === 0) ?? own[0]!;
      const lineCount = num(head.line_count);
      const inRange = own.filter(
        (r) => num(r.end_line) >= startLine && num(r.start_line) <= endLine,
      );

      const lines: string[] = [];
      const first = startLine;
      if (inRange.length > 0) {
        // Chunks partition the document, so consecutive chunks concatenate exactly.
        const text = inRange.map((r) => String(r.content ?? "")).join("");
        const all = chunkLines(text);
        const from = startLine - num(inRange[0]!.start_line);
        let take = endLine - startLine + 1;
        if (rows.length >= READ_CHUNK_LIMIT) {
          // Row limit hit: the last fetched line may be incomplete or the range cut short.
          take = Math.min(take, num(inRange[inRange.length - 1]!.start_line) - startLine);
        }
        lines.push(...all.slice(from, from + Math.max(take, 1)));
      }
      const maxLineChars = limits.lineChars * 4;
      let chars = 0;
      let kept = 0;
      for (const line of lines) {
        chars += Math.min(line.length, maxLineChars) + 1;
        if (kept > 0 && chars > limits.readMaxChars) break;
        kept++;
      }
      const out = lines.slice(0, kept).map((l) => clipLine(l, maxLineChars));
      const last = first + out.length - 1;
      const wantedEnd = Math.min(requestedEnd, lineCount);
      return {
        path,
        title: str(head.title),
        url: str(head.url),
        lineCount,
        startLine: first,
        endLine: last,
        lines: out,
        nextLine: last < wantedEnd ? last + 1 : null,
      };
    },

    async stats(libraryId) {
      try {
        const [count, meta] = await Promise.all([
          ns(libraryId).query(
            { filters: ["chunk", "Eq", 0], aggregate_by: { documents: ["Count"] } },
            reqOpts,
          ),
          ns(libraryId).metadata({}, reqOpts),
        ]);
        return {
          documents: num(count.aggregations?.documents),
          approxChunks: meta.approx_row_count,
          approxBytes: meta.approx_logical_bytes,
        };
      } catch (error) {
        if (isNotFound(error)) return { documents: 0, approxChunks: 0, approxBytes: 0 };
        throw error;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Several libraries at once
// ---------------------------------------------------------------------------

export type Settled<L, T> = { library: L; value: T } | { library: L; error: unknown };

/** Run `fn` for each library with bounded concurrency; failures are returned, not thrown. */
export async function fanOut<L, T>(
  libraries: L[],
  fn: (library: L) => Promise<T>,
  concurrency = 6,
): Promise<Settled<L, T>[]> {
  const out = new Array<Settled<L, T>>(libraries.length);
  let next = 0;
  const work = async () => {
    while (next < libraries.length) {
      const i = next++;
      const library = libraries[i]!;
      try {
        out[i] = { library, value: await fn(library) };
      } catch (error) {
        out[i] = { library, error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, libraries.length) }, work));
  return out;
}

/**
 * grep several libraries with ONE time budget for the whole call (N4): all the libraries
 * together spend at most `regexTimeoutMs` of worker time matching, however many there are.
 * `organization` is required here: this is the tool's path, and the pool's fairness and
 * per-organization limits depend on it.
 */
export async function grepLibraries<L extends { id: string }>(
  service: SearchService,
  libraries: L[],
  pattern: string,
  options: Omit<GrepOptions, "budget" | "organization"> & { organization: string },
): Promise<Settled<L, GrepResult>[]> {
  const budget = createGrepBudget(service.limits.regexTimeoutMs);
  return fanOut(libraries, (library) => service.grep(library.id, pattern, { ...options, budget }));
}

export interface SearchTarget {
  id: string;
  embedding: EmbeddingSpec;
}

export interface MultiSearchResult<L extends SearchTarget> {
  hits: Array<SearchHit & { library: L }>;
  failures: Array<{ library: L; error: unknown }>;
  /**
   * Libraries where hybrid fell back to keyword because embedding the query failed or was
   * refused, each with that error (a `QueryEmbeddingLimitError` says why).
   */
  keywordOnly: Array<{ library: L; error: unknown }>;
}

/**
 * Embeds one query for libraries embedded with `spec`. The MCP server passes its own,
 * which bounds query embeddings per organization and per instance (issue #354).
 */
export type QueryEmbed = (spec: EmbeddingSpec, query: string) => Promise<number[]>;

/**
 * Search several libraries and merge. The query is embedded once per embedding model.
 * Scores from different libraries are not comparable (BM25 statistics differ per
 * namespace), so the merged order is by reciprocal rank: each library's first hit, then
 * each library's second, and so on, ties broken by the raw score.
 */
export async function searchLibraries<L extends SearchTarget>(
  service: SearchService,
  libraries: L[],
  query: string,
  options: { mode: SearchMode; glob?: string; limit?: number; embedQuery?: QueryEmbed },
): Promise<MultiSearchResult<L>> {
  const limit = clampInt(options.limit, 1, service.limits.searchMax, 10);
  const vectors = new Map<string, number[] | Error>();
  const keywordOnly: MultiSearchResult<L>["keywordOnly"] = [];
  const embedQuery: QueryEmbed =
    options.embedQuery ??
    (async (spec, text) => (await service.embedderFor(spec).embed([text], "query"))[0]!);
  const failures: MultiSearchResult<L>["failures"] = [];
  if (options.mode !== "keyword") {
    const specs = new Map(
      libraries.map((l) => [
        `${l.embedding.provider}:${l.embedding.model}:${l.embedding.dimensions}`,
        l.embedding,
      ]),
    );
    await Promise.all(
      [...specs].map(async ([key, spec]) => {
        try {
          vectors.set(key, await embedQuery(spec, query));
        } catch (error) {
          vectors.set(key, error as Error);
        }
      }),
    );
  }
  const settled = await fanOut(libraries, async (library) => {
    let mode = options.mode;
    let queryVector: number[] | undefined;
    if (mode !== "keyword") {
      const e = library.embedding;
      const v = vectors.get(`${e.provider}:${e.model}:${e.dimensions}`);
      if (v instanceof Error) {
        // Hybrid degrades to keyword when the embedding API is unavailable or rate-limited.
        if (mode === "hybrid") {
          keywordOnly.push({ library, error: v });
          mode = "keyword";
        } else throw v;
      } else queryVector = v;
    }
    return service.search(library.id, query, {
      mode,
      limit,
      ...(options.glob ? { glob: options.glob } : {}),
      ...(queryVector ? { queryVector } : {}),
    });
  });
  const ranked: Array<SearchHit & { library: L; rank: number }> = [];
  for (const s of settled) {
    if ("error" in s) failures.push({ library: s.library, error: s.error });
    else s.value.forEach((hit, rank) => ranked.push({ ...hit, library: s.library, rank }));
  }
  ranked.sort((a, b) => a.rank - b.rank || b.score - a.score);
  return {
    hits: ranked.slice(0, limit).map(({ rank: _rank, ...hit }) => hit),
    failures,
    keywordOnly,
  };
}
