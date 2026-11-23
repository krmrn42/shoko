import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { githubRateLimitWait } from "./github";
import { HttpClient, readJson, type HttpDeps } from "./http";

/**
 * D24: the user half of the Shoko GitHub App, used by web (which has the client ID and
 * secret, never the private key). A person proves which installations and repositories
 * they can see by authorizing the app (web application flow, PKCE S256, a `state` bound to
 * their Shoko session); Shoko then lists `GET /user/installations` and
 * `GET /user/installations/{id}/repositories` with that user token, keeps the list, and
 * revokes and forgets the token. `installation_id` from GitHub's redirect is never trusted.
 *
 * Endpoints and parameters checked against docs.github.com on 2026-11-22
 * (kb/research/connectors.md, "Verified for the GitHub App").
 */

const API = "https://api.github.com";
const GITHUB = "https://github.com";

/** Most repositories listed per installation, and installations per person. */
export const MAX_REPOSITORIES_PER_INSTALLATION = 1000;
export const MAX_INSTALLATIONS = 50;

export interface GithubUserApp {
  clientId: string;
  clientSecret: string;
}

/** 32 random bytes, base64url (43 characters): a `state` or a PKCE verifier. */
export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

/** RFC 7636 S256: base64url(sha256(verifier)), 43 characters. */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Where "Install the Shoko GitHub App" sends the browser. */
export function installUrl(slug: string): string {
  return `${GITHUB}/apps/${encodeURIComponent(slug)}/installations/new`;
}

/** The authorization request (web application flow) with PKCE S256. */
export function authorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(`${GITHUB}/login/oauth/authorize`);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("allow_signup", "false");
  return url.href;
}

/** A failure of the user authorization flow; `message` is shown to the person. */
export class GithubUserFlowError extends Error {
  constructor(
    readonly reason:
      "exchange_failed" | "user_token_refused" | "not_your_installation" | "unavailable",
    message: string,
  ) {
    super(message);
    this.name = "GithubUserFlowError";
  }
}

function client(deps: HttpDeps, token?: string) {
  return new HttpClient({
    ...deps,
    service: "GitHub",
    headers: {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "Shoko (stillshoko.com)",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    rateLimitWait: githubRateLimitWait,
    maxRetries: 2,
    maxWaitMs: 10_000,
    timeoutMs: 15_000,
  });
}

/** Exchange the code (with the PKCE verifier) for a user access token. */
export async function exchangeCode(
  app: GithubUserApp,
  input: { code: string; redirectUri: string; codeVerifier: string },
  deps: HttpDeps = {},
): Promise<string> {
  const res = await client(deps).request(`${GITHUB}/login/oauth/access_token`, {
    method: "POST",
    headers: { accept: "application/json" },
    body: {
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.codeVerifier,
    },
  });
  const body = await readJson<{ access_token?: string; error?: string; token_type?: string }>(res);
  if (!res.ok || !body?.access_token) {
    throw new GithubUserFlowError(
      "exchange_failed",
      "GitHub did not confirm the authorization (it may have expired). Start again.",
    );
  }
  return body.access_token;
}

/**
 * Revoke the user token (`DELETE /applications/{client_id}/token`, basic auth with the
 * client ID and secret). Best effort: the token is discarded either way and expires after
 * 8 hours.
 */
export async function revokeUserToken(
  app: GithubUserApp,
  token: string,
  deps: HttpDeps = {},
): Promise<boolean> {
  try {
    const basic = Buffer.from(`${app.clientId}:${app.clientSecret}`).toString("base64");
    const res = await client(deps).request(
      `${API}/applications/${encodeURIComponent(app.clientId)}/token`,
      {
        method: "DELETE",
        headers: { authorization: `Basic ${basic}` },
        body: { access_token: token },
      },
    );
    await res.body?.cancel();
    return res.status === 204;
  } catch {
    return false;
  }
}

export interface UserInstallation {
  id: number;
  account: { login: string; id: number; type: string };
  repositorySelection: "all" | "selected";
  suspended: boolean;
}

export interface UserRepository {
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  archived: boolean;
}

/** Calls GitHub as the person who just authorized (their user token). */
export class GithubUserClient {
  private readonly http: HttpClient;

  constructor(token: string, deps: HttpDeps = {}) {
    this.http = client(deps, token);
  }

  private async get<T>(path: string): Promise<T> {
    const res = await this.http.request(`${API}${path}`);
    if (res.status === 401) {
      await res.body?.cancel();
      throw new GithubUserFlowError(
        "user_token_refused",
        "GitHub did not accept the authorization. Start again.",
      );
    }
    if (res.status === 403 || res.status === 404) {
      await res.body?.cancel();
      throw new GithubUserFlowError(
        "not_your_installation",
        "Your GitHub account cannot see that installation.",
      );
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new GithubUserFlowError(
        "unavailable",
        `GitHub returned an error (${res.status}). Try again in a minute.`,
      );
    }
    return (await res.json()) as T;
  }

  async user(): Promise<{ id: number; login: string }> {
    const u = await this.get<{ id: number; login: string }>("/user");
    return { id: u.id, login: u.login };
  }

  /** Installations of this app the person can access (`GET /user/installations`). */
  async installations(): Promise<UserInstallation[]> {
    const out: UserInstallation[] = [];
    for (let page = 1; out.length < MAX_INSTALLATIONS; page++) {
      const body = await this.get<{
        installations: Array<{
          id: number;
          account: { login: string; id: number; type?: string } | null;
          repository_selection: "all" | "selected";
          suspended_at: string | null;
        }>;
      }>(`/user/installations?per_page=100&page=${page}`);
      for (const i of body.installations) {
        if (!i.account) continue;
        out.push({
          id: i.id,
          account: { login: i.account.login, id: i.account.id, type: i.account.type ?? "User" },
          repositorySelection: i.repository_selection,
          suspended: Boolean(i.suspended_at),
        });
      }
      if (body.installations.length < 100) break;
    }
    return out.slice(0, MAX_INSTALLATIONS);
  }

  /**
   * Repositories of one installation the person can see themselves
   * (`GET /user/installations/{id}/repositories`), at most
   * MAX_REPOSITORIES_PER_INSTALLATION; `truncated` when there were more.
   */
  async repositories(
    installationId: number,
  ): Promise<{ repositories: UserRepository[]; truncated: boolean }> {
    const out: UserRepository[] = [];
    let truncated = false;
    for (let page = 1; ; page++) {
      const body = await this.get<{
        total_count: number;
        repositories: Array<{
          id: number;
          full_name: string;
          private: boolean;
          default_branch?: string;
          archived?: boolean;
        }>;
      }>(`/user/installations/${installationId}/repositories?per_page=100&page=${page}`);
      for (const r of body.repositories) {
        out.push({
          id: r.id,
          fullName: r.full_name,
          private: r.private,
          defaultBranch: r.default_branch ?? "main",
          archived: Boolean(r.archived),
        });
      }
      if (out.length >= MAX_REPOSITORIES_PER_INSTALLATION) {
        truncated = body.total_count > MAX_REPOSITORIES_PER_INSTALLATION;
        break;
      }
      if (body.repositories.length < 100) break;
    }
    return { repositories: out.slice(0, MAX_REPOSITORIES_PER_INSTALLATION), truncated };
  }
}

/**
 * `X-Hub-Signature-256` check: `sha256=` + hex HMAC-SHA-256 of the exact body bytes with
 * the webhook secret, compared in constant time.
 */
export function verifyWebhookSignature(
  secret: string,
  body: string | Uint8Array,
  header: string | null | undefined,
): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(header.slice(7), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
