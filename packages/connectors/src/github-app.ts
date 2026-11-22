import { createPrivateKey, createSign, type KeyObject } from "node:crypto";
import { ConnectorError } from "./errors";
import { githubRateLimitWait } from "./github";
import { HttpClient, readJson, unexpectedStatus, type HttpDeps } from "./http";

/**
 * D24: Shoko acting as its GitHub App (https://github.com/apps/stillshoko). Used by the
 * worker only, which is the only service given the private key.
 *
 * - An app JWT (RS256, `iss` = the client ID, `iat` 60 s in the past, `exp` 9 minutes
 *   ahead; GitHub allows at most 10) authenticates `GET /app/installations/{id}` and
 *   `POST /app/installations/{id}/access_tokens`.
 * - A library's installation token is scoped down to its one repository
 *   (`repository_ids`) and to `contents: read` plus `metadata: read`, and expires after an
 *   hour (GitHub's fixed lifetime). It is minted at the start of every sync slice, never
 *   stored, and nothing falls back to another credential when minting fails.
 * - Shoko's own installation (on the `stillshoko` organization) gives tokens that read
 *   public repositories for the rate limit only; see `createPublicTokenSource`.
 *
 * Checked against docs.github.com on 2026-11-22 (kb/research/connectors.md, "Verified for
 * the GitHub App").
 */

const API = "https://api.github.com";

export interface GithubAppCredentials {
  /** The app's client ID: the JWT issuer GitHub recommends. */
  clientId: string;
  /** The numeric app id; when set, installations of another app are refused. */
  appId: number | null;
  /** PEM (PKCS#1 or PKCS#8). */
  privateKey: string;
}

export interface InstallationInfo {
  id: number;
  appId: number | null;
  account: { login: string; id: number; type: string } | null;
  repositorySelection: "all" | "selected";
  suspendedAt: string | null;
  permissions: Record<string, string>;
}

export interface TokenRepository {
  id: number;
  fullName: string;
  private: boolean;
  visibility: string | null;
}

export interface InstallationToken {
  token: string;
  expiresAt: Date;
  permissions: Record<string, string>;
  repositorySelection: "all" | "selected" | null;
  /** The repositories the token covers, as GitHub lists them (null when not listed). */
  repositories: TokenRepository[] | null;
}

/** The read-only permissions every Shoko token is narrowed to. */
export const READ_PERMISSIONS = { contents: "read", metadata: "read" } as const;

const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** An app JWT. Pure; `nowMs` for tests. */
export function createAppJwt(
  credentials: Pick<GithubAppCredentials, "clientId" | "privateKey">,
  nowMs = Date.now(),
  key?: KeyObject,
): string {
  const now = Math.floor(nowMs / 1000);
  const unsigned = `${b64url({ alg: "RS256", typ: "JWT" })}.${b64url({
    iat: now - 60,
    exp: now + 9 * 60,
    iss: credentials.clientId,
  })}`;
  const signature = createSign("RSA-SHA256")
    .update(unsigned)
    .sign(key ?? createPrivateKey(credentials.privateKey))
    .toString("base64url");
  return `${unsigned}.${signature}`;
}

interface RawInstallation {
  id: number;
  app_id?: number;
  account?: { login: string; id: number; type?: string } | null;
  repository_selection: "all" | "selected";
  suspended_at: string | null;
  permissions?: Record<string, string>;
}

function toInstallation(raw: RawInstallation): InstallationInfo {
  return {
    id: raw.id,
    appId: raw.app_id ?? null,
    account: raw.account
      ? { login: raw.account.login, id: raw.account.id, type: raw.account.type ?? "User" }
      : null,
    repositorySelection: raw.repository_selection,
    suspendedAt: raw.suspended_at ?? null,
    permissions: raw.permissions ?? {},
  };
}

/** Why GitHub would not mint a token for an installation. */
export class InstallationTokenError extends Error {
  constructor(
    readonly reason: "installation_not_found" | "not_accessible",
    readonly status: number,
  ) {
    super(`installation token refused: ${reason} (${status})`);
    this.name = "InstallationTokenError";
  }
}

export interface GithubAppClientOptions extends HttpDeps {
  credentials: GithubAppCredentials;
}

export class GithubAppClient {
  private readonly http: HttpClient;
  private key: KeyObject | undefined;

