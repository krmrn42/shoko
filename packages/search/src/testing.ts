/**
 * An in-memory stand-in for the turbopuffer API subset Shoko uses, for unit tests and
 * offline development. It enforces the schema rules that bit the research spike (a
 * `Glob` needs `glob: true`, `Eq`/range filters need `filterable`, `Regex` needs
 * `regex: true`, vectors in `Sum` are rejected) so schema mistakes fail in unit tests,
 * and it mimics write ordering (`delete_by_filter` before upserts), RRF multi-queries and
 * 404 for missing namespaces. It is not a performance or ranking model of turbopuffer.
 */
import type { AttributeSchemaConfig } from "@turbopuffer/turbopuffer";
import { globToRegExp } from "./regex";
import type {
  Filter,
  MultiQueryParams,
  QueryParams,
  Row,
  TpufClient,
  TpufNamespace,
  WriteParams,
} from "./turbopuffer";

export class FakeTurbopufferError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(`${status} ${message}`);
    this.name = "FakeTurbopufferError";
  }
}

type Doc = Record<string, unknown> & { id: string | number };

interface MemNamespace {
  rows: Map<string, Doc>;
  schema: Record<string, AttributeSchemaConfig>;
}

export interface MemoryTurbopuffer extends TpufClient {
  readonly store: Map<string, MemNamespace>;
  /** Every call, for assertions on request shapes. */
  readonly calls: Array<{ op: string; namespace: string; params: unknown }>;
  /** Make the next calls on `op` throw (e.g. a 500) to test error paths. */
  failNext(op: "write" | "query" | "multiQuery", error: Error): void;
}

function isFilterable(cfg: AttributeSchemaConfig | undefined, name: string): boolean {
  if (name === "id") return true;
  if (!cfg) return true; // inferred plain attributes are filterable
  if (cfg.filterable !== undefined) return cfg.filterable;
  return !(cfg.glob || cfg.regex || cfg.full_text_search);
}

function tokens(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
}

function rustRegexToJs(pattern: string): RegExp {
  let p = pattern;
  let flags = "u";
  for (let m = /^\(\?([a-z]+)\)/.exec(p); m; m = /^\(\?([a-z]+)\)/.exec(p)) {
    for (const f of m[1]!) if (!flags.includes(f) && "ims".includes(f)) flags += f;
    p = p.slice(m[0].length);
  }
  if (/\(\?<?[=!]/.test(p)) throw new FakeTurbopufferError(400, "look-around is not supported");
  // Rust's `\x{263a}` is JavaScript's `\u{263a}` (u-mode).
  p = p.replace(/\\x\{([0-9A-Fa-f]{1,8})\}/g, "\\u{$1}");
  try {
    return new RegExp(p, flags);
  } catch (error) {
    throw new FakeTurbopufferError(400, `invalid regex: ${(error as Error).message}`);
  }
}

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  return (a as number | string) < (b as number | string) ? -1 : 1;
}

function evalFilter(ns: MemNamespace, f: Filter, row: Doc): boolean {
  const [a, op, v] = f as [string, string, unknown];
  if (a === "And") return (op as unknown as Filter[]).every((x) => evalFilter(ns, x, row));
  if (a === "Or") return (op as unknown as Filter[]).some((x) => evalFilter(ns, x, row));
  if (a === "Not") return !evalFilter(ns, op as unknown as Filter, row);
  const cfg = ns.schema[a];
  const value = row[a];
  switch (op) {
    case "Glob":
    case "IGlob":
    case "NotGlob":
    case "NotIGlob": {
      if (!cfg?.glob) throw new FakeTurbopufferError(400, `attribute ${a} is not glob-enabled`);
      const hit =
        typeof value === "string" && globToRegExp(v as string, op.includes("I")).test(value);
      return op.startsWith("Not") ? !hit : hit;
    }
    case "Regex":
      if (!cfg?.regex) throw new FakeTurbopufferError(400, `attribute ${a} is not regex-enabled`);
      return typeof value === "string" && rustRegexToJs(v as string).test(value);
    default:
      break;
  }
  if (!isFilterable(cfg, a)) throw new FakeTurbopufferError(400, `attribute ${a} isn't filterable`);
  switch (op) {
    case "Eq":
      return value === v || (v === null && value === undefined);
    case "NotEq":
      return value !== v;
    case "In":
      return (v as unknown[]).includes(value);
    case "NotIn":
      return !(v as unknown[]).includes(value);
    case "Lt":
      return compare(value, v) < 0;
    case "Lte":
      return compare(value, v) <= 0;
    case "Gt":
      return compare(value, v) > 0;
    case "Gte":
      return compare(value, v) >= 0;
    default:
      throw new FakeTurbopufferError(400, `fake does not support filter ${op}`);
  }
}

