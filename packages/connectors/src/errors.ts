/**
 * Errors a connector throws. `message` is written for the person who connected the source
 * (often not an engineer) and is safe to show in the dashboard as `last_error`: it never
 * contains a credential. `detail` is for logs (status and path, never headers).
 */
export type ConnectorErrorKind =
  /** Wrong, expired or revoked credential. */
  | "auth"
  /** The credential works but may not read this thing. */
  | "forbidden"
  /** Repository, project, space or site does not exist (or is invisible to the token). */
  | "not_found"
  /** The settings are malformed (bad URL, unknown team key). */
  | "config"
  /** The source asked us to slow down for longer than we are willing to wait. */
  | "rate_limited"
  /** The source failed or timed out after retries. Worth retrying later. */
  | "unavailable";

export class ConnectorError extends Error {
  readonly kind: ConnectorErrorKind;
  readonly detail: string | undefined;
  /** For `rate_limited`: when the source says to come back. */
  readonly retryAt: Date | undefined;

  constructor(
    kind: ConnectorErrorKind,
    message: string,
    options: { detail?: string; retryAt?: Date; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ConnectorError";
    this.kind = kind;
    this.detail = options.detail;
    this.retryAt = options.retryAt;
  }

  /** Whether trying the same work again later can succeed without the user doing anything. */
  get retryable(): boolean {
    return this.kind === "rate_limited" || this.kind === "unavailable";
  }
}

export function isConnectorError(e: unknown): e is ConnectorError {
  return e instanceof ConnectorError;
}
