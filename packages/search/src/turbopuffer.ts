/**
 * The slice of the turbopuffer SDK Shoko uses, typed narrowly so tests can substitute the
 * in-memory fake from `@shoko/search/testing`. Production passes the real SDK client.
 */
import Turbopuffer, {
  type AttributeSchema,
  type NamespaceMultiQueryParams,
  type NamespaceQueryParams,
  type NamespaceWriteParams,
  type Row,
} from "@turbopuffer/turbopuffer";
import { EMBEDDING_DIMENSIONS } from "@shoko/config";

export type { Row };
export type WriteParams = Omit<NamespaceWriteParams, "namespace">;
export type QueryParams = Omit<NamespaceQueryParams, "namespace">;
export type MultiQueryParams = Omit<NamespaceMultiQueryParams, "namespace">;
export type Filter = NonNullable<QueryParams["filters"]>;

export interface RequestOptions {
  timeout?: number;
  maxRetries?: number;
  signal?: AbortSignal | null;
}

export interface TpufNamespace {
  write(
    params: WriteParams,
    options?: RequestOptions,
  ): Promise<{
    rows_affected?: number;
    rows_deleted?: number;
    rows_upserted?: number;
    billing?: { billable_logical_bytes_written: number };
  }>;
  query(
    params: QueryParams,
    options?: RequestOptions,
  ): Promise<{ rows?: Row[]; aggregations?: { [key: string]: unknown } }>;
  multiQuery(
    params: MultiQueryParams,
    options?: RequestOptions,
  ): Promise<{ results: Array<{ rows?: Row[] }> }>;
  metadata(
    params?: Record<string, never>,
    options?: RequestOptions,
  ): Promise<{ approx_row_count: number; approx_logical_bytes: number }>;
  deleteAll(params?: Record<string, never>, options?: RequestOptions): Promise<unknown>;
}

export interface TpufClient {
  namespace(name: string): TpufNamespace;
  /** Every namespace whose name starts with `prefix` (maintenance only). */
  namespaces?(params: { prefix?: string }): AsyncIterable<{ id: string }>;
}

export interface TurbopufferSettings {
  apiKey: string;
  region: string;
  /** Per-request timeout. Writes of large batches may need more; pass per call. */
  timeoutMs?: number;
}

export function createTurbopufferClient(settings: TurbopufferSettings): TpufClient {
  return new Turbopuffer({
    apiKey: settings.apiKey,
    region: settings.region,
    timeout: settings.timeoutMs ?? 30_000,
    maxRetries: 2,
  });
}

/** True for a 404 from turbopuffer (namespace does not exist yet, or was deleted). */
export function isNotFound(error: unknown): boolean {
  return (error as { status?: unknown } | null)?.status === 404;
}

/** True for a 400 from turbopuffer (bad filter, regex the engine rejects, ...). */
export function isBadRequest(error: unknown): boolean {
  return (error as { status?: unknown } | null)?.status === 400;
}

/**
 * D12 chunk row schema. Traps from research 1.2: `glob`/`regex`/`full_text_search` turn
 * `filterable` off unless it is set explicitly, so `path` re-enables it (read uses
 * `path Eq`). Large text must stay `filterable: false` (4 KiB filterable value limit), which
 * also halves its storage price.
 */
export const CHUNK_SCHEMA = {
  doc_id: { type: "string", filterable: true },
  path: { type: "string", glob: true, filterable: true },
  title: { type: "string", filterable: false },
  url: { type: "string", filterable: false },
  chunk: { type: "uint", filterable: true },
  start_line: { type: "uint", filterable: true },
  end_line: { type: "uint", filterable: true },
  line_count: { type: "uint", filterable: false },
  content: { type: "string", regex: true, full_text_search: true, filterable: false },
  content_hash: { type: "string", filterable: false },
  updated_at: { type: "datetime", filterable: false },
  vector: { type: `[${EMBEDDING_DIMENSIONS}]f32`, ann: true },
} satisfies Record<string, AttributeSchema>;

export const DISTANCE_METRIC = "cosine_distance" as const;

/** One stored chunk, as written. `vector` is omitted from query results unless asked for. */
export interface ChunkRow {
  id: string;
  doc_id: string;
  path: string;
  title?: string | null;
  url?: string | null;
  chunk: number;
  start_line: number;
  end_line: number;
  line_count: number;
  content: string;
  content_hash: string;
  updated_at?: string | null;
  vector: number[];
}
