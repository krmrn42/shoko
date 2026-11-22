import { eq } from "drizzle-orm";
import type { Config } from "@shoko/config";
import type { Logger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import {
  createLibraryIndexFromConfig,
  documentRateLimit,
  embedderResolver,
  embeddingSpecFromConfig,
  type EmbeddingSpec,
  type LibraryIndex,
} from "@shoko/search";
import { MemoryLibraryIndex } from "./memory-index";
import type { EmbeddingPolicy } from "./sync/engine";

/** Longest one batch's embedding may wait on the provider's rate limit inside a slice. */
const EMBED_MAX_WAIT_MS = 120_000;

/**
 * The `LibraryIndex` the worker writes to: turbopuffer plus embeddings from @shoko/search.
 * Each library is embedded with the model recorded on its row (D13), looked up per write,
 * so one namespace never mixes vector spaces. Without turbopuffer, development and tests
 * use an in-memory index (nothing is searchable across processes) and production refuses
 * to sync rather than pretend.
 */
export function resolveLibraryIndex(
  config: Config,
  db: Database,
  logger: Logger,
): LibraryIndex | null {
  const rateLimit = documentRateLimit(config);
  const index = createLibraryIndexFromConfig(config, {
    logger,
    specFor: (libraryId) => librarySpec(db, libraryId),
    ...(rateLimit ? { rateLimit: { ...rateLimit, maxWaitMs: EMBED_MAX_WAIT_MS } } : {}),
  });
  if (index) return index;
  if (!config.isProduction) {
    logger.warn("TURBOPUFFER_API_KEY is not set; using an in-memory index");
    return new MemoryLibraryIndex();
  }
  logger.error("TURBOPUFFER_API_KEY is not set; sync is disabled");
  return null;
}

async function librarySpec(db: Database, libraryId: string): Promise<EmbeddingSpec> {
  const [row] = await db
    .select({
      provider: schema.libraries.embeddingProvider,
      model: schema.libraries.embeddingModel,
      dimensions: schema.libraries.embeddingDimensions,
    })
    .from(schema.libraries)
    .where(eq(schema.libraries.id, libraryId));
  if (!row) throw new Error(`library ${libraryId} not found`);
  return row;
}

/** What the sync engine needs to stamp and check a library's embedding model. */
export function embeddingPolicy(config: Config): EmbeddingPolicy {
  const resolve = embedderResolver(config.embedding);
  return {
    current: embeddingSpecFromConfig(config),
    canEmbed: (spec) => {
      try {
        resolve(spec);
        return true;
      } catch {
        return false;
      }
    },
  };
}