  constructor(private readonly options: GithubAppClientOptions) {
    this.http = new HttpClient({
      ...options,
      service: "GitHub",
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "Shoko (stillshoko.com)",
      },
      rateLimitWait: githubRateLimitWait,
      maxRetries: 3,
    });
  }

  get appId(): number | null {
    return this.options.credentials.appId;
  }

  private jwt(): string {
    this.key ??= createPrivateKey(this.options.credentials.privateKey);
    return createAppJwt(this.options.credentials, (this.options.now ?? Date.now)(), this.key);
  }

  private async appRequest(path: string, init: { method?: string; body?: unknown } = {}) {
    const res = await this.http.request(`${API}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${this.jwt()}` },
    });
    if (res.status === 401) {
      await res.body?.cancel();
      throw new ConnectorError(
        "unavailable",
        "GitHub did not accept Shoko's GitHub App credentials. Shoko will try again on the next sync.",
        { detail: `401 on ${path.replace(/\d+/g, ":id")}` },
      );
    }
    return res;
  }

  /** `GET /app`: the app itself (live checks and scripts). */
  async app(): Promise<{ id: number; slug: string; permissions: Record<string, string> }> {
    const res = await this.appRequest("/app");
    if (!res.ok) throw unexpectedStatus("GitHub", res, "/app");
    return (await res.json()) as { id: number; slug: string; permissions: Record<string, string> };
  }

  /** `GET /app/installations/{id}`; null when GitHub says it does not exist (404). */
  async installation(id: number): Promise<InstallationInfo | null> {
    const res = await this.appRequest(`/app/installations/${id}`);
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) throw unexpectedStatus("GitHub", res, "/app/installations/:id");
    return toInstallation((await res.json()) as RawInstallation);
  }

  /** `GET /app/installations`, every page (live checks and scripts). */
  async installations(): Promise<InstallationInfo[]> {
    const out: InstallationInfo[] = [];
    for (let page = 1; page <= 50; page++) {
      const res = await this.appRequest(`/app/installations?per_page=100&page=${page}`);
      if (!res.ok) throw unexpectedStatus("GitHub", res, "/app/installations");
      const batch = (await res.json()) as RawInstallation[];
      out.push(...batch.map(toInstallation));
      if (batch.length < 100) break;
    }
    return out;
  }

  /**
   * `POST /app/installations/{id}/access_tokens`, narrowed to `permissions` and, when
   * given, to `repositoryIds`. Throws `InstallationTokenError` when GitHub refuses (404:
   * no such installation; 403/422: a repository or permission it does not cover).
   */
  async installationToken(
    id: number,
    scope: { repositoryIds?: number[]; permissions: Record<string, string> },
  ): Promise<InstallationToken> {
    const res = await this.appRequest(`/app/installations/${id}/access_tokens`, {
      method: "POST",
      body: {
        ...(scope.repositoryIds ? { repository_ids: scope.repositoryIds } : {}),
        permissions: scope.permissions,
      },
    });
    if (res.status === 404) {
      await res.body?.cancel();
      throw new InstallationTokenError("installation_not_found", 404);
    }
    if (res.status === 403 || res.status === 422) {
      await readJson(res);
      throw new InstallationTokenError("not_accessible", res.status);
    }
    if (!res.ok) throw unexpectedStatus("GitHub", res, "/app/installations/:id/access_tokens");
    const body = (await res.json()) as {
      token: string;
      expires_at: string;
      permissions?: Record<string, string>;
      repository_selection?: "all" | "selected";
      repositories?: Array<{
        id: number;
        full_name: string;
        private: boolean;
        visibility?: string;
      }>;
    };
    return {
      token: body.token,
      expiresAt: new Date(body.expires_at),
      permissions: body.permissions ?? {},
      repositorySelection: body.repository_selection ?? null,
      repositories: body.repositories
        ? body.repositories.map((r) => ({
            id: r.id,
            fullName: r.full_name,
            private: r.private,
            visibility: r.visibility ?? null,
          }))
        : null,
    };
  }
}

/** True when every permission the token carries is `read` and contents/metadata only. */
export function isReadOnlyScope(permissions: Record<string, string>): boolean {
  return Object.entries(permissions).every(
    ([name, level]) => level === "read" && (name === "contents" || name === "metadata"),
  );
}

export interface LibraryAccess {
  token: string;
  /** `owner/name` as GitHub reports it now (follows renames and transfers). */
  repo: string;
  installation: InstallationInfo;
}

const STOPPED =
  "so Shoko stopped syncing this library and read nothing from it. What was indexed stays searchable until you delete the library.";

/**
 * The sync-time check for an installation library (D24), run at the start of every slice:
 * the installation still exists, is this app's, is not suspended, and still covers the
 * repository; then a token for that one repository, read-only. Every refusal is a
 * `ConnectorError` the dashboard shows; nothing falls back to another credential.
 */
