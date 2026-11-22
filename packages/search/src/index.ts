/**
 * @shoko/search: turbopuffer access, chunking, embeddings, and the glob/grep/search/read
 * operations behind the MCP tools (D12, D13). See kb/dev-guide.md "Search and tools".
 */
import type { Config } from "@shoko/config";
import type { Logger } from "@shoko/config/logger";
import { createEmbedder, embedderResolver } from "./embedders";
import { createLibraryIndex, type LibraryIndexOptions } from "./library-index-impl";
import type { LibraryIndex } from "./library-index";
import { createSearchService, type SearchService } from "./search-service";
import { createTurbopufferClient } from "./turbopuffer";

export { namespaceForLibrary } from "./namespace";
export { createFakeEmbedder, type EmbedKind, type Embedder } from "./embedder";
export {
  createEmbedder,
  createVertexEmbedder,
  createVoyageEmbedder,
  embedderResolver,
  batchByTokens,
  estimateTokens,
  EmbeddingError,
  type EmbeddingSpec,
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
export { compileGrepPattern, globToRegExp, PatternError, type CompiledPattern } from "./regex";
export { SearchError, SearchUnavailableError } from "./errors";
export * from "./search-service";
export {
  CHUNK_SCHEMA,
  createTurbopufferClient,
  isNotFound,
  type TpufClient,
  type TpufNamespace,
} from "./turbopuffer";

/**
 * The search service for the MCP server, or `null` when turbopuffer is not configured
 * (tools then answer with a clear tool error instead of failing at startup).
 */
export function createSearchServiceFromConfig(config: Config): SearchService | null {
  if (!config.turbopuffer) return null;
  return createSearchService({
    client: createTurbopufferClient(config.turbopuffer),
    // A query waits at most a few seconds for the embedding API; hybrid then falls back
    // to keyword (searchLibraries) instead of holding the agent for minutes.
    embedderFor: embedderResolver(config.embedding, {
      retry: { maxRetries: 2, baseDelayMs: 500, maxDelayMs: 2000 },
    }),
  });
}

/** The index writer for the ingestion worker, using the configured embedder. */
export function createLibraryIndexFromConfig(
  config: Config,
  extra: Omit<LibraryIndexOptions, "client" | "embedder"> & { logger?: Logger } = {},
): LibraryIndex | null {
  if (!config.turbopuffer) return null;
  return createLibraryIndex({
    client: createTurbopufferClient(config.turbopuffer),
    embedder: createEmbedder(config.embedding),
    ...extra,
  });
}