function cosineDistance(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return 1 - dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

function limitOf(limit: QueryParams["limit"], topK?: number): number {
  if (typeof limit === "number") return limit;
  if (limit && typeof limit === "object") return limit.total;
  return topK ?? 10;
}

function project(row: Doc, include: QueryParams["include_attributes"]): Row {
  const out: Record<string, unknown> = { id: row.id };
  if (include === true) {
    for (const [k, v] of Object.entries(row)) if (k !== "vector") out[k] = v;
  } else if (Array.isArray(include)) {
    for (const k of include) if (row[k] !== undefined) out[k] = row[k];
  }
  return out as Row;
}

function runQuery(
  ns: MemNamespace,
  q: QueryParams,
): { rows?: Row[]; aggregations?: Record<string, unknown> } {
  let rows = [...ns.rows.values()];
  if (q.filters) rows = rows.filter((r) => evalFilter(ns, q.filters!, r));
  if (q.aggregate_by) {
    const aggregations: Record<string, unknown> = {};
    for (const [label, agg] of Object.entries(q.aggregate_by)) {
      if ((agg as unknown[])[0] !== "Count")
        throw new FakeTurbopufferError(400, "unsupported aggregate");
      aggregations[label] = rows.length;
    }
    return { aggregations };
  }
  const rank = q.rank_by as unknown[] | undefined;
  if (!rank) throw new FakeTurbopufferError(400, "fake requires rank_by");
  const limit = limitOf(q.limit, q.top_k);
  let scored: Array<{ row: Doc; extra: Record<string, number> }>;
  if (rank[1] === "BM25") {
    const attr = rank[0] as string;
    if (!ns.schema[attr]?.full_text_search)
      throw new FakeTurbopufferError(400, `attribute ${attr} has no full-text index`);
    const terms = [...new Set(tokens(rank[2] as string))];
    const all = [...ns.rows.values()];
    const df = new Map(
      terms.map((t) => [t, all.filter((r) => tokens(String(r[attr] ?? "")).includes(t)).length]),
    );
    scored = rows
      .map((row) => {
        const toks = tokens(String(row[attr] ?? ""));
        let score = 0;
        for (const t of terms) {
          const tf = toks.filter((x) => x === t).length;
          if (tf === 0) continue;
          const d = df.get(t)!;
          score += (tf / (tf + 1.2)) * Math.log(1 + (all.length - d + 0.5) / (d + 0.5));
        }
        return { row, extra: { $dist: score } };
      })
      .filter((s) => s.extra.$dist! > 0)
      .sort((x, y) => y.extra.$dist! - x.extra.$dist!);
  } else if (rank[1] === "ANN") {
    const attr = rank[0] as string;
    const qv = rank[2] as number[];
    scored = rows
      .filter((row) => Array.isArray(row[attr]))
      .map((row) => ({ row, extra: { $dist: cosineDistance(row[attr] as number[], qv) } }))
      .sort((x, y) => x.extra.$dist! - y.extra.$dist!);
  } else if (rank[0] === "Sum" || rank[0] === "Max") {
    if (JSON.stringify(rank).includes('"ANN"'))
      throw new FakeTurbopufferError(400, "vector queries cannot be used in Sum aggregations");
    throw new FakeTurbopufferError(400, "fake does not support Sum/Max");
  } else {
    const keys = (Array.isArray(rank[0]) ? rank : [rank]) as Array<[string, "asc" | "desc"]>;
    for (const [attr] of keys) {
      if (!isFilterable(ns.schema[attr], attr))
        throw new FakeTurbopufferError(
          400,
          `attribute ${attr} isn't filterable, cannot order by it`,
        );
    }
    scored = rows
      .map((row) => ({ row, extra: {} }))
      .sort((x, y) => {
        for (const [attr, dir] of keys) {
          const c = compare(x.row[attr], y.row[attr]);
          if (c !== 0) return dir === "desc" ? -c : c;
        }
        return 0;
      });
  }
  return {
    rows: scored
      .slice(0, limit)
      .map((s) => ({ ...project(s.row, q.include_attributes), ...s.extra })),
  };
}

export function createMemoryTurbopuffer(): MemoryTurbopuffer {
  const store = new Map<string, MemNamespace>();
  const calls: MemoryTurbopuffer["calls"] = [];
  const failures = new Map<string, Error[]>();
  const maybeFail = (op: string) => {
    const queue = failures.get(op);
    const next = queue?.shift();
    if (next) throw next;
  };
  const existing = (name: string) => {
    const ns = store.get(name);
    if (!ns) throw new FakeTurbopufferError(404, `namespace ${name} not found`);
    return ns;
  };

  const namespace = (name: string): TpufNamespace => ({
    async write(params: WriteParams) {
      calls.push({ op: "write", namespace: name, params: structuredClone(params) });
      maybeFail("write");
      let ns = store.get(name);
      const creates = (params.upsert_rows?.length ?? 0) > 0;
      if (!ns && !creates) throw new FakeTurbopufferError(404, `namespace ${name} not found`);
      ns ??= { rows: new Map(), schema: {} };
      for (const [k, v] of Object.entries(params.schema ?? {})) {
        const cfg = (typeof v === "string" ? { type: v } : v) as AttributeSchemaConfig;
        const prior = ns.schema[k];
        if (prior && prior.type !== cfg.type)
          throw new FakeTurbopufferError(400, `cannot change type of ${k}`);
        ns.schema[k] = { ...cfg };
      }
      let deleted = 0;
      if (params.delete_by_filter) {
        for (const [id, row] of ns.rows) {
          if (evalFilter(ns, params.delete_by_filter, row)) {
            ns.rows.delete(id);
            deleted++;
          }
        }
      }
      for (const id of params.deletes ?? []) if (ns.rows.delete(String(id))) deleted++;
      const seen = new Set<string>();
      let bytes = 0;
      for (const row of params.upsert_rows ?? []) {
        const id = String(row.id);
        if (seen.has(id)) throw new FakeTurbopufferError(400, `duplicate id ${id} in one request`);
        seen.add(id);
        if (Buffer.byteLength(id) > 64)
          throw new FakeTurbopufferError(400, "id longer than 64 bytes");
        for (const [k, v] of Object.entries(row)) {
          const cfg = ns.schema[k];
          if (typeof v === "string" && isFilterable(cfg, k) && Buffer.byteLength(v) > 4096)
            throw new FakeTurbopufferError(400, `filterable attribute ${k} longer than 4 KiB`);
          const dims = /^\[(\d+)\]f(16|32)$/.exec(cfg?.type ?? "");
          if (dims && (!Array.isArray(v) || v.length !== Number(dims[1])))
            throw new FakeTurbopufferError(400, `vector ${k} must have ${dims[1]} dimensions`);
          bytes +=
            typeof v === "string" ? Buffer.byteLength(v) : Array.isArray(v) ? v.length * 4 : 8;
        }
        ns.rows.set(id, { ...row, id } as Doc);
      }
      store.set(name, ns);
      return {
        rows_affected: deleted + seen.size,
        rows_deleted: deleted,
        rows_upserted: seen.size,
        billing: { billable_logical_bytes_written: bytes },
      };
    },
    async query(params: QueryParams) {
      calls.push({ op: "query", namespace: name, params: structuredClone(params) });
      maybeFail("query");
      return runQuery(existing(name), params);
    },
    async multiQuery(params: MultiQueryParams) {
      calls.push({ op: "multiQuery", namespace: name, params: structuredClone(params) });
      maybeFail("multiQuery");
      const ns = existing(name);
      const results = params.queries.map((q) => runQuery(ns, q as QueryParams));
      if (!params.rerank_by) return { results };
      if (params.queries.length < 2) throw new FakeTurbopufferError(400, "RRF needs >= 2 queries");
      const fused = new Map<string, { row: Row; score: number }>();
      for (const r of results) {
        (r.rows ?? []).forEach((row, i) => {
          const id = String(row.id);
          const { $dist: _d, ...rest } = row as Row & { $dist?: number };
          const entry = fused.get(id) ?? { row: rest as Row, score: 0 };
          entry.score += 1 / (60 + i + 1);
          fused.set(id, entry);
        });
      }
      const rows = [...fused.values()]
        .sort((a, b) => b.score - a.score)
        .slice(0, limitOf(params.limit as QueryParams["limit"]))
        .map((e) => ({ ...e.row, $dist: e.score }));
      return { results: [{ rows }] };
    },
    async metadata() {
      const ns = existing(name);
      let bytes = 0;
      for (const row of ns.rows.values()) bytes += Buffer.byteLength(JSON.stringify(row));
      return { approx_row_count: ns.rows.size, approx_logical_bytes: bytes };
    },
    async deleteAll() {
      existing(name);
      store.delete(name);
      return { status: "OK" };
    },
  });

  return {
    store,
    calls,
    namespace,
    async *namespaces({ prefix }: { prefix?: string } = {}) {
      for (const id of [...store.keys()].sort()) {
        if (!prefix || id.startsWith(prefix)) yield { id };
      }
    },
    failNext(op, error) {
      const queue = failures.get(op) ?? [];
      queue.push(error);
      failures.set(op, queue);
    },
  };
}
