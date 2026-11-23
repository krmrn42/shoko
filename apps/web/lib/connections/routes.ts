import "server-only";
import { redirect, unstable_rethrow } from "next/navigation";
import { getConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import type { DashboardContext } from "../dashboard/context";
import { getDashboardContext } from "../dashboard/server";
import { stepTarget } from "./steps";

/**
 * Runs one step of the connection flow (D25) for the signed-in person and redirects to
 * the URL it returns (`steps.ts` holds the steps and the failure mapping).
 */
export async function connectionStep(
  name: string,
  step: (ctx: DashboardContext) => Promise<string>,
): Promise<never> {
  const ctx = await getDashboardContext("/app/libraries/new");
  redirect(
    await stepTarget(
      name,
      () => step(ctx),
      createLogger("web", getConfig().logLevel),
      unstable_rethrow,
    ),
  );
}
