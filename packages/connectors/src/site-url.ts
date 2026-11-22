import { ConnectorError } from "./errors";

/**
 * SSRF guard for user-supplied Atlassian site URLs. Only `https://<name>.atlassian.net`
 * (optionally with `/wiki` or a trailing path the user pasted from the browser) is
 * accepted, and only its origin is kept. The HTTP client follows no redirects, so a
 * site cannot send us anywhere else.
 */
const ATLASSIAN_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$/;

export function normalizeAtlassianSite(input: unknown): string {
  const raw = typeof input === "string" ? input.trim() : "";
  const help =
    "Enter your Atlassian site address, like https://your-team.atlassian.net (copy it from your browser's address bar).";
  if (!raw) throw new ConnectorError("config", `The site address is missing. ${help}`);
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new ConnectorError("config", `"${raw.slice(0, 80)}" is not a web address. ${help}`);
  }
  if (url.protocol !== "https:") {
    throw new ConnectorError("config", `The site address must start with https://. ${help}`);
  }
  if (url.username || url.password || url.port) {
    throw new ConnectorError(
      "config",
      `The site address must not contain a user name, password or port. ${help}`,
    );
  }
  const host = url.hostname.toLowerCase();
  if (!ATLASSIAN_HOST.test(host)) {
    throw new ConnectorError(
      "config",
      `Shoko connects only to Atlassian Cloud sites ending in .atlassian.net, not ${host}. ${help}`,
    );
  }
  return `https://${host}`;
}

/** Redirect policy for Atlassian clients: stay on the same site. */
export function sameHost(site: string): (target: URL) => boolean {
  const host = new URL(site).host;
  return (target) => target.protocol === "https:" && target.host === host;
}
