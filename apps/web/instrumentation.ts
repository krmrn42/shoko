/**
 * Runs once when the web server starts (Next.js instrumentation). It validates the
 * configuration for the web service up front, so a deployment without what web needs (for
 * example RESEND_API_KEY: sign-up requires email verification) refuses to start instead of
 * failing on the first request or silently stranding sign-ups. Not during `next build`,
 * which runs without secrets.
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
}
