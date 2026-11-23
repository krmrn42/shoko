import "server-only";
import { redirect, unstable_rethrow } from "next/navigation";
import { ForbiddenError } from "@shoko/access";
import { getConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import type { DashboardContext } from "../dashboard/context";
import { VERIFY_EMAIL_FIRST } from "../dashboard/roles";
import { getDashboardContext } from "../dashboard/server";
import { ConnectionError, connectionErrorTarget } from "./flow";

/**
 * Runs one step of the connection flow (D25) for the signed-in person and redirects to
 * the URL it returns, or back to "Add library" with a fixed message code. The provider's
 * and the person's input never reach the redirect, and there is no `next` parameter: every
 * target is chosen here.
 */
export async function connectionStep(
  name: string,
  body: (ctx: DashboardContext) => Promise<string>,
): Promise<never> {
  const ctx = await getDashboardContext("/app/libraries/new");
  let target: string;
  try {
    target = await body(ctx);
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof ConnectionError) target = connectionErrorTarget(error.code);
    else if (error instanceof ForbiddenError) target = connectionErrorTarget("forbidden");
    else if (error instanceof Error && error.message === VERIFY_EMAIL_FIRST)
      target = connectionErrorTarget("verify_email");
    else {
      // The Error itself: the logger keeps its stack and strips anything that could be a
      // token, a code or a URL's query.
      createLogger("web", getConfig().logLevel).error("connection step failed", {
        step: name,
        error,
      });
      target = connectionErrorTarget("unavailable");
    }
  }
  redirect(target);
}
