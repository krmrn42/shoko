import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { FetchLike } from "../http";

/**
 * A fake OAuth 2.0 provider (issue #30): an authorization server and a small API, behaving
 * as the real ones in kb/research/connections-oauth.md do, so the generic connection flow
 * is proven end to end without a vendor. Tests call it in process (`fetch`), the local
 * stack serves it over HTTP (apps/mcp/scripts/fake-oauth.ts). Development and tests only:
 * its settings page has no authentication.
 *
 * What it implements:
 * - `GET /oauth/authorize`: checks the client, the exact redirect URI, `response_type`,
 *   scope, `state` and the PKCE challenge, then shows a consent page (choose an account,
 *   Allow or Cancel). `POST /oauth/authorize` redirects back with `code`, `state` and
 *   `iss` (RFC 9207), or `error=access_denied`.
 * - `POST /oauth/token`: `authorization_code` (single use, 60 seconds, bound to client,
 *   redirect URI and PKCE verifier; a replayed code revokes what it issued) and
 *   `refresh_token` (rotation; the previous refresh token is accepted again for
 *   `reuseWindowMs` and returns the same successor, after that it revokes the grant).
 * - `POST /oauth/revoke` (RFC 7009): revokes the grant a token belongs to.
 * - `GET /api/me`, `/api/spaces`, `/api/spaces/<id>/documents`, `/api/documents/<id>`:
 *   bearer access token; 401 once it expired or the grant is revoked.
 * - `GET /`: the provider's own "authorized apps" page, where a person revokes a grant or
 *   (for testing) expires its access tokens.
 *
 * A connector's own fake follows the same pattern: this class for the authorization
 * server, `api` for the vendor's routes.
 */

export interface FakeClient {
  id: string;
  secret: string;
  redirectUris: string[];
  /** Refuse an authorization request without an S256 challenge. Default true. */
  pkceRequired?: boolean;
}

export interface FakeDocument {
  id: string;
  path: string;
  title: string;
  content: string;
  version?: string;
}

export interface FakeAccount {
  id: string;
  name: string;
  /** The person who signs in at the provider. */
  login: string;
  /** `parent`: the folder a space is in, when the provider has such a thing. */
  spaces: Array<{ id: string; name: string; parent?: string; documents: FakeDocument[] }>;
}

export interface FakeOAuthOptions {
  /** The provider's public base URL (the issuer). */
  issuer: string;
  clients: FakeClient[];
  accounts: FakeAccount[];
  accessTtlMs?: number;
  refreshTtlMs?: number;
  /** How long a rotated-out refresh token is still accepted. */
  reuseWindowMs?: number;
  now?: () => number;
  /**
   * A connector's own API routes (Linear's `POST /graphql`); return null to fall through.
   * Called for `GET /api/*` once the token is accepted, and for any other request that is
   * not the authorization server's, with the token's account or null when it is not
   * accepted (the vendor's fake answers that in the vendor's words).
   */
  api?: (
    request: Request,
    account: FakeAccount | null,
  ) => Promise<Response | null> | Response | null;
}

interface Grant {
  id: string;
  clientId: string;
  accountId: string;
  scope: string;
  revoked: boolean;
  createdAt: number;
}

interface PendingCode {
  grant: Omit<Grant, "id" | "revoked" | "createdAt">;
  redirectUri: string;
  challenge: string | null;
  expiresAt: number;
  /** Set when exchanged: a second use revokes this grant. */
  grantId?: string;
}

interface RefreshToken {
  grantId: string;
  expiresAt: number;
  rotatedAt?: number;
  successor?: string;
}

export interface FakeCall {
  method: string;
  path: string;
  /** The form or query fields of the request (tests assert what Shoko sent). */
  params: Record<string, string>;
  authorization: string | null;
  status: number;
}

const SUPPORTED_SCOPES = new Set(["read", "write"]);
const CODE_TTL_MS = 60_000;
const PAGE_SIZE = 2;

