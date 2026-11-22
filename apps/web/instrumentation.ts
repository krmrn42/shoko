/**
 * Runs once when the web server starts (Next.js instrumentation). It validates the
 * configuration for the web service up front, so a deployment without what web needs (for
 * example RESEND_API_KEY: sign-up requires email verification) refuses to start instead of
 * failing on the first request or silently stranding sign-ups. Not during `next build`,
 * which runs without secrets.
 *
 * In production it also routes console.error and console.warn through the sanitising
 * logger, and `onRequestError` logs uncaught server errors through it (second security
 * review, I-2): Next.js would otherwise print their messages unredacted.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { ConfigError, getConfig } = await import("@shoko/config");
  try {
    getConfig();
  } catch (error) {
    const issues = error instanceof ConfigError ? error.issues : [String(error)];
    console.error(
      JSON.stringify({
        severity: "CRITICAL",
        message: "invalid configuration: web refuses to start",
        issues,
      }),
    );
    if (process.env.NODE_ENV === "production") process.exit(1);
  }
  if (process.env.NODE_ENV === "production") {
    const { createLogger } = await import("@shoko/config/logger");
    const { routeConsoleThroughLogger } = await import("./lib/server-logging");
    routeConsoleThroughLogger(createLogger("web", "warn"));
  }
}

export async function onRequestError(
  error: unknown,
  request: { path?: string; method?: string },
  context: { routerKind?: string; routePath?: string; routeType?: string },
) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { createLogger } = await import("@shoko/config/logger");
  const { reportRequestError } = await import("./lib/server-logging");
  reportRequestError(createLogger("web", "error"), error, request, context);
}
