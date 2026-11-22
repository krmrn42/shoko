import type { Auth } from "@shoko/auth";
import type { Config } from "@shoko/config";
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
}

export interface Jobs {
  enqueueSync(job: SyncJob): Promise<void>;
  enqueueLibraryDeletion(job: { organizationId: string; libraryId: string }): Promise<void>;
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
