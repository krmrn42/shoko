/**
 * One public host per service (D19). web and mcp are reachable on more hosts than the one
 * they advertise: Cloud Run's run.app URLs (`<service>-<project number>.<region>.run.app`
 * and the older `<service>-<hash>-uc.a.run.app`) and, for web, `www.<apex>`. Only the
 * configured public URL is the OAuth issuer, the protected resource, the trusted origin for
 * sign-in and the cookie host, so every other host answers a permanent redirect to it
 * instead of serving a second working origin.
 *
 * Applies only when the public URL is https (production). Plain-http URLs (local
 * development, e2e on loopback) and requests without a Host header (in-process tests) are
 * never redirected. Health paths are answered on any host so a check on a run.app URL
 * still works.
 */
export function canonicalRedirectTarget(
  hostHeader: string | null | undefined,
  pathAndQuery: string,
  publicUrl: string,
  options: { exemptPaths?: readonly string[] } = {},
): string | null {
  if (!hostHeader) return null;
  let canonical: URL;
  try {
    canonical = new URL(publicUrl);
  } catch {
    return null;
  }
  if (canonical.protocol !== "https:") return null;
  const path = pathAndQuery.startsWith("/") ? pathAndQuery : `/${pathAndQuery}`;
  const pathname = path.replace(/[?#].*$/, "");
  if (options.exemptPaths?.includes(pathname)) return null;
  const host = hostHeader.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (host === canonical.hostname.toLowerCase()) return null;
  return `${canonical.origin}${path}`;
}
