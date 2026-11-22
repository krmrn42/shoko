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
}

export interface ConnectorContext {
  /** Non-secret settings from `libraries.source_config`. */
  config: Record<string, unknown>;
  /** Decrypted source token (worker only), or null for public sources. */
  credential: string | null;
  signal?: AbortSignal;
}

export interface Connector {
  readonly type: SourceType;
  /** Check config and credential when a library is created. Throws a user-facing message. */
  validate(ctx: ConnectorContext): Promise<void>;
  /** One page of the full listing (D14: every sync does a full id-diff). */
  list(ctx: ConnectorContext, cursor: Record<string, unknown> | null): Promise<ListPage>;
  fetch(ctx: ConnectorContext, ref: SourceDocumentRef): Promise<SourceDocument | null>;
}

export * from "./sources";
