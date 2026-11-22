/**
 * `www.<apex>` answers with a permanent redirect to the apex (D19 maps both hosts to
 * web). Only the apex is the OAuth issuer, the trusted origin for sign-in and the cookie
 * host, so serving pages on www would break sign-in there.
 *
 * Driven by WEB_PUBLIC_URL: only the host `www.` + its hostname is redirected. run.app
 * hostnames and localhost never match, and nothing happens when the configured URL is
 * itself a www host.
 */
export function wwwRedirectTarget(
  hostHeader: string | null,
  pathAndQuery: string,
  publicUrl: string,
): string | null {
  if (!hostHeader) return null;
  let apex: URL;
  try {
    apex = new URL(publicUrl);
  } catch {
    return null;
  }
  if (apex.hostname.startsWith("www.")) return null;
  const host = hostHeader.trim().toLowerCase().replace(/:\d+$/, "");
  if (host !== `www.${apex.hostname.toLowerCase()}`) return null;
  return `${apex.origin}${pathAndQuery.startsWith("/") ? pathAndQuery : `/${pathAndQuery}`}`;
}
