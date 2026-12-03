/**
 * Errors whose message is written for the agent and is safe to return as a tool error.
 * Anything else that escapes a search call is an internal error and must be logged, not
 * shown.
 */
export class SearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchError";
  }
}

/** Semantic or hybrid search needs an embedding provider this server does not have. */
export class SearchUnavailableError extends SearchError {
  constructor(message: string) {
    super(message);
    this.name = "SearchUnavailableError";
  }
}

/**
 * Shoko's own limit on query embeddings refused this one (issue #354): nothing was sent to
 * the embedding provider. `message` is the tool error for `semantic` (what to do next);
 * `reason` is the sentence `hybrid` adds to its keyword-fallback note.
 */
export class QueryEmbeddingLimitError extends SearchError {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message);
    this.name = "QueryEmbeddingLimitError";
  }
}
