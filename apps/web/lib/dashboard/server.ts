import "server-only";
import { headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { refresh } from "next/cache";
import { ForbiddenError, getMemberRoles } from "@shoko/access";
import { getAuth } from "@shoko/auth";
import { getConfig } from "@shoko/config";
import { getDb } from "@shoko/db";
import { createConnector, type SourceType } from "@shoko/connectors";
import { enqueueConnectionRevocation, enqueueLibraryDeletion, enqueueSync } from "@shoko/jobs";
import { createLogger } from "@shoko/config/logger";
import { getBillingGateway } from "../billing";
import { ActionError, ValidationError, type DashboardContext } from "./context";
import type { ActionResult } from "./result";

export type { ActionResult } from "./result";

/**
 * Builds the dashboard context from the request's session. The organization is always the
 * session's active organization; nothing about scope is read from the client.
 */
export async function getDashboardContext(returnTo = "/app"): Promise<DashboardContext> {
  return contextFor(returnTo, true);
}

/**
 * The same for actions about the person's own account, which must work without an
 * organization too (deleting the account after leaving or deleting every organization).
 * `actor.organizationId` is the active organization, or "" when there is none.
 */
export async function getAccountContext(returnTo = "/app"): Promise<DashboardContext> {
  return contextFor(returnTo, false);
}

async function contextFor(returnTo: string, needOrganization: boolean): Promise<DashboardContext> {
  const requestHeaders = new Headers(await headers());
  const auth = getAuth();
  const session = await auth.api.getSession({ headers: requestHeaders });
  // N1: no session exists before verification; should one (from before that rule) remain,
  // it is treated as signed out.
  if (!session || !session.user.emailVerified) {
    redirect(`/sign-in?next=${encodeURIComponent(returnTo)}`);
  }
  const organizationId = session.session.activeOrganizationId ?? "";
  if (!organizationId && needOrganization) redirect("/no-organization");
  const db = getDb();
  // The session can outlive the membership (removed by an admin, organization deleted). Send
  // it to choose an organization before any page or action runs, rather than letting a page
  // throw "not a member" while the layout redirects (logged as an uncaught error otherwise).
  if (needOrganization && !(await getMemberRoles(db, session.user.id, organizationId))) {
    redirect("/no-organization");
  }
  const config = getConfig();
  return {
    db,
    config,
    billing: getBillingGateway(config),
    auth,
    headers: requestHeaders,
    actor: { userId: session.user.id, organizationId, sessionId: session.session.id },
    jobs: { enqueueSync, enqueueLibraryDeletion, enqueueConnectionRevocation },
    validateSource,
  };
}

/**
 * The connector's own check of a source's settings and token, with a time limit. Never
 * used for GitHub: web has no GitHub credential at all (D24), and a repository is added
 * only from what the person's own authorization listed.
 */
async function validateSource(
  type: SourceType,
  source: { config: Record<string, unknown>; credential: string | null },
): Promise<void> {
  const connector = createConnector(type);
  await connector.validate({ ...source, signal: AbortSignal.timeout(20_000) });
}

let logger: ReturnType<typeof createLogger> | undefined;

/**
 * Runs a server action body and turns known failures into a result the form can show.
 * Unexpected errors are logged (sanitised, never with form values) and shown as a generic
 * message.
 */
export async function runAction<T>(
  name: string,
  body: (ctx: DashboardContext) => Promise<T>,
  options: { message?: string; refresh?: boolean; account?: boolean } = {},
): Promise<ActionResult<T>> {
  try {
    const ctx = options.account ? await getAccountContext() : await getDashboardContext();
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
      // The Error itself: the logger keeps its stack and, in production, strips parameters.
      error,
    });
    return { ok: false, error: "Something went wrong. Try again." };
  }
}

export function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
}
