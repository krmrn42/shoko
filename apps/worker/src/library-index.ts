import type { Config } from "@shoko/config";
import type { Logger } from "@shoko/config/logger";
import * as search from "@shoko/search";
import type { LibraryIndex } from "@shoko/search";
import { MemoryLibraryIndex } from "./memory-index";

/**
 * The `LibraryIndex` the worker writes to. The real implementation (turbopuffer +
 * embeddings) lives in @shoko/search, owned by the search agent; it is picked up here when
 * that package exports `createLibraryIndex(config)`. Until then, development uses an
 * in-memory index (nothing is searchable across processes) and production refuses to sync
 * rather than pretend.
 */
type Factory = (config: Config) => LibraryIndex;

export function resolveLibraryIndex(config: Config, logger: Logger): LibraryIndex | null {
  const factory = (search as unknown as Record<string, unknown>).createLibraryIndex as
    Factory | undefined;
  if (typeof factory === "function") return factory(config);
  if (!config.isProduction) {
    logger.warn("no LibraryIndex implementation in @shoko/search; using an in-memory index");
    return new MemoryLibraryIndex();
  }
  logger.error("no LibraryIndex implementation in @shoko/search; sync is disabled");
  return null;
}