export async function libraryAccess(
  app: GithubAppClient,
  target: { installationId: number; repositoryId: number; repo: string },
): Promise<LibraryAccess> {
  const installation = await app.installation(target.installationId);
  if (!installation) {
    throw new ConnectorError(
      "forbidden",
      `The Shoko GitHub App is no longer installed where ${target.repo} lives, ${STOPPED} To sync it again, install the app on GitHub and add the repository as a new library.`,
      { detail: "installation_not_found" },
    );
  }
  const where = installation.account?.login ?? "the GitHub account";
  if (app.appId !== null && installation.appId !== null && installation.appId !== app.appId) {
    throw new ConnectorError(
      "config",
      `The GitHub installation of this library belongs to another app, ${STOPPED}`,
      { detail: "installation of another app" },
    );
  }
  if (installation.suspendedAt) {
    throw new ConnectorError(
      "forbidden",
      `The Shoko GitHub App installation on ${where} is suspended, ${STOPPED} An owner of ${where} can unsuspend it in GitHub (Settings, Applications, Installed GitHub Apps); the next sync then continues.`,
      { detail: "installation_suspended" },
    );
  }
  const notCovered = new ConnectorError(
    "forbidden",
    `The Shoko GitHub App installation on ${where} no longer includes ${target.repo} or no longer allows reading its contents, ${STOPPED} Add the repository to the installation in GitHub (Settings, Applications, Installed GitHub Apps, Configure), then use Sync now.`,
    { detail: "repository_not_in_installation" },
  );
  let token: InstallationToken;
  try {
    token = await app.installationToken(target.installationId, {
      repositoryIds: [target.repositoryId],
      permissions: { ...READ_PERMISSIONS },
    });
  } catch (error) {
    if (error instanceof InstallationTokenError) {
      if (error.reason === "installation_not_found") {
        throw new ConnectorError(
          "forbidden",
          `The Shoko GitHub App is no longer installed on ${where}, ${STOPPED} To sync it again, install the app on GitHub and add the repository as a new library.`,
          { detail: "installation_not_found" },
        );
      }
      throw notCovered;
    }
    throw error;
  }
  // Defence in depth: GitHub must have narrowed the token as asked.
  const covered = token.repositories?.find((r) => r.id === target.repositoryId);
  if (!covered || token.repositories!.length !== 1 || !isReadOnlyScope(token.permissions)) {
    throw notCovered;
  }
  return { token: token.token, repo: covered.fullName, installation };
}

export interface PublicTokenStatus {
  /** Why the last attempt gave no token (null when it gave one, or none was tried). */
  reason: string | null;
}

export interface PublicTokenSource {
  /**
   * A token of Shoko's own installation for reading public repositories, or null (read
   * unauthenticated). Never throws.
   */
  token(): Promise<string | null>;
  readonly status: PublicTokenStatus;
}

/**
 * Shoko's own installation (D24, requirement: never a way into a private repository). A
 * token is handed out only when the installation exists, is this app's, is not suspended,
 * has "Only select repositories", and every repository it covers is public. The token is
 * narrowed to `contents: read` and `metadata: read`. Public libraries additionally check the
 * repository's visibility before every listing (security review I-9), so a token reading a
 * repository made private later stops at once. Cached until 10 minutes before it expires;
 * the installation is re-checked with every new token. Anything wrong: null and a reason,
 * and public repositories are read unauthenticated (the behaviour before the app).
 */
export function createPublicTokenSource(
  app: GithubAppClient | null,
  ownInstallationId: number | null,
  options: { now?: () => number; onRefused?: (reason: string) => void } = {},
): PublicTokenSource {
  const now = options.now ?? Date.now;
  const status: PublicTokenStatus = { reason: null };
  let cached: { token: string; until: number } | null = null;
  let retryAfter = 0;

  const refuse = (reason: string) => {
    status.reason = reason;
    cached = null;
    retryAfter = now() + 5 * 60_000;
    options.onRefused?.(reason);
    return null;
  };

  return {
    status,
    async token() {
      if (!app || !ownInstallationId) {
        status.reason = app
          ? "GITHUB_APP_OWN_INSTALLATION_ID is not set"
          : "GitHub App not configured";
        return null;
      }
      if (cached && cached.until > now()) return cached.token;
      if (retryAfter > now()) return null;
      try {
        const installation = await app.installation(ownInstallationId);
        if (!installation) return refuse("Shoko's own installation does not exist");
        if (app.appId !== null && installation.appId !== null && installation.appId !== app.appId)
          return refuse("Shoko's own installation belongs to another app");
        if (installation.suspendedAt) return refuse("Shoko's own installation is suspended");
        if (installation.repositorySelection !== "selected")
          return refuse(
            "Shoko's own installation has access to all repositories; it must have only selected public ones",
          );
        const minted = await app.installationToken(ownInstallationId, {
          permissions: { ...READ_PERMISSIONS },
        });
        const nonPublic = (minted.repositories ?? []).filter(
          (r) => r.private || (r.visibility !== null && r.visibility !== "public"),
        );
        if (minted.repositories === null || nonPublic.length > 0)
          return refuse(
            `Shoko's own installation covers ${nonPublic.length || "unlisted"} non-public repositories; select only public ones`,
          );
        if (!isReadOnlyScope(minted.permissions))
          return refuse("Shoko's own installation token is not read-only");
        status.reason = null;
        cached = { token: minted.token, until: minted.expiresAt.getTime() - 10 * 60_000 };
        return minted.token;
      } catch (error) {
        return refuse(
          error instanceof Error
            ? `could not mint a token: ${error.message}`
            : "could not mint a token",
        );
      }
    },
  };
}