const sha256 = (value: string) => createHash("sha256").update(value).digest("base64url");
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

function page(title: string, body: string, status = 200): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font-family:system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;line-height:1.5}button{font:inherit;padding:.4rem .9rem;margin-right:.5rem}label{display:block;margin:.4rem 0}table{border-collapse:collapse}td,th{border:1px solid #999;padding:.3rem .6rem;text-align:left}</style></head><body><p><strong>Fake provider</strong> (development only)</p><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });

export class FakeOAuthProvider {
  readonly issuer: string;
  readonly accounts: FakeAccount[];
  /** Every request served, oldest first. */
  readonly calls: FakeCall[] = [];
  /** The scope the next consent grants instead of the requested one (a misbehaving provider). */
  grantScope: string | null = null;
  /** Leave `refresh_token` out of token responses (a provider without refresh). */
  issueRefreshTokens = true;
  /** Leave `expires_in` out of token responses (Notion documents no lifetime). */
  reportExpiry = true;
  /** Send `scope` as a list of strings (Linear's applications from before 2023-12-01). */
  scopeAsList = false;
  /**
   * Answer 401 to every request for documents while the token still verifies (`/api/me`
   * and `/api/spaces` work): a source that keeps refusing a token its provider vouches for.
   */
  refuseDocuments = false;

  private readonly clients: Map<string, FakeClient>;
  private readonly accessTtlMs: number;
  private readonly refreshTtlMs: number;
  private readonly reuseWindowMs: number;
  private readonly now: () => number;
  private readonly api: FakeOAuthOptions["api"];
  private readonly codes = new Map<string, PendingCode>();
  private readonly grants = new Map<string, Grant>();
  private readonly accessTokens = new Map<string, { grantId: string; expiresAt: number }>();
  private readonly refreshTokens = new Map<string, RefreshToken>();
  private failures: Array<{ path: string; status: number; left: number }> = [];
  private lost: Array<{ path: string; left: number }> = [];

  constructor(options: FakeOAuthOptions) {
    this.issuer = options.issuer.replace(/\/+$/, "");
    this.clients = new Map(options.clients.map((c) => [c.id, c]));
    this.accounts = options.accounts;
    this.accessTtlMs = options.accessTtlMs ?? 60 * 60_000;
    this.refreshTtlMs = options.refreshTtlMs ?? 30 * 24 * 60 * 60_000;
    this.reuseWindowMs = options.reuseWindowMs ?? 10 * 60_000;
    this.now = options.now ?? Date.now;
    this.api = options.api;
  }

  // -------------------------------------------------------------------------
  // What a test (or the settings page) does to the provider
  // -------------------------------------------------------------------------

  /** Answer the next `times` requests to `path` with `status` and no effect. */
  failNext(path: string, status: number, times = 1): void {
    this.failures.push({ path, status, left: times });
  }

  /**
   * Process the next `times` requests to `path`, then lose the answer (a network error for
   * the caller): the provider rotated the refresh token, Shoko never learned the new one.
   */
  loseNextResponse(path: string, times = 1): void {
    this.lost.push({ path, left: times });
  }

  /** Every access token is expired now; refresh tokens still work. */
  expireAccessTokens(): void {
    for (const token of this.accessTokens.values()) token.expiresAt = 0;
  }

  /** Every refresh token is expired now. */
  expireRefreshTokens(): void {
    for (const token of this.refreshTokens.values()) token.expiresAt = 0;
  }

  /** The person withdrew the authorization at the provider (all grants, or one account's). */
  revokeGrants(accountId?: string): void {
    for (const grant of this.grants.values()) {
      if (!accountId || grant.accountId === accountId) grant.revoked = true;
    }
  }

  /** Grants that still work, for assertions. */
  activeGrants(): Array<{ accountId: string; clientId: string; scope: string }> {
    return [...this.grants.values()]
      .filter((g) => !g.revoked)
      .map(({ accountId, clientId, scope }) => ({ accountId, clientId, scope }));
  }

  /** How many requests reached `path` (optionally with one form field's value). */
  count(path: string, field?: [string, string]): number {
    return this.calls.filter((c) => c.path === path && (!field || c.params[field[0]] === field[1]))
      .length;
  }

  /** Whether `token` is an access token that would be accepted now. */
  accepts(token: string): boolean {
    return this.accountFor(`Bearer ${token}`) !== null;
  }

  /**
   * What a person does in the browser: open the authorization URL, choose an account and
   * allow (or cancel). Returns the URL the provider redirects the browser to, or throws
   * with the provider's error page when the request itself is refused.
   */
  async approve(
    authorizeUrl: string,
    choice: { accountId?: string; deny?: boolean } = {},
  ): Promise<URL> {
    const shown = await this.handle(new Request(authorizeUrl));
    if (shown.status !== 200) throw new Error(`fake provider refused: ${await shown.text()}`);
    const form = new URLSearchParams(new URL(authorizeUrl).search);
    form.set("account", choice.accountId ?? this.accounts[0]!.id);
    form.set("decision", choice.deny ? "deny" : "allow");
    const res = await this.handle(
      new Request(`${this.issuer}/oauth/authorize`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      }),
    );
    const location = res.headers.get("location");
    if (res.status !== 302 || !location) {
      throw new Error(`fake provider refused: ${await res.text()}`);
    }
    return new URL(location);
  }

  /** The provider as a `fetch`, for `HttpDeps` in tests. */
  readonly fetch: FetchLike = async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    const lost = this.lost.find((l) => l.path === path && l.left > 0);
    const response = await this.handle(request);
    if (lost) {
      lost.left--;
      throw new TypeError("fetch failed: connection reset (fake provider lost the response)");
    }
    return response;
  };

  // -------------------------------------------------------------------------
  // HTTP
  // -------------------------------------------------------------------------

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const form =
      request.method === "POST"
        ? // A clone: a vendor's API route reads the body itself (JSON).
          new URLSearchParams(await request.clone().text())
        : new URLSearchParams(url.search);
    const call: FakeCall = {
      method: request.method,
      path: url.pathname,
      params: Object.fromEntries(form),
      authorization: request.headers.get("authorization"),
      status: 0,
    };
    this.calls.push(call);
    const response = await this.route(request, url, form);
    call.status = response.status;
    return response;
  }

  private async route(request: Request, url: URL, form: URLSearchParams): Promise<Response> {
    const failure = this.failures.find((f) => f.path === url.pathname && f.left > 0);
    if (failure) {
      failure.left--;
      return json({ error: "temporarily_unavailable" }, failure.status);
    }
    const route = `${request.method} ${url.pathname}`;
    switch (route) {
      case "GET /":
        return this.settingsPage();
      case "POST /settings/revoke":
        this.revokeGrant(form.get("grant") ?? "");
        return redirect(`${this.issuer}/`);
      case "POST /settings/expire":
        this.expireAccessTokens();
        return redirect(`${this.issuer}/`);
      case "POST /settings/refuse":
        this.refuseDocuments = !this.refuseDocuments;
        return redirect(`${this.issuer}/`);
      case "GET /oauth/authorize":
        return this.consentPage(form);
      case "POST /oauth/authorize":
        return this.decide(form);
      case "POST /oauth/token":
        return this.token(request, form);
      case "POST /oauth/revoke":
        return this.revoke(request, form);
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/")) {
      return this.serveApi(request, url);
    }
    if (this.api) {
      const custom = await this.api(request, this.accountFor(request.headers.get("authorization")));
      if (custom) return custom;
    }
    return json({ error: "not_found" }, 404);
  }

  // -------------------------------------------------------------------------
  // Authorization endpoint
  // -------------------------------------------------------------------------

  /**
   * The request's checks, in RFC 6749's order: an unknown client or redirect URI is shown
   * to the person and never redirected; everything else goes back to the client as an error.
   */
  private checkAuthorization(
    form: URLSearchParams,
  ): { error: Response } | { client: FakeClient; redirectUri: string; scope: string } {
    const client = this.clients.get(form.get("client_id") ?? "");
    if (!client) {
      return { error: page("Unknown application", "<p>This client is not registered.</p>", 400) };
    }
    const redirectUri = form.get("redirect_uri") ?? "";
    if (!client.redirectUris.includes(redirectUri)) {
      return {
        error: page(
          "Redirect URI mismatch",
          "<p>The redirect URI is not one registered for this application.</p>",
          400,
        ),
      };
    }
    const back = (error: string) => {
      const target = new URL(redirectUri);
      target.searchParams.set("error", error);
      if (form.get("state")) target.searchParams.set("state", form.get("state")!);
      target.searchParams.set("iss", this.issuer);
      return { error: redirect(target.href) };
    };
    if (form.get("response_type") !== "code") return back("unsupported_response_type");
    const scope = form.get("scope") ?? "";
    if (!scope || scope.split(" ").some((s) => !SUPPORTED_SCOPES.has(s))) {
      return back("invalid_scope");
    }
    const challenge = form.get("code_challenge");
    if (challenge ? form.get("code_challenge_method") !== "S256" : client.pkceRequired !== false) {
      return back("invalid_request");
    }
    return { client, redirectUri, scope };
  }

  private consentPage(form: URLSearchParams): Response {
    const checked = this.checkAuthorization(form);
    if ("error" in checked) return checked.error;
    const hidden = [...form]
      .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
      .join("");
    const accounts = this.accounts
      .map(
        (a, i) =>
          `<label><input type="radio" name="account" value="${escapeHtml(a.id)}"${i === 0 ? " checked" : ""}> ${escapeHtml(a.name)} (signed in as ${escapeHtml(a.login)})</label>`,
      )
      .join("");
    return page(
      "Allow Shoko to read?",
      `<p>Shoko asks for: <code>${escapeHtml(checked.scope)}</code>.</p><form method="post" action="/oauth/authorize">${hidden}<fieldset><legend>Account</legend>${accounts}</fieldset><p><button name="decision" value="allow">Allow</button><button name="decision" value="deny">Cancel</button></p></form>`,
    );
  }

  private decide(form: URLSearchParams): Response {
    const checked = this.checkAuthorization(form);
    if ("error" in checked) return checked.error;
    const target = new URL(checked.redirectUri);
    if (form.get("state")) target.searchParams.set("state", form.get("state")!);
    target.searchParams.set("iss", this.issuer);
    const account = this.accounts.find((a) => a.id === form.get("account"));
    if (form.get("decision") !== "allow" || !account) {
      target.searchParams.set("error", "access_denied");
      return redirect(target.href);
    }
    const code = `fkc_${randomBytes(24).toString("base64url")}`;
    this.codes.set(code, {
      grant: {
        clientId: checked.client.id,
        accountId: account.id,
        scope: this.grantScope ?? checked.scope,
      },
      redirectUri: checked.redirectUri,
      challenge: form.get("code_challenge"),
      expiresAt: this.now() + CODE_TTL_MS,
    });
    target.searchParams.set("code", code);
    return redirect(target.href);
  }

  // -------------------------------------------------------------------------
  // Token and revocation endpoints
  // -------------------------------------------------------------------------

  /** HTTP Basic or `client_id` + `client_secret` in the body; null when wrong. */
  private authenticate(request: Request, form: URLSearchParams): FakeClient | null {
    let id = form.get("client_id");
    let secret = form.get("client_secret");
    const header = request.headers.get("authorization");
    if (header?.startsWith("Basic ")) {
      const pair = Buffer.from(header.slice(6), "base64").toString("utf8");
      const colon = pair.indexOf(":");
      id = pair.slice(0, colon);
      secret = pair.slice(colon + 1);
    }
    const client = this.clients.get(id ?? "");
    if (!client || !secret) return null;
    const given = Buffer.from(secret);
    const expected = Buffer.from(client.secret);
    return given.length === expected.length && timingSafeEqual(given, expected) ? client : null;
  }

  private token(request: Request, form: URLSearchParams): Response {
    const client = this.authenticate(request, form);
    if (!client) return json({ error: "invalid_client" }, 401);
    const invalidGrant = () => json({ error: "invalid_grant" }, 400);

    if (form.get("grant_type") === "authorization_code") {
      const value = form.get("code") ?? "";
      const code = this.codes.get(value);
      if (!code) return invalidGrant();
      if (code.grantId) {
        // A code used twice: revoke what the first use issued (RFC 6749 section 4.1.2).
        this.revokeGrant(code.grantId);
        return invalidGrant();
      }
      if (
        code.expiresAt <= this.now() ||
        code.grant.clientId !== client.id ||
        code.redirectUri !== form.get("redirect_uri") ||
        (code.challenge !== null && sha256(form.get("code_verifier") ?? "") !== code.challenge)
      ) {
        this.codes.delete(value);
        return invalidGrant();
      }
      const grant: Grant = {
        ...code.grant,
        id: randomBytes(8).toString("hex"),
        revoked: false,
        createdAt: this.now(),
      };
      this.grants.set(grant.id, grant);
      code.grantId = grant.id;
      return json(this.issue(grant, this.newRefreshToken(grant.id)));
    }

    if (form.get("grant_type") === "refresh_token") {
      const value = form.get("refresh_token") ?? "";
      const token = this.refreshTokens.get(value);
      const grant = token ? this.grants.get(token.grantId) : undefined;
      if (!token || !grant || grant.clientId !== client.id) return invalidGrant();
      if (grant.revoked || token.expiresAt <= this.now()) return invalidGrant();
      if (token.successor) {
        // Already rotated. Inside the reuse window the lost answer is given again;
        // outside it, a replayed refresh token means theft: the grant is revoked.
        if (this.now() - token.rotatedAt! > this.reuseWindowMs) {
          grant.revoked = true;
          return invalidGrant();
        }
        return json(this.issue(grant, token.successor));
      }
      token.successor = this.newRefreshToken(grant.id);
      token.rotatedAt = this.now();
      return json(this.issue(grant, token.successor));
    }
    return json({ error: "unsupported_grant_type" }, 400);
  }

  private newRefreshToken(grantId: string): string {
    const value = `fkr_${randomBytes(32).toString("base64url")}`;
    this.refreshTokens.set(value, { grantId, expiresAt: this.now() + this.refreshTtlMs });
    return value;
  }

  private issue(grant: Grant, refreshToken: string) {
    const accessToken = `fko_${randomBytes(32).toString("base64url")}`;
    this.accessTokens.set(accessToken, {
      grantId: grant.id,
      expiresAt: this.now() + this.accessTtlMs,
    });
    return {
      access_token: accessToken,
      token_type: "Bearer",
      scope: this.scopeAsList ? grant.scope.split(" ") : grant.scope,
      ...(this.reportExpiry ? { expires_in: Math.floor(this.accessTtlMs / 1000) } : {}),
      ...(this.issueRefreshTokens ? { refresh_token: refreshToken } : {}),
    };
  }

  /** RFC 7009: 200 whatever the token was; revoking any token ends its grant. */
  private revoke(request: Request, form: URLSearchParams): Response {
    const client = this.authenticate(request, form);
    if (!client) return json({ error: "invalid_client" }, 401);
    const value = form.get("token") ?? "";
    const grantId = this.refreshTokens.get(value)?.grantId ?? this.accessTokens.get(value)?.grantId;
    const grant = grantId ? this.grants.get(grantId) : undefined;
    if (grant && grant.clientId === client.id) grant.revoked = true;
    return json({});
  }

  private revokeGrant(grantId: string): void {
    const grant = this.grants.get(grantId);
    if (grant) grant.revoked = true;
  }

  // -------------------------------------------------------------------------
  // API
  // -------------------------------------------------------------------------

  private accountFor(authorization: string | null): FakeAccount | null {
    const value = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    const token = this.accessTokens.get(value);
    const grant = token ? this.grants.get(token.grantId) : undefined;
    if (!token || !grant || grant.revoked || token.expiresAt <= this.now()) return null;
    return this.accounts.find((a) => a.id === grant.accountId) ?? null;
  }

  private async serveApi(request: Request, url: URL): Promise<Response> {
    const account = this.accountFor(request.headers.get("authorization"));
    if (!account) {
      return json({ error: "invalid_token" }, 401, { "www-authenticate": "Bearer" });
    }
    const custom = await this.api?.(request, account);
    if (custom) return custom;
    if (url.pathname === "/api/me") {
      return json({
        account: { id: account.id, name: account.name },
        user: { login: account.login },
      });
    }
    if (url.pathname === "/api/spaces") {
      return json({
        spaces: account.spaces.map(({ id, name, parent }) => ({
          id,
          name,
          ...(parent ? { parent } : {}),
        })),
      });
    }
    if (this.refuseDocuments) {
      return json({ error: "invalid_token" }, 401, { "www-authenticate": "Bearer" });
    }
    const listing = /^\/api\/spaces\/([^/]+)\/documents$/.exec(url.pathname);
    if (listing) {
      const space = account.spaces.find((s) => s.id === decodeURIComponent(listing[1]!));
      if (!space) return json({ error: "not_found" }, 404);
      const offset = Number(url.searchParams.get("cursor") ?? 0) || 0;
      const documents = [...space.documents].sort((a, b) => a.id.localeCompare(b.id));
      const next = offset + PAGE_SIZE;
      return json({
        documents: documents.slice(offset, next).map(summary),
        next: next < documents.length ? next : null,
      });
    }
    const one = /^\/api\/documents\/([^/]+)$/.exec(url.pathname);
    if (one) {
      const id = decodeURIComponent(one[1]!);
      const document = account.spaces.flatMap((s) => s.documents).find((d) => d.id === id);
      if (!document) return json({ error: "not_found" }, 404);
      return json({ ...summary(document), content: document.content });
    }
    return json({ error: "not_found" }, 404);
  }

  // -------------------------------------------------------------------------
  // The provider's "authorized applications" page
  // -------------------------------------------------------------------------

  private settingsPage(): Response {
    const rows = [...this.grants.values()]
      .map((g) => {
        const account = this.accounts.find((a) => a.id === g.accountId);
        const action = g.revoked
          ? "revoked"
          : `<form method="post" action="/settings/revoke"><input type="hidden" name="grant" value="${escapeHtml(g.id)}"><button>Revoke</button></form>`;
        return `<tr><td>${escapeHtml(account?.name ?? g.accountId)}</td><td>${escapeHtml(g.clientId)}</td><td><code>${escapeHtml(g.scope)}</code></td><td>${action}</td></tr>`;
      })
      .join("");
    return page(
      "Authorized applications",
      `${rows ? `<table><thead><tr><th>Account</th><th>Application</th><th>Access</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : "<p>No application has been authorized yet.</p>"}<form method="post" action="/settings/expire"><p><button>Expire every access token now</button></p></form><form method="post" action="/settings/refuse"><p><button>${this.refuseDocuments ? "Serve documents again" : "Refuse every request for documents (tokens still verify)"}</button></p></form>`,
    );
  }
}

function summary(document: FakeDocument) {
  return {
    id: document.id,
    path: document.path,
    title: document.title,
    version: document.version ?? sha256(document.content).slice(0, 12),
    bytes: Buffer.byteLength(document.content),
  };
}
