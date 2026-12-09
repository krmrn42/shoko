/**
 * @shoko/search: turbopuffer access, chunking, embeddings, and the glob/grep/search/read
 * operations behind the MCP tools (D12, D13). See kb/dev-guide.md "Search and tools".
 */
import type { Config } from "@shoko/config";
import type { Logger } from "@shoko/config/logger";
import type { Embedder } from "./embedder";
import {
  embedderResolver,
  type EmbeddingSpec,
  type RateLimitOptions,
  type RetryOptions,
} from "./embedders";
import { createLibraryIndex, type LibraryIndexOptions } from "./library-index-impl";
import type { LibraryIndex } from "./library-index";
import { createSearchService, type SearchService } from "./search-service";
import { createTurbopufferClient } from "./turbopuffer";

export { namespaceForLibrary, PRODUCTION_NAMESPACE_PREFIX } from "./namespace";
export { createFakeEmbedder, type EmbedKind, type Embedder } from "./embedder";
export {
  createEmbedder,
  createVertexEmbedder,
  createVoyageEmbedder,
  embedderResolver,
  batchByTokens,
  DEFAULT_MAX_BATCH_TOKENS,
  estimateTokens,
  EmbeddingError,
  EmbeddingRateLimitedError,
  RateWindow,
  type EmbeddingSpec,
  type RateLimitOptions,
  type RetryOptions,
  type VertexOptions,
  type VoyageOptions,
} from "./embedders";
export * from "./library-index";
export {
  createLibraryIndex,
  rowId,
  type LibraryIndexOptions,
  type WriteReport,
} from "./library-index-impl";
export {
  chunkText,
  embeddingText,
  DEFAULT_CHUNK_OPTIONS,
  EMBEDDED_BYTES_PER_COUNTED_BYTE,
  EMBEDDED_TOKENS_PER_COUNTED_BYTE,
  type Chunk,
  type ChunkOptions,
} from "./chunking";
export {
  normalizeText,
  countLines,
  splitLines,
  contentHash,
  contentBytes,
  decodeDocumentBytes,
} from "./text";
export {
  compileGrepPattern,
  globToRegExp,
  MAX_PROGRAM_SIZE,
  PatternError,
  type CompiledPattern,
} from "./regex";
export {
  createGrepBudget,
  createLineMatcherPool,
  GrepBusyError,
  GrepQuotaError,
  LINE_MATCHER_DEFAULTS,
  poolSize,
  sharedLineMatcherPool,
  type GrepBudget,
  type LineMatcherPool,
  type LineMatcherPoolOptions,
  type MatchLinesInput,
  type MatchResult,
} from "./line-matcher";
export { QueryEmbeddingLimitError, SearchError, SearchUnavailableError } from "./errors";
export * from "./search-service";
export {
  CHUNK_SCHEMA,
  createTurbopufferClient,
  isNotFound,
  type TpufClient,
  type TpufNamespace,
} from "./turbopuffer";

/**
 * Retries for embedding a search query: none (issue #354). One query embedding is exactly
 * one request, so the MCP server's per-minute cap counts requests, and a 429 (the
 * provider's request limit, shared with every tenant's syncs) or any other failure makes
 * hybrid fall back to keyword at once instead of taking more of that limit.
 */
export const QUERY_EMBED_RETRY: Partial<RetryOptions> = { maxRetries: 0 };

/** The embedders the MCP server embeds queries with, per library's recorded spec. */
export function queryEmbedderResolver(
  embedding: Config["embedding"],
  extra: { fetch?: (url: string, init?: RequestInit) => Promise<Response> } = {},
): (spec: EmbeddingSpec) => Embedder {
  return embedderResolver(embedding, { retry: QUERY_EMBED_RETRY, ...extra });
}

/**
 * The search service for the MCP server, or `null` when turbopuffer is not configured
 * (tools then answer with a clear tool error instead of failing at startup).
 */
export function createSearchServiceFromConfig(config: Config): SearchService | null {
  if (!config.turbopuffer) return null;
  return createSearchService({
    client: createTurbopufferClient(config.turbopuffer),
    namespacePrefix: config.turbopuffer.namespacePrefix,
    embedderFor: queryEmbedderResolver(config.embedding),
  });
}

/** The embedding model this deployment uses for new libraries (D13). */
export function embeddingSpecFromConfig(config: Config): EmbeddingSpec {
  const { provider, model, dimensions } = config.embedding;
  return { provider, model, dimensions };
}

export function sameEmbeddingSpec(a: EmbeddingSpec, b: EmbeddingSpec): boolean {
  return a.provider === b.provider && a.model === b.model && a.dimensions === b.dimensions;
}

/** The configured Voyage account limit as worker-side rate-limit options, or undefined. */
export function documentRateLimit(config: Config): RateLimitOptions | undefined {
  const e = config.embedding;
  if (e.provider !== "voyage" || (!e.requestsPerMinute && !e.tokensPerMinute)) return undefined;
  return { requestsPerMinute: e.requestsPerMinute, tokensPerMinute: e.tokensPerMinute };
}

/**
 * The index writer for the ingestion worker, or `null` when turbopuffer is not configured.
 *
 * D13: documents must be embedded with the model recorded on their library, never with
 * whatever this deployment is configured for today, or one namespace would mix vector
 * spaces. Pass `specFor` (the library's recorded spec, read from Postgres) to get that; the
 * embedder for a spec this deployment has no credentials for throws `SearchUnavailableError`.
 * Without `specFor`, every library is embedded with the configured model.
 */
export function createLibraryIndexFromConfig(
  config: Config,
  extra: Omit<LibraryIndexOptions, "client" | "embedder"> & {
    logger?: Logger;
    specFor?: (libraryId: string) => Promise<EmbeddingSpec>;
    rateLimit?: RateLimitOptions;
  } = {},
): LibraryIndex | null {
  if (!config.turbopuffer) return null;
  const { specFor, rateLimit, ...rest } = extra;
  const resolve = embedderResolver(config.embedding, rateLimit ? { rateLimit } : {});
  const configured = embeddingSpecFromConfig(config);
  return createLibraryIndex({
    client: createTurbopufferClient(config.turbopuffer),
    namespacePrefix: config.turbopuffer.namespacePrefix,
    embedder: async (libraryId) => resolve(specFor ? await specFor(libraryId) : configured),
    ...rest,
  });
}
