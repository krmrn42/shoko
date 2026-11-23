/**
 * @shoko/connectors: one interface, one implementation per source (D4). Owned by the
 * search + ingestion agent (phase 3a). Phase 1 fixes the interface and credential crypto.
 */
export * from "./credentials";

/** Mirrors the `source_type` enum in @shoko/db. Add a source there first (migration). */
export type SourceType = "github_public" | "github" | "linear" | "notion" | "jira" | "confluence";

/** A document as listed by the source, before fetching its content. */
export interface SourceDocumentRef {
  /** Stable id in the source; becomes `documents.source_id` and turbopuffer `doc_id`. */
  sourceId: string;
  /** Glob-able path: repo path, or `space/ancestor/title` for wikis. */
  path: string;
  title?: string;
  url?: string;
  /** Cheap change detector from the listing (etag, blob sha, updated_at), if any. */
  version?: string;
  updatedAt?: Date;
  /** D6: files over 1 MB of text and binary files are skipped. */
  bytes?: number;
}

export interface SourceDocument extends SourceDocumentRef {
  /** Extracted plain text or markdown. */
  content: string;
}

export interface ListPage {
  documents: SourceDocumentRef[];
  /** Opaque resume point saved in `sync_runs.cursor`; null when the listing is complete. */
  cursor: Record<string, unknown> | null;
  /**
   * Optional: the state a later `listChanges` should start from, describing the snapshot
   * this listing reads (GitHub: the commit and tree listed). The engine keeps the last one
   * a run reports and hands it back as `DeltaSince.cursor` after the run succeeds.
   */
  deltaCursor?: Record<string, unknown> | null;
}

/**
 * Where a delta starts (decision D14a). The engine passes the same value for every page of
 * one run.
 */
export interface DeltaSince {
  /**
   * The `deltaCursor` the last successful sync of this library reported (from `list` or
   * `listChanges`), or null when it reported none.
   */
  cursor: Record<string, unknown> | null;
  /**
   * When the last successful sync of this library started, by the worker's clock. A delta
   * returns every document changed at or after this instant, minus the connector's own
   * overlap window (clock skew, the source's timestamp granularity, eventual consistency).
   * Returning a document that did not change is harmless: the engine compares its version
   * with the manifest and skips it without fetching.
   */
  lastSyncStartedAt: Date;
}

export { DELTA_OVERLAP_MS } from "./util";

/** One page of a delta. */
export interface ChangesPage {
  /** Added or changed documents, the same refs `list` would return for them. */
  upserts: SourceDocumentRef[];
  /**
   * Source ids that are gone: deleted, archived, trashed, or moved out of the library's
   * scope. Ids the library never had are ignored. An id must not be in both lists.
   */
  deletes: string[];
  /** Resume point for the next page of this delta; null on the last page. */
  cursor: Record<string, unknown> | null;
  /** As `ListPage.deltaCursor`: where the next delta should start. */
  deltaCursor?: Record<string, unknown> | null;
  /**
   * True when `deletes` covers every removal since `since` (GitHub's commit diff). False
   * when removals the source does not report (hard deletes, lost access) may be missing;
   * only the daily full sync catches those.
   */
  complete: boolean;
}

/**
 * A connector's answer when it cannot compute a delta from `since` (no base commit stored,
 * the base commit or tree is gone, the source cannot filter by time). The engine then runs
 * a full sync instead, at most once per full-sync interval.
 */
export interface DeltaUnavailable {
  unavailable: string;
}

export interface ConnectorContext {
  /** Non-secret settings from `libraries.source_config`. */
  config: Record<string, unknown>;
  /**
   * Decrypted source token (worker only); for GitHub, a short-lived installation token the
   * worker minted for this slice (D24). Null when the source is read without one.
   */
  credential: string | null;
  signal?: AbortSignal;
}

/** One result of `fetchMany`: the document, or null when it is gone or skipped. */
export interface FetchResult {
  ref: SourceDocumentRef;
  document: SourceDocument | null;
}

export interface Connector {
  readonly type: SourceType;
  /**
   * Check config and credential when a library is created. Throws a `ConnectorError`
   * whose message a non-engineer can act on.
   */
  validate(ctx: ConnectorContext): Promise<void>;
  /**
   * One page of the full listing (a full sync: complete id-diff, deletions caught). Must be
   * deterministic for a given cursor while the source is unchanged: the sync engine
   * re-requests the same page when it resumes a slice.
   */
  list(ctx: ConnectorContext, cursor: Record<string, unknown> | null): Promise<ListPage>;
  /**
   * Optional delta (D14a): one page of what changed since the last successful sync. Paged
   * like `list` (`cursor` null for the first page, deterministic for a given cursor and
   * `since`). An empty delta should cost one or two requests. Returns `DeltaUnavailable`
   * (only for the first page) when it cannot answer from `since`.
   */
  listChanges?(
    ctx: ConnectorContext,
    since: DeltaSince,
    cursor: Record<string, unknown> | null,
  ): Promise<ChangesPage | DeltaUnavailable>;
  /** Null when the document is gone, or turned out to be unindexable (binary, LFS). */
  fetch(ctx: ConnectorContext, ref: SourceDocumentRef): Promise<SourceDocument | null>;
  /**
   * Optional batch fetch, used by the sync engine when present: one request for many
   * documents (a GitHub tarball, a GraphQL page, a JQL `id in (...)` search). Yields one
   * result per ref, in any order. Stopping the iteration early must release resources.
   */
  fetchMany?(ctx: ConnectorContext, refs: SourceDocumentRef[]): AsyncIterable<FetchResult>;
}

export * from "./errors";
export * from "./sources";
export { adfToMarkdown } from "./adf";
export { normalizeAtlassianSite } from "./site-url";
export { skipByPath, decodeText, IGNORED_DIRECTORIES, IGNORED_FILES } from "./ignore";
export { createConnector, type ConnectorOptions } from "./registry";
export type { HttpDeps, FetchLike } from "./http";
export { createGithubConnector, parseRepo, type GithubOptions } from "./github";
export * from "./github-app";
export * from "./github-oauth";
