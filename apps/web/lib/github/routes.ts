import "server-only";
import { redirect, unstable_rethrow } from "next/navigation";
import { ForbiddenError } from "@shoko/access";
import { getConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import type { DashboardContext } from "../dashboard/context";
import { getDashboardContext } from "../dashboard/server";
import { VERIFY_EMAIL_FIRST } from "../dashboard/roles";
import { GithubLinkError, type GithubLinkErrorCode } from "./link";

const BACK = "/app/libraries/new?source=github";

/** Where a failed step sends the browser: the add-library page with a fixed message code. */
export function errorTarget(code: GithubLinkErrorCode): string {
  return `${BACK}&github_error=${code}`;
}

/**
 * Runs one step of the GitHub App flow (D24) for the signed-in person and redirects to the
 * URL it returns, or back to "Add library" with a message code. Never puts GitHub's or the
 * person's input into the redirect.
 */
export async function githubStep(
  name: string,
  body: (ctx: DashboardContext) => Promise<string>,
): Promise<never> {
  const ctx = await getDashboardContext(BACK);
  let target: string;
  try {
    target = await body(ctx);
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof GithubLinkError) target = errorTarget(error.code);
    else if (error instanceof ForbiddenError) target = errorTarget("forbidden");
    else if (error instanceof Error && error.message === VERIFY_EMAIL_FIRST)
      target = errorTarget("verify_email");
    else {
      createLogger("web", getConfig().logLevel).error("github link step failed", {
        step: name,
        error,
      });
      target = errorTarget("unavailable");
    }
  }
  redirect(target);
}
