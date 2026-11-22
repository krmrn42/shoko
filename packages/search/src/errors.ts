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
