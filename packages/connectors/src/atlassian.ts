import { ConnectorError } from "./errors";
import { HttpClient, readJson, unexpectedStatus, type HttpDeps } from "./http";
import type { ConnectorContext } from "./index";
import { normalizeAtlassianSite, sameHost } from "./site-url";
import { requireCredential, stringSetting } from "./util";

/**
 * Shared by Jira and Confluence: one Atlassian Cloud site, the account email and an API
 * token as Basic auth (research 2.1). API-token traffic keeps the burst limits, and 429s
 * carry Retry-After, which the HTTP client honours.
 */
export interface AtlassianSession {
  site: string;
  http: HttpClient;
  product: "Jira" | "Confluence";
  get<T>(path: string, ctx: ConnectorContext): Promise<T | null>;
  post<T>(path: string, body: unknown, ctx: ConnectorContext): Promise<T | null>;
}

export function atlassianSession(
  ctx: ConnectorContext,
  product: "Jira" | "Confluence",
  options: HttpDeps,
): AtlassianSession {
  const site = normalizeAtlassianSite(ctx.config.siteUrl);
  const email = stringSetting(ctx.config, "email");
  if (!email || !/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw new ConnectorError(
      "config",
      "Enter the email address of the Atlassian account that created the API token.",
    );
  }
  const token = requireCredential(ctx.credential, "Atlassian API token");
  const http = new HttpClient({
    ...options,
    service: product,
    headers: {
      authorization: `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`,
      accept: "application/json",
      "user-agent": "Shoko (stillshoko.com)",
    },
    allowRedirect: sameHost(site),
  });

  async function handle<T>(res: Response, path: string): Promise<T | null> {
    if (res.ok) return (await readJson<T>(res)) ?? null;
    if (res.status === 401) {
      await res.body?.cancel();
      throw new ConnectorError(
        "auth",
        `${product} did not accept the email and API token. Check that the email is the one you sign in to Atlassian with, and that the token has not expired (create a new one at id.atlassian.com → Security → API tokens).`,
      );
    }
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    if (res.status === 403) {
      await res.body?.cancel();
      throw new ConnectorError(
        "forbidden",
        `${product} refused access for this account. Check that the account can open ${product} on ${new URL(site).host}.`,
        { detail: `403 on ${path}` },
      );
    }
    throw unexpectedStatus(product, res, path);
  }

  return {
    site,
    http,
    product,
    async get<T>(path: string, c: ConnectorContext) {
      const res = await http.request(`${site}${path}`, { signal: c.signal });
      return handle<T>(res, path.split("?")[0]!);
    },
    async post<T>(path: string, body: unknown, c: ConnectorContext) {
      const res = await http.request(`${site}${path}`, { method: "POST", body, signal: c.signal });
      return handle<T>(res, path);
    },
  };
}

/** Atlassian answers an unknown site with 404; turn that into advice. */
export function siteNotFound(site: string, product: string): ConnectorError {
  return new ConnectorError(
    "not_found",
    `There is no ${product} at ${new URL(site).host}. Copy the site address from your browser while ${product} is open.`,
  );
}
