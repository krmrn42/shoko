import type { Auth } from "@shoko/auth";
import type { BillingGateway } from "@shoko/billing/stripe";
import type { Config } from "@shoko/config";
import type { ConnectionProvider, HttpDeps, SourceType } from "@shoko/connectors";
import type { Database } from "@shoko/db";
import type { SyncJob } from "@shoko/jobs";

/**
 * Everything a dashboard operation needs, resolved on the server from the session.
 * Nothing in here comes from the browser: `actor.organizationId` is the session's active
 * organization, never a form field. Tests build this directly against a real database.
 */
export interface Actor {
  userId: string;
  organizationId: string;
  /** The Better Auth session id (D24 binds a GitHub authorization's `state` to it). */
  sessionId?: string;
}

export interface Jobs {
  enqueueSync(job: SyncJob): Promise<void>;
  enqueueLibraryDeletion(job: { organizationId: string; libraryId: string }): Promise<void>;
  /** D25: the worker revokes a removed connection's tokens at the provider and deletes them. */
  enqueueConnectionRevocation(job: { organizationId: string; connectionId: string }): Promise<void>;
}

export interface DashboardContext {
  db: Database;
  config: Config;
  actor: Actor;
  /** Better Auth, for organization and account endpoints that need the session. */
  auth: Auth;
  /** The request headers (session cookie) to call Better Auth as the signed-in user. */
  headers: Headers;
  jobs: Jobs;
  /**
   * Checks a source's settings and token against the source itself (the connector's
   * `validate`), throwing a `ConnectorError` whose message is written for the person. The
   * server always sets it; tests that do not exercise it may leave it out (no check).
   */
  /**
   * Stripe (D18), or null when billing is not configured. Tests pass a fake; the server
   * builds it from configuration.
   */
  billing?: BillingGateway | null;
  /** D24: how web calls GitHub for the app's user authorization (tests pass a fake fetch). */
  githubHttp?: HttpDeps;
  /** D25: how web calls a connection provider at the callback (tests pass a fake fetch). */
  providerHttp?: HttpDeps;
  /** D25: the connection providers; default from configuration (tests add a second one). */
  connectionProviders?: ReadonlyMap<string, ConnectionProvider>;
  validateSource?: (
    type: SourceType,
    source: { config: Record<string, unknown>; credential: string | null },
  ) => Promise<void>;
}

/** A user-facing failure. The message is shown as is, so keep it short and plain. */
export class ActionError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "ActionError";
  }
}

/** Field-level problems in a submitted form, keyed by field name. */
export class ValidationError extends ActionError {
  constructor(readonly fieldErrors: Record<string, string>) {
    super("Check the highlighted fields.");
    this.name = "ValidationError";
  }
}

/** Same message for "does not exist" and "is in another organization". */
export class NotFoundError extends ActionError {
  constructor(what = "That item") {
    super(`${what} was not found.`);
    this.name = "NotFoundError";
  }
}
