import { ForbiddenError } from "@shoko/access";
import type { Logger } from "@shoko/config/logger";
import type { DashboardContext } from "../dashboard/context";
import { VERIFY_EMAIL_FIRST } from "../dashboard/roles";
import {
  cancelConnection,
  ConnectionError,
  connectionErrorTarget,
  connectionPickerTarget,
  connectionRepairedTarget,
  finishConnection,
  startConnection,
  startedFromShoko,
} from "./flow";

/**
 * What the two connection routes do with a request (D25, issue #30), apart from resolving
 * the session and redirecting, which `routes.ts` does. Each returns the URL the browser is
 * sent to. The provider's and the person's input never reach that URL: every target is
 * chosen here, a fixed path with a fixed message code, and there is no `next` parameter.
 */

/** A connector tile, or Reconnect (`?connection=<id>`): to the provider's authorization. */
export async function startStep(
  ctx: DashboardContext,
  providerId: string,
  request: Request,
): Promise<string> {
  // A navigation another site started is refused before anything is stored.
  if (!startedFromShoko(request.headers)) throw new ConnectionError("cross_site");
  return startConnection(ctx, providerId, {
    connectionId: new URL(request.url).searchParams.get("connection"),
  });
}

/**
 * The provider's redirect: `code` and `state`, or `error`. It does one thing: consume the
 * state, once, for the session that started it (checked before anything else).
 */
export async function callbackStep(
  ctx: DashboardContext,
  providerId: string,
  request: Request,
): Promise<string> {
  const query = new URL(request.url).searchParams;
  const state = query.get("state") ?? "";
  if (query.get("error")) {
    await cancelConnection(ctx, providerId, state);
    return connectionErrorTarget("denied");
  }
  const finished = await finishConnection(ctx, providerId, {
    code: query.get("code") ?? "",
    state,
    iss: query.get("iss"),
  });
  return finished.repaired
    ? connectionRepairedTarget(finished.connectionId)
    : connectionPickerTarget(finished.flowId);
}

/** Runs a step and returns its target, or the "Add library" page with a message code. */
export async function stepTarget(
  name: string,
  step: () => Promise<string>,
  logger: Pick<Logger, "error">,
  rethrow: (error: unknown) => void = () => undefined,
): Promise<string> {
  try {
    return await step();
  } catch (error) {
    // Next.js control flow (a redirect to sign-in) is not a failure of the step.
    rethrow(error);
    if (error instanceof ConnectionError) return connectionErrorTarget(error.code);
    if (error instanceof ForbiddenError) return connectionErrorTarget("forbidden");
    if (error instanceof Error && error.message === VERIFY_EMAIL_FIRST) {
      return connectionErrorTarget("verify_email");
    }
    // The Error itself: the logger keeps its stack and strips anything that could be a
    // token, a code or a URL's query.
    logger.error("connection step failed", { step: name, error });
    return connectionErrorTarget("unavailable");
  }
}
