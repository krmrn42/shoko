/**
 * @shoko/jobs: how the web app and the worker ask for background work (D14).
 * Phase 3: the ingestion agent implements these (Cloud Tasks in production, a direct
 * authenticated HTTP call to the worker locally); the dashboard agent calls them.
 */
export interface SyncJob {
  organizationId: string;
  libraryId: string;
  trigger: "initial" | "scheduled" | "manual";
  /** Set when continuing an existing run (next slice). */
  syncRunId?: string;
}

/** Ask the worker to sync a library. Resolves once the job is accepted, not finished. */
export async function enqueueSync(_job: SyncJob): Promise<void> {
  throw new Error("enqueueSync is not implemented yet (phase 3 ingestion)");
}

/**
 * Ask the worker to delete a library's index and then its rows. The caller has already
 * marked the library as deleting.
 */
export async function enqueueLibraryDeletion(_job: {
  organizationId: string;
  libraryId: string;
}): Promise<void> {
  throw new Error("enqueueLibraryDeletion is not implemented yet (phase 3 ingestion)");
}
