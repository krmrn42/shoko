import "server-only";
import { headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { refresh } from "next/cache";
import { ForbiddenError } from "@shoko/access";
import { getAuth } from "@shoko/auth";
import { getConfig } from "@shoko/config";
import { getDb } from "@shoko/db";
import { enqueueLibraryDeletion, enqueueSync } from "@shoko/jobs";
import { createLogger } from "@shoko/config/logger";
import { ActionError, ValidationError, type DashboardContext } from "./context";

/**
 * Builds the dashboard context from the request's session. The organization is always the
 * session's active organization; nothing about scope is read from the client.
 */
export async function getDashboardContext(returnTo = "/app"): Promise<DashboardContext> {
  const requestHeaders = new Headers(await headers());
  const auth = getAuth();
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session) redirect(`/sign-in?next=${encodeURIComponent(returnTo)}`);
  const organizationId = session.session.activeOrganizationId;
  if (!organizationId) redirect("/app/no-organization");
  return {
    db: getDb(),
    config: getConfig(),
    auth,
    headers: requestHeaders,
    actor: { userId: session.user.id, organizationId },
    jobs: { enqueueSync, enqueueLibraryDeletion },
  };
}

export type ActionResult<T = undefined> =
  | { ok: true; data: T; message?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

let logger: ReturnType<typeof createLogger> | undefined;

/**
 * Runs a server action body and turns known failures into a result the form can show.
 * Unexpected errors are logged (never with form values) and shown as a generic message.
 */
export async function runAction<T>(
  name: string,
  body: (ctx: DashboardContext) => Promise<T>,
  options: { message?: string; refresh?: boolean } = {},
): Promise<ActionResult<T>> {
  try {
    const ctx = await getDashboardContext();
    const data = await body(ctx);
    if (options.refresh !== false) refresh();
    return { ok: true, data, message: options.message };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof ValidationError) {
      return { ok: false, error: error.message, fieldErrors: error.fieldErrors };
    }
    if (error instanceof ActionError) return { ok: false, error: error.message };
    if (error instanceof ForbiddenError) {
      return { ok: false, error: "Only owners and admins can do that." };
    }
    logger ??= createLogger("web", getConfig().logLevel);
    logger.error("dashboard action failed", {
      action: name,
      error: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, error: "Something went wrong. Try again." };
  }
}

export function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
}
