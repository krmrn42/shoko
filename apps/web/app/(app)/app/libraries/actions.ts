"use server";

import { redirect } from "next/navigation";
import {
  createLibrary,
  deleteLibrary,
  replaceCredential,
  retryDeletion,
  syncNow,
  updateLibrary,
} from "@/lib/dashboard/libraries";
import { grantLibrary, revokeLibrary } from "@/lib/dashboard/groups";
import { createConnectionLibraries } from "@/lib/connections/flow";
import { removeConnection } from "@/lib/connections/manage";
import { createGithubLibraries } from "@/lib/github/link";
import { runAction, str, type ActionResult } from "@/lib/dashboard/server";
import { sourceDefinition } from "@/lib/dashboard/sources";

/**
 * Library server actions. Each one re-resolves the session and organization on the server
 * (runAction) and passes only ids and form values to the authorised operation.
 */

export async function createLibraryAction(
  _prev: ActionResult<{ id: string; queued: boolean }> | null,
  form: FormData,
) {
  const sourceType = str(form, "sourceType");
  const def = sourceDefinition(sourceType);
  const values: Record<string, string> = {};
  for (const field of def?.fields ?? []) values[field.key] = str(form, `field:${field.key}`);
  const result = await runAction("library.create", (ctx) =>
    createLibrary(ctx, {
      sourceType,
      values,
      credential: str(form, "credential") || undefined,
      name: str(form, "name") || undefined,
      syncFrequency: str(form, "syncFrequency") || "daily",
      groupIds: form.getAll("groupId").map(String),
      everyone: form.get("everyone") === "on",
    }),
  );
  if (result.ok) redirect(`/app/libraries/${result.data.id}?created=1`);
  return result;
}

/**
 * D24, D25: the repositories ticked on the checklist, each `installationId:repositoryId`.
 * One library each, all or nothing.
 */
export async function createGithubLibrariesAction(
  _prev: ActionResult<Array<{ id: string; name: string; queued: boolean }>> | null,
  form: FormData,
) {
  const repositories = form
    .getAll("repository")
    .map(String)
    .flatMap((value) => {
      const match = /^(\d{1,19}):(\d{1,19})$/.exec(value);
      return match ? [{ installationId: match[1]!, repositoryId: match[2]! }] : [];
    });
  const result = await runAction("library.create_github", (ctx) =>
    createGithubLibraries(ctx, {
      flowId: str(form, "flow"),
      repositories,
      syncFrequency: str(form, "syncFrequency") || "daily",
    }),
  );
  if (result.ok) {
    const [only] = result.data;
    redirect(
      result.data.length === 1 && only
        ? `/app/libraries/${only.id}?created=1`
        : `/app/libraries?added=${result.data.length}`,
    );
  }
  return result;
}

/** D25: the resources ticked after an authorization. One library each, all or nothing. */
export async function createConnectionLibrariesAction(
  _prev: ActionResult<Array<{ id: string; name: string; queued: boolean }>> | null,
  form: FormData,
) {
  const result = await runAction("library.create_from_connection", (ctx) =>
    createConnectionLibraries(ctx, {
      flowId: str(form, "flow"),
      resourceIds: form.getAll("resource").map(String).slice(0, 1000),
      syncFrequency: str(form, "syncFrequency") || "daily",
    }),
  );
  if (result.ok) {
    const [only] = result.data;
    redirect(
      result.data.length === 1 && only
        ? `/app/libraries/${only.id}?created=1`
        : `/app/libraries?added=${result.data.length}`,
    );
  }
  return result;
}

/** D25: remove a connection; its libraries are kept (failed) or deleted, as chosen. */
export async function removeConnectionAction(
  connectionId: string,
  _prev: ActionResult<{ libraries: number }> | null,
  form: FormData,
) {
  return runAction(
    "connection.remove",
    (ctx) =>
      removeConnection(ctx, connectionId, {
        libraries: str(form, "libraries") === "delete" ? "delete" : "keep",
      }),
    { message: "Connection removed" },
  );
}

export async function syncNowAction(libraryId: string) {
  return runAction("library.sync", (ctx) => syncNow(ctx, libraryId), {
    message: "Sync queued",
  });
}

export async function renameLibraryAction(
  libraryId: string,
  _prev: ActionResult | null,
  form: FormData,
) {
  return runAction(
    "library.rename",
    async (ctx) => {
      await updateLibrary(ctx, libraryId, { name: str(form, "name") });
    },
    { message: "Renamed" },
  );
}

export async function setFrequencyAction(
  libraryId: string,
  _prev: ActionResult | null,
  form: FormData,
) {
  return runAction(
    "library.frequency",
    async (ctx) => {
      await updateLibrary(ctx, libraryId, { syncFrequency: str(form, "syncFrequency") });
    },
    { message: "Sync frequency saved" },
  );
}

export async function replaceCredentialAction(
  libraryId: string,
  _prev: ActionResult | null,
  form: FormData,
) {
  return runAction(
    "library.credential",
    async (ctx) => {
      await replaceCredential(ctx, libraryId, str(form, "credential"));
    },
    { message: "Token replaced" },
  );
}

export async function deleteLibraryAction(
  libraryId: string,
  _prev: ActionResult | null,
  form: FormData,
) {
  const result = await runAction("library.delete", async (ctx) => {
    await deleteLibrary(ctx, libraryId, str(form, "confirmation"));
  });
  if (result.ok) redirect("/app/libraries?deleted=1");
  return result;
}

export async function retryDeletionAction(libraryId: string) {
  return runAction("library.delete_retry", (ctx) => retryDeletion(ctx, libraryId), {
    message: "Deletion queued",
  });
}

export async function grantGroupAction(
  libraryId: string,
  _prev: ActionResult | null,
  form: FormData,
) {
  return runAction("grant.create", (ctx) => grantLibrary(ctx, str(form, "groupId"), libraryId), {
    message: "Access granted",
  });
}

export async function revokeGroupAction(libraryId: string, groupId: string) {
  return runAction("grant.delete", (ctx) => revokeLibrary(ctx, groupId, libraryId), {
    message: "Access removed",
  });
}
