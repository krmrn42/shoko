import { getConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { forwardAnalytics } from "@/lib/analytics/forward";

/** Issue #259: the browser's analytics, forwarded to PostHog EU (lib/analytics/forward.ts). */
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };

async function handle(request: Request, { params }: Context) {
  const config = getConfig();
  return forwardAnalytics(request, (await params).path, {
    config,
    logger: createLogger("web", config.logLevel).child({ component: "analytics-forward" }),
  });
}

export { handle as GET, handle as POST };
