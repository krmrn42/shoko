# Shoko: MCP server and auth research

Researched 2026-11-21. All URLs were fetched on that date unless noted.

Scope: what Shoko's remote MCP server and OAuth authorization server must expose for Claude, ChatGPT, Cursor and VS Code; which auth library to use; agent identities and headless auth; where the MCP endpoint runs; launch sign-in methods; the "give your agent this link" page; and a security checklist.

## How to read the evidence labels

- **[D]**: stated in a primary document. The link is next to the claim.
- **[S]**: checked in the published package source (the npm tarball) or in a live metadata document fetched with `curl`. The package and version are named.
- **[I]**: my inference or recommendation. Not stated by a source. Verify it in the spike.
- **[3P]**: third-party source (blog, community guide). Lower confidence.

---

## 0. Headline

1. **The MCP spec changed twice in 12 months.** The current revision is **2026-07-28**. It removed sessions and the `initialize` handshake, and deprecated Dynamic Client Registration (DCR) in favour of Client ID Metadata Documents (CIMD) [D](https://modelcontextprotocol.io/specification/2026-07-28/changelog). Claude's connector docs still list only the 2025-03-26, 2025-06-18 and 2025-11-25 authorization specs [D](https://claude.com/docs/connectors/building.md). So Shoko must serve **both protocol eras** from one stateless endpoint, and support **both CIMD and DCR**.
2. **Recommended auth library: Better Auth** (MIT, self-hosted, `better-auth@1.7.27`) with `organization`, `jwt`, `@better-auth/mcp` (the OAuth 2.1 authorization server for MCP), `@better-auth/cimd`, and DCR switched on as a fallback. **Fallback: WorkOS AuthKit.**
3. **Agents** get first-class `agent_identity` rows. Headless agents authenticate with **org-scoped API keys sent as `Authorization: Bearer`**. Claude and ChatGPT do not support `client_credentials` [D](https://claude.com/docs/connectors/building/authentication.md) [D](https://developers.openai.com/apps-sdk/build/auth). Add `client_credentials` later for agent frameworks that speak the MCP client-credentials extension.
4. **RBAC is resolved on every request** from the database: principal → groups → libraries, then intersected with the libraries chosen on the consent screen. Never put the library list in the token.
5. **The MCP endpoint is `https://mcp.stillshoko.com/mcp`.** It runs as a separate small Cloud Run service (Hono plus `@modelcontextprotocol/server` v2) that shares a workspace package with the Next.js app. This matches the hosting doc (`kb/research/gcp-hosting-and-cost.md`). The authorization server lives in the Next.js `web` service at `https://stillshoko.com`.

---

## Sources and versions

| Source | Version or date | URL |
|---|---|---|
| MCP spec, current revision | 2026-07-28 ("current") | https://modelcontextprotocol.io/specification/versioning |
| MCP authorization (current) | 2026-07-28 | https://modelcontextprotocol.io/specification/latest/basic/authorization |
| MCP client registration | 2026-07-28 | https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration |
| MCP AS discovery | 2026-07-28 | https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery |
| MCP auth security considerations | 2026-07-28 | https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations |
| MCP Streamable HTTP | 2026-07-28 | https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http |
| MCP versioning and compatibility | 2026-07-28 | https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning |
| MCP changelogs | 2025-06-18, 2025-11-25, 2026-07-28 | `.../specification/<rev>/changelog` |
| MCP 2025-03-26 authorization | 2025-03-26 (final) | https://modelcontextprotocol.io/specification/2025-03-26/basic/authorization |
| MCP auth extensions (client credentials, enterprise-managed) | Stable, 2026-07-28 | https://github.com/modelcontextprotocol/ext-auth |
| SEP-2127 MCP Server Cards | Final (extension) | https://modelcontextprotocol.io/seps/2127-mcp-server-cards.md |
| Claude: build an MCP server | undated, fetched 2026-11-21 | https://claude.com/docs/connectors/building.md |
| Claude: authentication for connectors | undated, fetched 2026-11-21 | https://claude.com/docs/connectors/building/authentication.md |
| Claude: lazy authentication | undated, fetched 2026-11-21 | https://claude.com/docs/connectors/building/lazy-authentication.md |
| Claude Code MCP docs | undated, mentions v2.1.265 | https://code.claude.com/docs/en/mcp |
| Claude Code CIMD (live JSON) | fetched 2026-11-21 | https://claude.ai/oauth/claude-code-client-metadata |
| OpenAI Apps SDK auth | undated, references 2026-07-28 | https://developers.openai.com/apps-sdk/build/auth |
| OpenAI developer mode | undated | https://developers.openai.com/api/docs/guides/developer-mode.md |
| ChatGPT CIMD (live JSON) | fetched 2026-11-21 | https://chatgpt.com/oauth/client.json |
| VS Code CIMD (live JSON) | fetched 2026-11-21 | https://vscode.dev/oauth/client-metadata.json |
| Cursor MCP docs | undated | https://cursor.com/docs/context/mcp |
| TS SDK v2 serving guide | `@modelcontextprotocol/server@2.4.0` (2026-10-23) | https://ts.sdk.modelcontextprotocol.io/v2/serving/http |
| TS SDK v1 | `@modelcontextprotocol/sdk@1.32.2` (2026-10-23) | npm |
| `mcp-handler` (Vercel) | 2.4.0 (2026-11-12), peer `@modelcontextprotocol/server@^2` | npm |
| Better Auth | `better-auth@1.7.27` (2026-11-20) | https://www.better-auth.com |
| Better Auth MCP / CIMD / OAuth provider / API key | `@better-auth/{mcp,cimd,oauth-provider,api-key}@1.7.27` | npm + https://www.better-auth.com/docs/plugins/mcp |
| node `oidc-provider` | 9.15.1 (2026-11-20) | npm |
| Auth.js | `next-auth@4.24.15` latest, `5.0.0-beta.32` | npm, https://better-auth.com/blog/authjs-joins-better-auth |
| WorkOS AuthKit MCP | undated | https://workos.com/docs/authkit/mcp, https://workos.com/pricing |
| Clerk MCP | `@clerk/mcp-tools@1.0.0`, `@clerk/nextjs@7.10.7` | https://clerk.com/docs/nextjs/guides/development/mcp/build-mcp-server |
| Stytch Connected Apps | undated | https://stytch.com/docs/connected-apps/guides/mcp-auth-overview |
| Supabase OAuth 2.1 server | beta | https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication |

---

## 1. What the remote MCP server must expose

### 1.1 How MCP authorization changed, 2025 to 2026

| Revision | What changed for auth and transport | Source |
|---|---|---|
| 2025-03-26 | First OAuth 2.1 profile. The MCP server could itself be the authorization server (AS). Clients looked up RFC 8414 metadata at the **MCP server's origin root**, with fallbacks `/authorize`, `/token`, `/register`. DCR was SHOULD. PKCE was required. | [D](https://modelcontextprotocol.io/specification/2025-03-26/basic/authorization) |
| 2025-06-18 | MCP servers became **OAuth resource servers**. They must publish RFC 9728 Protected Resource Metadata (PRM) that points to the AS. Clients **must** send the RFC 8707 `resource` parameter. `MCP-Protocol-Version` header required. | [D](https://modelcontextprotocol.io/specification/2025-06-18/changelog) |
| 2025-11-25 | **CIMD added** as the recommended registration mechanism. OpenID Connect Discovery accepted as AS metadata. `scope` in `WWW-Authenticate` and step-up via 403 `insufficient_scope`. `WWW-Authenticate` made optional, with fallback to `.well-known` probing. | [D](https://modelcontextprotocol.io/specification/2025-11-25/changelog) |
| **2026-07-28 (current)** | **DCR deprecated** (kept for backward compatibility). **Sessions and `Mcp-Session-Id` removed**, **`initialize` handshake removed**, GET stream removed, SSE resumability removed. New mandatory `server/discover` RPC. New required headers `Mcp-Method` and `Mcp-Name`. AS SHOULD return `iss` (RFC 9207) and clients MUST validate it. DCR clients MUST send `application_type`. Client credentials are bound to an issuer. | [D](https://modelcontextprotocol.io/specification/2026-07-28/changelog) |

### 1.2 Endpoint and metadata list for Shoko

Hosts (these match the hosting doc): `stillshoko.com` runs the Next.js `web` service, which includes the AS. `mcp.stillshoko.com` runs the `mcp` service.

The issuer depends on one spike result, marked below. Option A: set Better Auth's JWT `issuer` to `https://stillshoko.com`, so RFC 8414 metadata sits at the plain root well-known path. Option B, the default: the issuer is `https://stillshoko.com/api/auth` and uses path-inserted well-known URLs. Better Auth reads `opts.jwt.issuer ?? baseURL` [S] (`@better-auth/oauth-provider@1.7.27`, `authServerMetadata()`), and its docs show the path-inserted Next.js route for the default case [D](https://www.better-auth.com/docs/plugins/oauth-provider). Prefer option A [I]: every client generation then finds metadata at the most common path.

**MCP service (`https://mcp.stillshoko.com`):**

| Method and path | Purpose | Requirement |
|---|---|---|
| `POST /mcp` | MCP endpoint, Streamable HTTP. Stateless and dual-era: serves 2026-07-28 natively and 2025-era clients statelessly. | Single POST endpoint is MUST [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) |
| `GET`/`DELETE /mcp` | Answer `405 Method Not Allowed`. | SHOULD for modern-only servers. The SDK default does this for legacy clients too [D](https://ts.sdk.modelcontextprotocol.io/v2/serving/legacy-clients) |
| `GET /.well-known/oauth-protected-resource/mcp` | RFC 9728 PRM, path-suffixed form. Clients try this first. | MUST implement PRM [D](https://modelcontextprotocol.io/specification/latest/basic/authorization). Claude probes this path first [D](https://claude.com/docs/connectors/building/authentication.md) |
| `GET /.well-known/oauth-protected-resource` | The same PRM at the root, as the second fallback. | [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery) |
| `GET /.well-known/oauth-authorization-server` | **Compat mirror** of the AS metadata, for 2025-03-26-era clients that look on the MCP origin. | [I], based on [D](https://modelcontextprotocol.io/specification/2025-03-26/basic/authorization). The TS SDK's `mcpAuthMetadataRouter` also mirrors it [D](https://ts.sdk.modelcontextprotocol.io/v2/serving/authorization) |
| `GET /` | Short `text/markdown` pointer to the agent setup page (section 6). | [I] |
| `GET /mcp/server-card` | Optional SEP-2127 Server Card. Low priority. | [D](https://modelcontextprotocol.io/seps/2127-mcp-server-cards.md) |

PRM document (exact field values) [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery), [D](https://claude.com/docs/connectors/building/authentication.md):

```json
{
  "resource": "https://mcp.stillshoko.com/mcp",
  "authorization_servers": ["https://stillshoko.com"],
  "scopes_supported": ["libraries:read"],
  "bearer_methods_supported": ["header"],
  "resource_name": "Shoko",
  "resource_documentation": "https://stillshoko.com/connect.md"
}
```

- `resource` must equal **exactly** the URL the user pastes, including the path [D](https://claude.com/docs/connectors/building/authentication.md).
- Claude uses **only the first** `authorization_servers` entry [D](https://claude.com/docs/connectors/building/authentication.md).
- Do not put `offline_access` in PRM `scopes_supported` [D](https://modelcontextprotocol.io/specification/latest/basic/authorization).

**Authorization server (`https://stillshoko.com`, in the `web` service):**

| Path (option A issuer) | Purpose | Requirement |
|---|---|---|
| `GET /.well-known/oauth-authorization-server` | RFC 8414 metadata. With option B: `/.well-known/oauth-authorization-server/api/auth`. | The AS MUST offer RFC 8414 **or** OIDC Discovery [D](https://modelcontextprotocol.io/specification/latest/basic/authorization) |
| `GET /.well-known/openid-configuration` | OIDC Discovery, which Better Auth also serves. Optional, but if served it must include `code_challenge_methods_supported`. | [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations) |
| `GET /api/auth/oauth2/authorize` | Authorization endpoint (PKCE S256 only). | [S] `@better-auth/oauth-provider` |
| `POST /api/auth/oauth2/token` | Token endpoint. Must accept `application/x-www-form-urlencoded`. Return `invalid_grant` for dead refresh tokens. | [D](https://claude.com/docs/connectors/building/authentication.md) |
| `POST /api/auth/oauth2/register` | DCR (RFC 7591), **fallback only**. JSON body. | [D](https://claude.com/docs/connectors/building/authentication.md) |
| `GET /api/auth/jwks` | JWKS for verifying the RFC 9068 JWT access tokens. | [S] |
| `POST /api/auth/oauth2/revoke`, `/oauth2/introspect` | RFC 7009 revocation, RFC 7662 introspection. | [S] |
| `GET /api/auth/oauth2/userinfo` | OIDC UserInfo (ChatGPT asks for OIDC scopes when they are advertised). | [D](https://developers.openai.com/apps-sdk/build/auth) |
| `/sign-in`, `/consent`, `/connect/choose-org` | Next.js UI pages: login, consent (shows libraries), and the post-login org and library picker. | [S] `loginPage`, `consentPage`, `postLogin` options |

Required AS metadata fields. Better Auth 1.7.27 emits all of them when `cimd()` is installed [S] (`authServerMetadata()` / `buildAuthServerMetadata()`):

```json
{
  "issuer": "https://stillshoko.com",
  "authorization_endpoint": "https://stillshoko.com/api/auth/oauth2/authorize",
  "token_endpoint": "https://stillshoko.com/api/auth/oauth2/token",
  "registration_endpoint": "https://stillshoko.com/api/auth/oauth2/register",
  "jwks_uri": "https://stillshoko.com/api/auth/jwks",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token", "client_credentials"],
  "code_challenge_methods_supported": ["S256"],
  "token_endpoint_auth_methods_supported": ["none", "client_secret_basic", "client_secret_post", "private_key_jwt"],
  "authorization_response_iss_parameter_supported": true,
  "client_id_metadata_document_supported": true,
  "scopes_supported": ["openid", "profile", "email", "offline_access", "libraries:read"]
}
```

Why each field matters:

- `code_challenge_methods_supported` must contain `S256`. Without it, spec-compliant clients **must refuse** [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations), and ChatGPT treats the server as unsupported [D](https://developers.openai.com/apps-sdk/build/auth).
- `client_id_metadata_document_supported: true` **and** `"none"` in `token_endpoint_auth_methods_supported` are both required before Claude uses CIMD. Otherwise Claude falls back to DCR [D](https://claude.com/docs/connectors/building/authentication.md).
- `authorization_response_iss_parameter_supported: true`, with `iss` returned on every response (errors included), makes ChatGPT use the **stable** redirect URI `https://chatgpt.com/connector_platform_oauth_redirect`. Otherwise it uses a per-callback-ID URI [D](https://developers.openai.com/apps-sdk/build/auth). Better Auth hardcodes this to `true` [S].
- `offline_access` in AS `scopes_supported` makes Claude request it and get a refresh token [D](https://claude.com/docs/connectors/building/authentication.md).
- ChatGPT requests every advertised OIDC scope by default, so every advertised scope must be allowed for CIMD and DCR clients [D](https://developers.openai.com/apps-sdk/build/auth).

### 1.3 WWW-Authenticate behaviour

| Situation | Response | Source |
|---|---|---|
| No token, invalid token or expired token on `POST /mcp` | `401` + `WWW-Authenticate: Bearer resource_metadata="https://mcp.stillshoko.com/.well-known/oauth-protected-resource/mcp", scope="libraries:read"` (add `error="invalid_token"` when a token was presented) | [D](https://modelcontextprotocol.io/specification/latest/basic/authorization), [D](https://claude.com/docs/connectors/building/lazy-authentication.md) |
| Token valid but missing a scope | `403` + `WWW-Authenticate: Bearer error="insufficient_scope", scope="...", resource_metadata="..."`. Name **all** needed scopes in one challenge. | [D](https://modelcontextprotocol.io/specification/latest/basic/authorization) |
| Token valid, but the library is not accessible | **`200` with a tool error** (`isError: true`, "library not found or not accessible"). **Not** a 403: a 403 `insufficient_scope` starts a reauthorization loop in Claude, and any other 403 is a terminal error [D](https://claude.com/docs/connectors/building/lazy-authentication.md). | [I] |

Rules:

- Claude starts sign-in **only on an HTTP 401**. It ignores `WWW-Authenticate` on a `200`. The check must run **before** the MCP SDK handles the request, because anything a tool handler returns is wrapped in a 200 [D](https://claude.com/docs/connectors/building/lazy-authentication.md).
- Require auth for every method, including `tools/list` and `server/discover`. Shoko has no anonymous tools, so lazy auth gains nothing [I]. ChatGPT's "mixed" mode is not needed either [D](https://developers.openai.com/api/docs/guides/developer-mode.md).
- Errors from the AS must be RFC 6749 codes: `invalid_grant`, not `invalid_request` [D](https://claude.com/docs/connectors/building/authentication.md).

### 1.4 Token audience validation

- MCP servers **MUST** validate that the token was issued for them (RFC 8707 audience), **MUST** reject tokens for other resources, and **MUST NOT** pass tokens through to upstream APIs [D](https://modelcontextprotocol.io/specification/latest/basic/authorization).
- Validate the signature against the JWKS, `iss` (exact), `aud` (contains `https://mcp.stillshoko.com/mcp`), `exp`/`nbf`, and the scope. ChatGPT [D](https://developers.openai.com/apps-sdk/build/auth) and Claude [D](https://claude.com/docs/connectors/building/lazy-authentication.md) list the same checks.
- Accept the audience **with or without one trailing slash**. The SDK's `expectedResource` ignores one trailing slash [D](https://ts.sdk.modelcontextprotocol.io/v2/serving/authorization). A Better Auth production deployment (Reactive Resume) lists the slash variants explicitly [S] (github.com/reactive-resume/reactive-resume `packages/auth/src/config.ts`).
- **Gotcha:** if a client omits `resource`, Better Auth's OAuth provider issues an **opaque** token, not a JWT. Reactive Resume rejects such authorize requests with `invalid_target` for that reason [S] (same file). `mcp()` "links that resource to newly registered clients" [S] (`@better-auth/mcp` d.ts). Test this per client [I].
- Better Auth's `requireMcpAuth(auth, handler, { resource })` checks the signature, issuer, audience and expiry against in-process JWKS, and returns the RFC 9728 401 or 403 `insufficient_scope` [S] (`@better-auth/mcp@1.7.27`). In the separate `mcp` service, either construct the same `auth` from the shared package (keys are read from the DB, with no HTTP call to `web`), or use `createMcpProtectedRequestHandler({ issuer, audience, jwksUrl })` [S]. Prefer the in-process option. Otherwise a cold `mcp` instance must wake the `web` service to fetch the JWKS [I].

### 1.5 Registration: which client uses what

| Client | Preferred | Fallbacks | Redirect URIs to accept | Source |
|---|---|---|---|---|
| claude.ai, Claude Desktop, mobile, Cowork | **CIMD** (Anthropic-hosted document), only when the AS advertises CIMD **and** `none` | DCR. Customer-entered client ID/secret. `oauth_anthropic_creds` (directory listings only) | `https://claude.ai/api/mcp/auth_callback` (a later claude.com variant has been mentioned; allowlist both if restricting) | [D](https://claude.com/docs/connectors/building/authentication.md), [3P] search summary of support.claude.com |
| Claude Code | **CIMD** `https://claude.ai/oauth/claude-code-client-metadata` (public client, `token_endpoint_auth_method: none`) | DCR. `--client-id` + `--callback-port` | `http://localhost/callback` and `http://127.0.0.1/callback`, **any port** | [D](https://code.claude.com/docs/en/mcp), [S] live JSON |
| ChatGPT (and Codex) | **CIMD** `https://chatgpt.com/oauth/client.json`; `none` or `private_key_jwt` (JWKS at `https://chatgpt.com/oauth/jwks.json`) | DCR (registers once per connection). Static credentials | `https://chatgpt.com/connector_platform_oauth_redirect` (when `iss` is supported), else `https://chatgpt.com/connector/oauth/{callback_id}` | [D](https://developers.openai.com/apps-sdk/build/auth), [S] live JSON |
| VS Code | **CIMD** `https://vscode.dev/oauth/client-metadata.json` (`application_type: native`) | DCR. Configured `clientId` | `http://127.0.0.1:33418/`, `https://vscode.dev/redirect` | [S] live JSON, [3P] Zuplo on precedence |
| Cursor | **DCR** (public client) | Static `CLIENT_ID` in `mcp.json` `auth` | `https://www.cursor.com/agents/mcp/oauth/callback`, `http://localhost:8787/callback` | [D](https://cursor.com/docs/context/mcp) (CIMD not mentioned) |

**Conclusion [I]:** enable **CIMD (primary) and DCR (fallback)**. Pre-registration is not needed for launch. Cursor is the reason DCR cannot be dropped yet. Claude recommends CIMD over DCR for high-traffic servers, because DCR registers a new client on every fresh connection [D](https://claude.com/docs/connectors/building/authentication.md).

Watch item: ChatGPT's CIMD document lists `private_key_jwt` as its singular preference and includes the `urn:ietf:params:oauth:grant-type:jwt-bearer` grant [S]. Better Auth's CIMD path intersects grant types and accepts same-origin `jwks_uri` [S] (`resolveMutuallySupportedGrantTypes`, same-origin key check in `authorize-*.mjs`). Still, run a live ChatGPT connect in the spike [I].

### 1.6 Stateless or stateful Streamable HTTP, and Cloud Run

- In 2026-07-28 **there are no sessions**. Every request carries its protocol version and capabilities in `_meta`. A broken stream loses the request, and the client re-issues it [D](https://modelcontextprotocol.io/specification/2026-07-28/changelog).
- 2025-era clients still send `initialize`. A **dual-era** server may serve both on one endpoint [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning).
- The SDK v2 `createMcpHandler(factory)` is stateless. It builds a fresh server per request, and its default `legacy: 'stateless'` serves 2025-era clients without sessions (GET/DELETE return 405) [D](https://ts.sdk.modelcontextprotocol.io/v2/serving/legacy-clients). It "scales horizontally as-is" [D](https://ts.sdk.modelcontextprotocol.io/v2/serving/http).
- **Do not follow the Better Auth MCP doc's `legacy: "reject"` example.** It makes the endpoint modern-only [D](https://www.better-auth.com/docs/plugins/mcp), which would lock out any client still on the 2025-era protocol. Claude's docs name only 2025-era auth specs [D](https://claude.com/docs/connectors/building.md). Keep the default `'stateless'` [I].
- Use `responseMode: 'json'` [D](https://ts.sdk.modelcontextprotocol.io/v2/serving/http). Search tools need neither progress notifications nor `subscriptions/listen`, and Claude does not support resource subscriptions or sampling anyway [D](https://claude.com/docs/connectors/building.md). Plain JSON avoids SSE buffering and idle-timeout problems behind Cloudflare and Cloud Run [I].
- **What works on Cloud Run with scale to zero:** stateless POST and JSON, any instance, no sticky sessions, no Redis [I, from the docs above]. Cloud Run supports streamed responses if needed later [D](https://docs.cloud.google.com/run/docs/triggering/https-request). A stateful 2025-style deployment with `Mcp-Session-Id` would need sticky routing or a shared session store. Do not build that.
- **Keep the discovery and token endpoints fast.** Claude waits **10 s** for discovery, registration and token endpoints, and **30 s** for refresh [D](https://claude.com/docs/connectors/building/authentication.md). Cloud Run queues requests during a cold start for up to max(10 s, 3.5 × average startup) [D](https://docs.cloud.google.com/run/docs/tips/general). Turn on startup CPU boost. A Next.js cold start of about 1 to 3 s [I, estimate in the hosting doc] fits, but measure it.
- Claude caches PRM and AS metadata globally for about 5 minutes. Discovery changes therefore take about 5 minutes to reach users [D](https://claude.com/docs/connectors/building/lazy-authentication.md).
- Claude's limits: about 150,000 characters per tool result on claude.ai, 25,000 tokens by default in Claude Code, and 240 s per tool call [D](https://claude.com/docs/connectors/building.md). Size search results to fit.

```mermaid
sequenceDiagram
    autonumber
    participant C as MCP client (Claude / ChatGPT / VS Code)
    participant M as mcp.stillshoko.com (resource server)
    participant A as stillshoko.com (Better Auth AS)
    participant U as User browser
    C->>M: POST /mcp (no token)
    M-->>C: 401 WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp", scope="libraries:read"
    C->>M: GET /.well-known/oauth-protected-resource/mcp
    M-->>C: {resource, authorization_servers:["https://stillshoko.com"]}
    C->>A: GET /.well-known/oauth-authorization-server
    A-->>C: metadata (S256, CIMD + none, iss supported, registration_endpoint)
    alt CIMD (Claude, ChatGPT, VS Code)
        C->>U: open /oauth2/authorize?client_id=https://client.example/metadata.json&resource=...&code_challenge=...
        A->>C: GET client_id URL (fetch metadata, validate redirect_uri)
    else DCR (Cursor)
        C->>A: POST /oauth2/register
        A-->>C: client_id
        C->>U: open /oauth2/authorize?client_id=...&resource=...
    end
    U->>A: sign in, pick org, consent (shows libraries)
    A-->>U: redirect to client callback with code and iss
    C->>A: POST /oauth2/token (code_verifier, resource)
    A-->>C: JWT access token (aud=https://mcp.stillshoko.com/mcp, org, grant), rotating refresh token
    C->>M: POST /mcp Authorization: Bearer JWT
    M->>M: verify sig/iss/aud/exp, then load principal libraries from DB
    M-->>C: tool result
```

---

## 2. Auth library choice

### 2.1 Criteria and evaluation

Criteria: $0 at idle; works with plain Postgres (Neon); no vendor lock on the **token path** (the AS that every connector is bound to); orgs and invitations; effort for a small team; evidence it works with Claude's connector flow.

| Option | $0 idle | Plain Postgres | Token-path lock | Orgs + invites | MCP AS: CIMD / DCR / audience | Machine auth | Effort | Proven with Claude |
|---|---|---|---|---|---|---|---|---|
| **Better Auth** 1.7.27 + `@better-auth/mcp`, `cimd`, `oauth-provider`, `organization`, `api-key` | Yes. Library in your own process [D] | Yes (Kysely, Drizzle, Prisma adapters) [S] | **None.** Our keys, our DB, MIT [I] | Yes. Default roles **owner/admin/member**, invitations, teams, dynamic access control. `sendInvitationEmail` is optional [S] | CIMD via `cimd()` (MCP 2026-07-28 profile), DCR opt-in, RFC 8707 audience binding, PRM, `iss`, rotating refresh, DPoP, introspection, revocation [S][D](https://www.better-auth.com/docs/plugins/mcp) | `client_credentials` grant [S]. API keys owned by user or organization [S] | Medium. We build the login, consent and org-picker pages | **Partly.** Reactive Resume runs Better Auth `oauthProvider` + DCR + `apiKey` in production for MCP clients, with comments about Cursor and Claude Code [S] (repo code, 2026-11). No evidence found for the newer `@better-auth/mcp` + `cimd` pair with Claude |
| Auth.js (NextAuth) | Yes | Yes | n/a | **No orgs** | **No AS at all.** We would add a second system | No | High (two auth stacks) | No |
| WorkOS AuthKit | Yes, free to **1M MAU** [D](https://workos.com/pricing) | Users live at WorkOS. Our DB holds groups and libraries | **Yes.** Tokens come from the AuthKit domain. Custom domain is **$99/mo** [D](https://workos.com/pricing) | Yes (strong B2B) | CIMD (dashboard toggle) + DCR, resource indicators set `aud` [D](https://workos.com/docs/authkit/mcp) | M2M Connect apps (pricing not on page) | **Low** | Marketed heavily for MCP. Not independently verified [I] |
| Clerk | Yes, Hobby: 50k MRU, 100 orgs [3P](https://clerk.com/pricing) | Users at Clerk | Yes | Yes | CIMD via "Allow public clients", `aud` check in `withClerkMcpAuth` [D](https://clerk.com/docs/nextjs/guides/development/mcp/build-mcp-server) | M2M tokens and API keys (Hobby quotas) [3P] | Low | Not verified |
| Stytch (Connected Apps) | Yes, 10k MAU, unlimited B2B orgs [D](https://stytch.com/pricing) | Users at Stytch | Yes | Yes (B2B) | DCR opt-in. CIMD in **beta**. Consent page hosted in your app. The FastMCP example sets audience to the project ID, not the resource [D](https://stytch.com/docs/connected-apps/guides/mcp-auth-overview) | 1,000 M2M tokens free [D](https://stytch.com/pricing) | Low to medium | Not verified |
| Supabase Auth | OAuth server free **during beta** | Ties the DB to Supabase | Yes | **No orgs** (roll your own) | DCR. CIMD and audience not documented. A reported bug rejects custom-scheme redirects [D](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication), [3P] GitHub issue | No | Medium | Not verified |
| Roll your own: `oidc-provider` 9.15.1 | Yes | Adapter required | None | **No** (still need a human-auth library) | Very mature, MIT. CIMD is an **experimental, ack-gated** feature flag [S] (`lib/helpers/defaults.js`) | `client_credentials` | High. Koa-based, awkward inside Next.js [I] | Not verified |
| Roll your own: MCP SDK AS helpers | Yes | n/a | None | No | `mcpAuthRouter` / `ProxyOAuthServerProvider` are **frozen** in `@modelcontextprotocol/server-legacy/auth`. The SDK recommends a dedicated IdP [D](https://ts.sdk.modelcontextprotocol.io/v2/serving/authorization) | No | High | n/a |

Notes on maturity and naming, since these plugins were reworked:

- In 1.7.x the old in-core `oidcProvider` and `mcp` plugins are **gone from `better-auth/plugins`**. The export list has no `mcp` or `oidc-provider` entry [S] (`better-auth@1.7.27` `package.json` exports). The replacements are separate packages: `@better-auth/oauth-provider` (generic OAuth 2.1/OIDC AS), `@better-auth/mcp` (`mcp()` *is* `oauthProvider()` preconfigured for one MCP `resource`; never register both), and `@better-auth/cimd` (CIMD draft, first published 2026-04-15) [S] [D](https://www.better-auth.com/docs/plugins/mcp).
- `@better-auth/mcp` first published 2026-01-14 [S] (npm time). Reactive Resume moved from the old MCP plugin to `oauthProvider` because the old plugin was marked for deprecation [3P] (search summary of the repo history).
- Auth.js has been maintained by the Better Auth team since September 2025 (security fixes only). The v5 line has stayed in beta [D](https://better-auth.com/blog/authjs-joins-better-auth), [S] (npm dist-tags `beta: 5.0.0-beta.32`).
- Better Auth joined Vercel (blog post dated 2026-07-07). The library stays open source and framework-agnostic [D](https://better-auth.com/blog/better-auth-joins-vercel). For a self-hosted MIT library this is a governance risk, not a lock-in risk [I].

### 2.2 Recommendation

**Better Auth.** It is the only option that covers human login, organizations and invitations, and a spec-current MCP authorization server (CIMD, DCR, RFC 8707 audience binding, RFC 9207 `iss`, rotating refresh tokens) in one MIT library. It runs in our own Cloud Run process against Neon Postgres, so it costs nothing at idle and signs tokens with our own keys. Its OAuth provider already runs in production with real MCP clients (Reactive Resume), and its `postLogin` hook plus per-reference consent gives us the "choose organization and libraries" step that Shoko's consent screen needs [S] (`postLogin.consentReferenceId`, `customAccessTokenClaims`).

Plugin set [S] [D]:

- `better-auth` core: email and password, sessions.
- `organization()`: owner/admin/member roles, invitations.
- `jwt()`: signs RFC 9068 access tokens. Per the docs, set `disabledPaths: ["/token"]` and `disableSettingJwtHeader: true`.
- `mcp({ resource: "https://mcp.stillshoko.com/mcp", loginPage, consentPage, postLogin, scopes, customAccessTokenClaims, allowDynamicClientRegistration: true, allowUnauthenticatedClientRegistration: true, clientRegistrationDefaultApplicationType: "infer" })`.
- `cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" })`: SSRF-hardened fetch from `@better-auth/cimd/node`.
- Later: `@better-auth/passkey`, social providers.

**Fallback: WorkOS AuthKit.** Choose it if the Better Auth spike fails the client matrix in section 7.3. It is free to 1M MAU, has strong orgs and invitations, and supports both CIMD and DCR [D](https://workos.com/docs/authkit/mcp). The cost is token-path lock-in: switching AS later means every connector reconnects once, and a branded AS domain is $99/mo. Groups, libraries and agent identities stay in our DB either way [I].

---

## 3. Agent identities, headless auth and RBAC

### 3.1 Principals

| Principal | Created by | How it authenticates at `/mcp` | Identity in request |
|---|---|---|---|
| Human user (interactive agent: Claude, ChatGPT, Cursor, VS Code) | Self sign-up or invitation | OAuth authorization code + PKCE → JWT | `sub` = user ID; `org` = org chosen at consent; `grant` = connection grant ID |
| Agent identity (headless: CI, server-side frameworks, Claude Code in CI) | Org owner or admin in the dashboard | **API key** `shk_…` in `Authorization: Bearer` | Key → agent identity → org |
| Agent identity (later) | Admin creates an OAuth confidential client for the agent | `client_credentials` with `private_key_jwt` or `client_secret_basic`, per the MCP OAuth Client Credentials extension (Stable) [D](https://github.com/modelcontextprotocol/ext-auth/blob/main/specification/stable/oauth-client-credentials/2026-07-28/oauth-client-credentials.mdx) | `sub` = client ID → agent identity (client `metadata.agent_identity_id`) |

**Why API keys first [I]:**

- Every headless-capable client already supports a static header:
  - Claude Code: `--header` or `.mcp.json` `headers` with `${VAR}` expansion; a configured `Authorization` header disables OAuth [D](https://code.claude.com/docs/en/mcp).
  - Cursor: `headers` with `${env:VAR}` [D](https://cursor.com/docs/context/mcp).
  - VS Code: `headers` with a `promptString` input [D](https://code.visualstudio.com/docs/agents/reference/mcp-configuration).
  - Codex: `bearer_token_env_var` [D](https://docs.stripe.com/mcp).
- `client_credentials` support among clients is thin. Claude and ChatGPT explicitly do not support it [D](https://claude.com/docs/connectors/building/authentication.md) [D](https://developers.openai.com/apps-sdk/build/auth). It fits custom agent frameworks that can run a token request.
- Stripe takes the same approach with "agent API keys" for autonomous clients [D](https://docs.stripe.com/mcp). Linear also accepts API keys as bearer tokens [D](https://linear.app/docs/mcp).

**API key format and storage [I]:**

- Format: `shk_live_<22+ chars base62>`. The prefix enables GitHub secret scanning later.
- Store an HMAC-SHA-256 of the key with a server pepper, plus `last4`. Show the key once.
- Every key belongs to exactly one agent identity. Disabling the agent disables all its keys.
- Prefer our own `agent_api_key` table over `@better-auth/api-key`. The plugin's ownership model is `references: "user" | "organization"` [S], so the agent link would live in untyped `metadata`. A dedicated FK keeps the RBAC join and cascade semantics clean. If saving code matters more, the plugin with `references: "organization"` and `metadata.agentIdentityId` works and adds rate-limit fields [S].
- Claude's `static_headers` (an org-wide API key in custom connectors) is beta and limited, and treats the key as the org's, not a person's [D](https://claude.com/docs/connectors/building/authentication.md). Do not rely on it. Humans use OAuth.

### 3.2 Request pipeline in the `mcp` service

```mermaid
flowchart TD
    R[POST /mcp] --> O{Origin header present and not allowlisted?}
    O -- yes --> F403[403]
    O -- no --> B{Authorization: Bearer ...}
    B -- missing --> C401[401 + WWW-Authenticate resource_metadata, scope]
    B -- "shk_ prefix" --> K[hash, lookup agent_api_key, check not revoked or expired, agent active]
    B -- JWT --> J["verify sig via in-process JWKS, iss, aud = resource (one trailing slash allowed), exp, scope libraries:read"]
    K -- fail --> C401
    J -- fail --> C401
    K --> P[principal = agent, org = agent.org]
    J --> G[load connection_grant by grant claim, check not revoked, user still member of org]
    G -- fail --> C401
    G --> P2[principal = user, org = grant.org]
    P --> L[allowed = libraries via group_member to group_library, filtered by org]
    P2 --> L2[allowed = group libraries intersect grant.library_ids]
    L --> H[SDK handler.fetch with authInfo = principal, org, allowed]
    L2 --> H
    H --> T["tools validate each requested library_id is in allowed, namespace derived server-side"]
```

### 3.3 Enforcement at the tool layer [I]

- Tools: `list_libraries`, `search(query, library_ids?, top_k, filters?)`, `fetch(document_id)`. Mark all of them `readOnlyHint: true`, because ChatGPT treats tools without it as write actions that need confirmation [D](https://developers.openai.com/api/docs/guides/developer-mode.md). Deterministic `tools/list` order is a SHOULD [D](https://modelcontextprotocol.io/specification/2026-07-28/changelog).
- Compute the allowed library set **once per request** in the auth wrapper and pass it through `authInfo`. Tool handlers read only `ctx.http.authInfo` [D](https://ts.sdk.modelcontextprotocol.io/v2/serving/http).
- `search` with no `library_ids` searches all allowed libraries. With `library_ids`, each ID must be in the allowed set. Otherwise return a tool error that does not reveal whether the library exists.
- **Never accept a turbopuffer namespace, an org ID or a raw filter on `org_id` from tool arguments.** Derive the namespace as `org_<orgId>__lib_<libraryId>` (or similar) on the server.
- `fetch(document_id)`: resolve the document to its library first, check it is in the allowed set, then read.
- Do not embed library lists in tokens. Access must change when a group changes or a grant is revoked, without waiting up to 1 h for token expiry. Per-request DB checks cost about one indexed join on Neon. A 30 to 60 s in-instance cache keyed by (principal, org, grant) is acceptable.

### 3.4 Organization and library selection during OAuth [I], built on [S]

- Better Auth `postLogin.shouldRedirect` sends a user to `/connect/choose-org` when they belong to more than one org (or always, so they can narrow libraries).
- `postLogin.consentReferenceId` returns the chosen org ID, so consent is stored **per (user, client, org)** [S] (`oauth-DVZXNLyX.d.mts`).
- The consent page lists the client's identity, then the libraries the user can read in that org through their groups. The user can tick a subset, which is saved as `connection_grant.library_ids`.
- `customAccessTokenClaims({ user, referenceId, scopes, resources, metadata })` adds `org` and `grant` claims [S].
- One connector maps to one org. Alternative for later: per-org MCP URLs (`/o/{slug}/mcp`) with an audience per tenant, the pattern WorkOS describes [D](https://workos.com/docs/authkit/mcp). That needs a PRM and a registered resource per org. Not for launch.

### 3.5 Tables

Managed by Better Auth (names from source [S]): `user`, `session`, `account`, `verification`, `organization`, `member`, `invitation` (+ `team`, `teamMember` if enabled), `jwks`, `oauthClient`, `oauthResource`, `oauthClientResource`, `oauthAccessToken`, `oauthRefreshToken`, `oauthConsent`, `oauthClientAssertion`.

Shoko-owned (sketch [I]):

```sql
-- Libraries are the unit of access. Read-only, no finer grain.
create table library (
  id              text primary key,
  organization_id text not null references organization(id) on delete cascade,
  name            text not null,
  tpuf_namespace  text not null unique,          -- derived server-side, never client input
  created_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  unique (id, organization_id)                    -- target for composite FKs
);

create table agent_identity (
  id              text primary key,
  organization_id text not null references organization(id) on delete cascade,
  name            text not null,
  description     text,
  status          text not null default 'active' check (status in ('active','disabled')),
  created_by      text not null references "user"(id),
  created_at      timestamptz not null default now(),
  last_used_at    timestamptz,
  unique (id, organization_id),
  unique (organization_id, name)
);

create table agent_api_key (
  id                text primary key,
  agent_identity_id text not null,
  organization_id   text not null,
  key_hash          bytea not null unique,        -- HMAC-SHA-256(pepper, key)
  last4             text not null,
  created_by        text not null references "user"(id),
  created_at        timestamptz not null default now(),
  expires_at        timestamptz,
  revoked_at        timestamptz,
  last_used_at      timestamptz,
  foreign key (agent_identity_id, organization_id)
    references agent_identity(id, organization_id) on delete cascade
);

create table access_group (
  id              text primary key,
  organization_id text not null references organization(id) on delete cascade,
  name            text not null,
  unique (organization_id, name),
  unique (id, organization_id)
);

-- Polymorphic membership: exactly one of user_id / agent_identity_id.
create table group_member (
  group_id          text not null,
  organization_id   text not null,
  user_id           text references "user"(id) on delete cascade,
  agent_identity_id text,
  added_by          text references "user"(id),
  added_at          timestamptz not null default now(),
  check ((user_id is null) <> (agent_identity_id is null)),
  foreign key (group_id, organization_id) references access_group(id, organization_id) on delete cascade,
  foreign key (agent_identity_id, organization_id) references agent_identity(id, organization_id) on delete cascade
);
create unique index group_member_user  on group_member(group_id, user_id) where user_id is not null;
create unique index group_member_agent on group_member(group_id, agent_identity_id) where agent_identity_id is not null;
-- App rule: a user can be added only if a member row exists for (user, org).

create table group_library (
  group_id        text not null,
  library_id      text not null,
  organization_id text not null,
  granted_by      text references "user"(id),
  granted_at      timestamptz not null default now(),
  primary key (group_id, library_id),
  foreign key (group_id, organization_id)   references access_group(id, organization_id) on delete cascade,
  foreign key (library_id, organization_id) references library(id, organization_id)      on delete cascade
);

-- One row per OAuth connection (user + client + org); narrows libraries chosen on consent.
create table connection_grant (
  id              text primary key,               -- emitted as the `grant` claim
  user_id         text not null references "user"(id) on delete cascade,
  organization_id text not null references organization(id) on delete cascade,
  oauth_client_id text not null,                  -- Better Auth oauthClient.clientId (CIMD URL or DCR id)
  library_ids     text[],                         -- null = all libraries the user can read via groups
  created_at      timestamptz not null default now(),
  revoked_at      timestamptz
);

create table mcp_audit_event (
  id              bigserial primary key,
  organization_id text not null,
  principal_type  text not null check (principal_type in ('user','agent')),
  principal_id    text not null,
  oauth_client_id text,
  tool            text not null,
  library_ids     text[] not null,
  result_count    int,
  created_at      timestamptz not null default now()
);
```

The composite `(id, organization_id)` foreign keys make a cross-tenant grant impossible at the database level. A group in org A cannot reference a library in org B [I].

Effective access query (per request) [I]:

```sql
select distinct gl.library_id
from group_member gm
join group_library gl on gl.group_id = gm.group_id and gl.organization_id = gm.organization_id
join library l        on l.id = gl.library_id and l.deleted_at is null
where gm.organization_id = $org
  and (gm.user_id = $user_id or gm.agent_identity_id = $agent_id);
-- For users, also require: exists member(user_id=$user_id, organization_id=$org),
-- then intersect with connection_grant.library_ids when not null.
```

Open product question: should owners and admins read every library implicitly? Recommendation: no implicit read. Create an "Everyone" group on org creation and let admins grant libraries to it [I].

---

## 4. Where the MCP endpoint lives

| Factor | Route handler inside Next.js (`web`) | Separate small service (`mcp`: Hono or Node + SDK v2) |
|---|---|---|
| Cold start | Next.js standalone, about 1 to 3 s [I, hosting-doc estimate]. In front of every first tool call after idle | Lean image, likely well under 1 s [I] |
| First-time connect | One cold service covers PRM, AS and MCP | MCP and AS may both be cold. Interactive, so acceptable. The 10 s limits are per endpoint [D](https://claude.com/docs/connectors/building/authentication.md) |
| Streaming | Works in Next.js route handlers. Not needed (JSON mode) | Same |
| Code sharing | Trivial (same app) | Workspace packages: `@shoko/auth` (the Better Auth config builds the same `auth` in both), `@shoko/db`, `@shoko/mcp-tools`. The hosting doc already plans a separate `worker` service, so a monorepo is needed anyway [I] |
| Isolation | Web traffic spikes and MCP share caps and instances | Independent caps, concurrency, WAF and rate-limit rules [I] (hosting doc, section 1) |
| Token verification | In-process | In-process via the shared `auth` package reading JWKS from the DB. Avoid fetching JWKS over HTTP from `web`, which would wake it [S] (`requireMcpAuth` reads keys in-process) |
| Deploys | One | Two (plus `worker`) |

**Recommendation: a separate `mcp` Cloud Run service** at `mcp.stillshoko.com`, built on `@modelcontextprotocol/server` v2 `createMcpHandler(factory, { responseMode: 'json' })` (default `legacy: 'stateless'`) behind our auth wrapper, mounted in Hono through its fetch API [D](https://ts.sdk.modelcontextprotocol.io/v2/serving/http). The MCP code is a web-standard `(Request) => Response`, so the same package can also be mounted in a Next.js route handler for local development. Moving it later does not change the public URL, because Cloudflare routes by host [I]. `mcp-handler@2.4.0` (Vercel) wraps SDK v2 and runs dual-era, but adds little outside Next.js [S]. Use the SDK directly.

Container view (C4, level 2):

```mermaid
C4Container
    title Shoko auth and MCP, containers
    Person(human, "Org member", "Signs in, consents, manages groups")
    System_Ext(client, "MCP client", "Claude, ChatGPT, Cursor, VS Code")
    System_Ext(headless, "Headless agent", "CI or server-side framework with API key")
    System_Ext(cf, "Cloudflare", "DNS, TLS, WAF, rate limits, per-host origin rules")
    System_Boundary(shoko, "Shoko on Cloud Run") {
        Container(web, "web", "Next.js App Router", "Marketing, dashboard, Better Auth AS: /api/auth/*, /.well-known/oauth-authorization-server, sign-in, consent")
        Container(mcp, "mcp", "Hono + @modelcontextprotocol/server v2", "POST /mcp, PRM, auth wrapper, RBAC, tools")
        ContainerDb(db, "Postgres", "Neon", "Better Auth tables, orgs, groups, libraries, agent keys, grants")
    }
    System_Ext(tpuf, "turbopuffer", "Vector and full-text search, one namespace per library")
    Rel(human, cf, "HTTPS")
    Rel(client, cf, "OAuth + MCP over HTTPS")
    Rel(headless, cf, "MCP with Bearer shk_ key")
    Rel(cf, web, "stillshoko.com")
    Rel(cf, mcp, "mcp.stillshoko.com")
    Rel(web, db, "SQL")
    Rel(mcp, db, "SQL: keys, JWKS, RBAC")
    Rel(mcp, tpuf, "query namespaces derived server-side")
```

---

## 5. Human sign-in methods for launch

| Method | Third-party setup | Notes |
|---|---|---|
| Email + password | **None** | Better Auth core. Without an email provider there is **no email verification and no password reset**, so a forgotten password means a support ticket [I] |
| Passkeys (`@better-auth/passkey@1.7.27`) | **None** | WebAuthn, needs only the RP ID (`stillshoko.com`) [S] (package exists). Good second factor or passwordless option |
| Invitations by copyable link | **None** | `organization()` invitations work without `sendInvitationEmail`. The admin copies the link [S] |
| Magic link, email OTP, verification, reset | Transactional email provider: account, API key, SPF/DKIM/DMARC DNS records | The hosting doc recommends Resend free (3,000/mo, 100/day) on a `send.` subdomain |
| Google | Google Cloud console: OAuth consent screen (branding) + OAuth client with redirect `https://stillshoko.com/api/auth/callback/google` | Same GCP project as the rest of the infra. Basic scopes (`openid email profile`) [I] |
| GitHub | GitHub OAuth app (about 2 minutes) | Developer audience [I] |

**Recommended launch set [I]:**

1. Day one, with zero third-party work: **email + password**, invitation links, and optionally **passkeys**.
2. Before public sign-up opens: add **Resend** for email verification, password reset and invitation emails. Magic link then costs nothing extra. Also add **Google**, since the infra is already on GCP and most B2B buyers sign in with Google Workspace.
3. GitHub when developer users ask.

The OAuth authorize flow reuses the same `/sign-in` page, so every method works inside the Claude or ChatGPT connect popup [S] (`loginPage` option).

---

## 6. The "give your agent this link" page

### 6.1 How others do it

| Pattern | Who and how | Source |
|---|---|---|
| `llms.txt` at the site root: H1, blockquote summary, H2 link lists, `.md` twins of pages, `Link: rel="alternate" type="text/markdown"` | Proposal from 2024-09-03, v2 modified 2026-08-10 | [D](https://llmstxt.org/) |
| `claude mcp add --transport http <name> <url>`, then `/mcp` to authenticate. `.mcp.json` with `headers: {"Authorization": "Bearer ${VAR}"}` for keys | Stripe, Linear | [D](https://docs.stripe.com/mcp), [D](https://linear.app/docs/mcp), [D](https://code.claude.com/docs/en/mcp) |
| Cursor deep link `cursor://anysphere.cursor-deeplink/mcp/install?name=<n>&config=<base64(JSON)>` with config `{"url":"..."}` | Stripe, Linear | [D](https://cursor.com/docs/context/mcp/install-links), [D](https://docs.stripe.com/mcp) |
| VS Code `https://vscode.dev/redirect/mcp/install?name=<n>&config=<urlencoded {"type":"http","url":"..."}>`; CLI `code --add-mcp '{"name":..,"type":"http","url":..}'` | Stripe | [D](https://docs.stripe.com/mcp), [D](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) |
| Codex `codex mcp add <name> --url <url>`, `bearer_token_env_var` | Stripe | [D](https://docs.stripe.com/mcp) |
| ChatGPT: Plugins, "+", Add custom MCP server, URL, auth (developer mode / workspace permission) | OpenAI | [D](https://developers.openai.com/api/docs/guides/developer-mode.md) |
| "Agent setup" CLI and plugins that bundle MCP + skills (`stripe agent setup`) | Stripe | [D](https://docs.stripe.com/mcp) |
| MCP Server Card at `<mcp-url>/server-card` and an AI Catalog at `/.well-known/ai-catalog.json` | SEP-2127 Final (extension). The path is still contested in IETF drafts | [D](https://modelcontextprotocol.io/seps/2127-mcp-server-cards.md), [3P] search |
| `server/discover` and initialize `instructions` | Built into the protocol: tells a connected agent how to use the tools | [D](https://modelcontextprotocol.io/specification/2026-07-28/changelog) |

### 6.2 What Shoko should serve [I]

1. **`https://stillshoko.com/connect.md`** (`text/markdown`) is **the link users give their agent**. It is public, has no secrets, and is the same for every customer, because the tenant comes from the token. Contents, in order:
   - What Shoko is (2 lines) and the MCP URL `https://mcp.stillshoko.com/mcp`.
   - **Decision rule for the agent:** "If you run interactively with a browser available, use OAuth. If you run headless, ask the human for an agent API key created at `https://stillshoko.com/app/agents`, and read it from the environment variable `SHOKO_API_KEY`. Never ask the user to paste a key into chat."
   - Per-client steps:
     - Claude (Customize → Connectors → Add custom connector → URL).
     - Claude Code: `claude mcp add --transport http shoko https://mcp.stillshoko.com/mcp`, then `/mcp`. Headless: a `.mcp.json` entry with `"headers": {"Authorization": "Bearer ${SHOKO_API_KEY}"}`.
     - Cursor: deep link and `mcp.json`.
     - VS Code: `code --add-mcp` and the redirect link.
     - ChatGPT steps.
     - Codex: `codex mcp add shoko --url ...` and `bearer_token_env_var = "SHOKO_API_KEY"`.
     - Generic JSON.
   - Tools reference: `list_libraries`, `search`, `fetch`, with arguments and limits.
   - **Verify step:** "call `list_libraries`; expect at least one library; if empty, ask an admin to add you or this agent to a group."
   - Troubleshooting: 401 loops, empty library list, a revoked key. A `Last updated` date and a version line.
2. **`https://stillshoko.com/connect`** (HTML) carries the same content for humans, plus:
   - "Add to Cursor" and "Install in VS Code" buttons.
   - Copy buttons for the commands.
   - A **"Copy prompt for your agent"** button that copies: `Set up the Shoko MCP server for me by following https://stillshoko.com/connect.md`.
   - `<link rel="alternate" type="text/markdown" href="/connect.md">`.
3. **`https://stillshoko.com/llms.txt`** links to `connect.md` and the `.md` twins of the docs pages.
4. **`https://mcp.stillshoko.com/`** returns a `text/markdown` pointer to `connect.md`. An agent that only knows the MCP host can find the instructions there.
5. **Dashboard → Agents → New agent identity → Create key** shows the key once, plus a pre-filled headless snippet that uses the variable name, never the key value.
6. **MCP `instructions`** in the server's discover/initialize result: three lines on how to pick libraries and cite results.
7. Optional, later: `https://mcp.stillshoko.com/mcp/server-card` (SEP-2127) and a Claude Code plugin that bundles the MCP entry with a search skill.

---

## 7. Security checklist

### 7.1 Authorization server

- [ ] **Exact redirect URI matching** against registered or CIMD values [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations). The single exception is **port-agnostic loopback** for `127.0.0.1`, `[::1]` and `localhost` (RFC 8252 §7.3, plus Claude Code's `localhost`) [D](https://claude.com/docs/connectors/building/lazy-authentication.md). Better Auth strips loopback ports "based on node-oidc-provider" [S].
- [ ] **DCR hardening:**
  - `allowUnauthenticatedClientRegistration` is required for MCP clients, so: rate-limit `/oauth2/register` per IP, set `clientRegistrationDefaultScopes` to the minimum, and allow only `https` or loopback redirects for web or native clients.
  - Garbage-collect DCR clients that have no consent after N days.
  - **Never `skipConsent`** for DCR or CIMD clients [D](https://www.better-auth.com/docs/plugins/mcp) [I].
- [ ] **CIMD hardening:** SSRF-safe fetch (block private and link-local IPs, cap the size, apply timeouts, respect cache headers) [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations). Better Auth ships a hardened Node fetch with DNS-lookup limits and abort codes [S] (`ERR_CIMD_*`). On the consent page, name the **host of the `client_id` URL**, not the self-asserted `client_name` [D](https://claude.com/docs/connectors/building/lazy-authentication.md).
- [ ] **Consent screen shows:**
  - Client host and redirect host (MUST [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations)).
  - A loopback-only warning (SHOULD).
  - The **org** and the **libraries** that will be readable, with optional narrowing.
  - "Read-only".
- [ ] **PKCE S256 only** [S]. **`iss` on every authorization response**, errors included [S] [D](https://developers.openai.com/apps-sdk/build/auth).
- [ ] **Token lifetimes [I]:**
  - Access token 1 h (the Better Auth default [S]). Revocation is effectively immediate anyway, because the MCP server checks the grant per request.
  - Refresh token 30 days, **rotating** (MUST for public clients [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations)).
  - Keep `mcp()`'s 30 s reuse window for retried refreshes [S].
  - Optionally cap the absolute session at 30 to 90 days. Stripe caps at 14 days [D](https://docs.stripe.com/mcp).
- [ ] Return `invalid_grant` for dead refresh tokens [D](https://claude.com/docs/connectors/building/authentication.md).
- [ ] The token endpoint accepts form-urlencoded. Registration accepts JSON [D](https://claude.com/docs/connectors/building/authentication.md).
- [ ] Rate-limit sign-in, token and register. Better Auth's limiter must use **database or secondary storage**, not memory: memory is per instance on Cloud Run [S] (`storage: "memory" | "database" | "secondary-storage"`) [I]. Add edge limits in Cloudflare (hosting doc).

### 7.2 Resource server (`mcp`)

- [ ] **Audience binding:**
  - `aud` must contain `https://mcp.stillshoko.com/mcp` (one trailing-slash variant allowed).
  - Exact `iss`.
  - Reject opaque or unknown tokens with a 401.
  - Never forward tokens upstream [D](https://modelcontextprotocol.io/specification/latest/basic/authorization).
- [ ] **Confused deputy:** Shoko is not an OAuth proxy to third-party APIs on the MCP side, so the spec's per-client consent rule for proxies does not apply directly [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations). The analogous risk is **connector OAuth** for data sources: never reuse an MCP token for a source API, and keep source tokens per org and per library [I].
- [ ] **Origin validation:** reject a present, non-allowlisted `Origin` with 403 (DNS-rebinding rule) [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http). The SDK handler does not check this for you [D](https://ts.sdk.modelcontextprotocol.io/v2/serving/http).
- [ ] **Header and body consistency:** the SDK enforces the `Mcp-Method`/`Mcp-Name` checks for modern requests [D](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http). Do not rate-limit or route on those headers for legacy-version requests [D] (same page).
- [ ] **Tenant isolation in tool calls:**
  - The namespace is derived server-side from (org, library).
  - The allowed set is computed per request.
  - Composite FKs block cross-org grants.
  - `fetch` resolves the document's library before reading.
  - Add a test suite that attempts cross-tenant IDs in every tool [I].
- [ ] **Not-found over forbidden:** tool errors must not confirm that a library or document exists in another org [I].
- [ ] **Per-principal rate limits and quotas** on `search` (for cost and abuse), plus Cloudflare rules on `mcp.stillshoko.com` [I].
- [ ] **API keys:** HMAC-hashed at rest, shown once, prefix for secret scanning, `last_used_at`, expiry, instant revocation, scoped to one agent and one org [I].
- [ ] **Logging:** never log `Authorization` headers, tokens, keys or query text by default. The audit table holds the principal, client, tool, library IDs and counts [I].
- [ ] **Origin lock:** `*.run.app` must reject requests that lack the Cloudflare origin secret header (hosting doc). Otherwise the WAF and rate limits are bypassable [I].
- [ ] **Prompt-injection hygiene:** indexed content returned to agents may contain injected instructions. Return content as data and keep tools read-only. Document the risk for customers [I].

### 7.3 Pre-launch client matrix (the spike) [I]

Run the full flow (connect, refresh after expiry, revoke, reconnect) for:

- claude.ai (CIMD path)
- Claude Desktop
- Claude Code: CIMD; DCR with CIMD switched off; API-key header
- ChatGPT developer mode (CIMD with `private_key_jwt`)
- Cursor (DCR)
- VS Code (CIMD)
- MCP Inspector

Check in each:

- Discovery metadata is fetched from Anthropic's egress range `160.79.104.0/21` without WAF blocks [D](https://claude.com/docs/connectors/building/authentication.md).
- Cold-start times stay under 10 s for discovery and token.
- A missing `resource` is handled.
- Trailing-slash audience variants are accepted.

---

## Decisions recommended

1. **Auth library: Better Auth 1.7.x**, self-hosted on Neon Postgres, with `organization()`, `jwt()`, `@better-auth/mcp` (`mcp()` as the only OAuth provider), `@better-auth/cimd` (profile `mcp-2026-07-28`) and DCR enabled as a fallback. **Fallback: WorkOS AuthKit.**
2. **Registration:** CIMD primary, DCR fallback (Cursor needs it), no pre-registration at launch. Advertise `client_id_metadata_document_supported`, `none`, `S256` and `authorization_response_iss_parameter_supported`.
3. **Endpoints:**
   - `POST https://mcp.stillshoko.com/mcp`
   - PRM at `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-protected-resource` on the MCP host
   - Compat AS-metadata mirror on the MCP host
   - AS metadata at `https://stillshoko.com/.well-known/oauth-authorization-server` (issuer `https://stillshoko.com`, if the spike confirms option A) plus `openid-configuration`
   - OAuth endpoints under `https://stillshoko.com/api/auth/oauth2/*`, JWKS at `/api/auth/jwks`
4. **Transport:** SDK v2 `createMcpHandler`, stateless, default `legacy: 'stateless'` (dual-era), `responseMode: 'json'`, POST only. Do **not** use `legacy: 'reject'`.
5. **Hosting:** a separate small `mcp` Cloud Run service (Hono + SDK v2) that shares `@shoko/auth`, `@shoko/db` and `@shoko/mcp-tools` with `web`. The AS lives in `web`. Startup CPU boost on, no min instances.
6. **Scopes:** one resource scope `libraries:read`, plus `openid profile email offline_access` on the AS. Access granularity comes from groups and consent, not scopes.
7. **Identity in tokens:** `sub`, `org`, `grant` claims. Libraries are resolved per request from the DB. Library denials are tool errors, not 403s.
8. **Headless:** `agent_identity` with HMAC-hashed `shk_` API keys as Bearer tokens now. `client_credentials` per the MCP extension later.
9. **Sign-in:** launch with email + password and invitation links (optionally passkeys). Add Resend (verification, reset, magic link) and Google before public sign-up.
10. **Agent setup:** `https://stillshoko.com/connect.md` as the single link to give agents, `/connect` for humans with deep links and a "copy prompt" button, `/llms.txt`, and a markdown pointer at `https://mcp.stillshoko.com/`.

## Open risks

1. **Newest Better Auth packages are unproven with Claude.** `@better-auth/cimd` was first published 2026-04-15 and `@better-auth/mcp` 2026-01-14. The production evidence (Reactive Resume) uses `oauthProvider` + DCR, not `mcp()` + `cimd()`. The spike in 7.3 decides this. The fallback is plain `oauthProvider()` with DCR (proven), or WorkOS.
2. **Protocol-era mismatch.** Claude documents only the 2025-era auth specs, while the SDK and Better Auth docs push 2026-07-28-only (`legacy: "reject"`). A mistaken "modern-only" config would break connectors silently. Pin dual-era behaviour with an integration test that sends a legacy `initialize`.
3. **Cold starts against Claude's 10 s discovery and token limits** (and the 30 s limit on refresh). A Next.js `web` cold start plus a Neon resume could approach the limit under load. Measure, keep startup CPU boost on, and reconsider `min-instances=1` on `web` only if it fails. That costs about $7/mo per the hosting doc.
4. **Missing `resource` parameter** leads Better Auth to issue an opaque token, which `/mcp` rejects. Some clients could loop. Mitigate with an `invalid_target` error at authorize (as Reactive Resume does) and per-client tests.
5. **ChatGPT specifics.** Its CIMD prefers `private_key_jwt` and declares a `jwt-bearer` grant. The UI may also need per-tool `securitySchemes` and `_meta["mcp/www_authenticate"]` for tool-level linking [D](https://developers.openai.com/apps-sdk/build/auth). This is not verified end to end with Better Auth.
6. **DCR abuse.** Unauthenticated registration lets anyone create client rows. Rate limits and garbage collection are needed from day one.
7. **Issuer layout (option A, root issuer)** is unverified in Better Auth. Option B (path issuer) works per its docs but needs path-inserted routes in Next.js.
8. **Email dependency.** Without Resend there is no password reset. This is a support burden if public sign-up opens first.
9. **Spec churn.** Three auth revisions in about 16 months. DCR now has a deprecation clock of at least 12 months under the lifecycle policy [D](https://modelcontextprotocol.io/specification/versioning), but Cursor still depends on it. Re-check client support each quarter.
10. **Cloudflare in front of Cloud Run** is not a Google-supported pattern (hosting doc). Anthropic's egress IP range and discovery fetches must not be blocked by WAF or bot rules [D](https://claude.com/docs/connectors/building/authentication.md).
11. **Governance.** Better Auth now sits under Vercel (2026-07-07). It is MIT and self-hosted, so the exposure is roadmap and maintenance, not lock-in.
12. **Single org per connection.** Multi-org users must reconnect to switch orgs. Per-org MCP URLs would fix this, at the cost of per-org PRM and resources.

---

## 2026-11-27: what MCP clients need from OAuth error redirects before consent (#112, for #69 and #113)

Question: Shoko's authorization server redirects authorization errors (`invalid_scope`, missing PKCE, `prompt=none`, `response_type=token`) to a registered client's redirect URI before anyone signs in or approves the client. If that stops, does any of Claude (claude.ai and Claude Code), Cursor, Visual Studio Code or ChatGPT break? Labels are as at the top of this file. Every URL was read on 2026-11-27. Quotes are short because the fetch tool limits quote length; the section numbers are the check.

### Answer in three lines

1. The standards allow, and for an untrusted address ask for, withholding the redirect: RFC 9700 §4.11.2 says the server "MUST always authenticate the user first" and "SHOULD only automatically redirect the user agent if it trusts the redirection URI"; the MCP specification repeats the second rule.
2. No vendor document for Claude, Cursor, Visual Studio Code or ChatGPT says the client needs an error delivered to its redirect URI before consent. VS Code's source handles an `error` callback by failing fast with a message; it does not need one. For the other three the client source is closed and this was not observed: "not found".
3. All four clients use a few fixed, known redirect URIs, so a narrow exception list is cheap if the owner wants one.

### What the standards say (primary, all [D])

| Source | Sentence that carries the claim | Meaning for the error before approval |
|---|---|---|
| RFC 6749 §4.1.2.1 and §3.1.2.4, https://www.rfc-editor.org/rfc/rfc6749 | "If the request fails due to a missing, invalid, or mismatching redirection URI, or if the client identifier is missing or invalid, the authorization server SHOULD inform the resource owner of the error" and "MUST NOT automatically redirect the user-agent to the invalid redirection URI." | Redirect the error to the client only when the client id and redirect URI are valid. Other errors (for example `invalid_scope`) are reported to the client through the redirect URI. Nothing here asks for a sign-in first. |
| RFC 9700 §4.11.2 "Authorization Server as Open Redirector", https://www.rfc-editor.org/rfc/rfc9700 | "The authorization server MUST always authenticate the user first" and prompt "for credentials when needed, before redirecting the user" (the exception is silent authentication). Then: "The authorization server SHOULD only automatically redirect the user agent if it trusts the redirection URI." and "If the URI is not trusted, the authorization server MAY inform the user and rely on the user to make the correct decision." | This is the #69 attack: an erroneous request ("an invalid scope value") or `prompt=none` bounces a victim to an attacker's address. Authenticate first, or redirect only to a trusted URI. |
| RFC 9700 §2.1 and §4.1.3 | Exact string matching of redirect URIs "except for port numbers in localhost redirection URIs of native apps"; "MUST NOT expose open redirectors". | Exact matching does not help when registration is open: the attacker registers their own address. |
| MCP authorization 2026-07-28, "Open Redirection", https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations | "Authorization servers MUST take precautions to prevent redirecting user agents to untrusted URI's" and "SHOULD only automatically redirect the user agent if it trusts the redirection URI. If the URI is not trusted, the authorization server MAY inform the user". | The MCP spec adopts the same rule. It requires nothing about delivering an error to the client. |
| MCP authorization 2026-07-28, "Authorization Response Validation", https://modelcontextprotocol.io/specification/latest/basic/authorization | AS "SHOULD include the `iss` parameter in authorization responses, including error responses"; on `iss` mismatch the client "MUST NOT act on or display `error`, `error_description`, or `error_uri`." | If Shoko does redirect an error, include `iss`. Nothing says a client must receive an error. |
| MCP security considerations, same revision | "All redirect URIs MUST be either `localhost` or use HTTPS." | Frames the exception list below. |

### Per client

| Client | Redirect URIs it uses | Does it need an error delivered before consent? | Source and kind |
|---|---|---|---|
| Claude (claude.ai, Desktop, mobile) | `https://claude.ai/api/mcp/auth_callback` | Not found. The authentication page lists requirements (401, discovery, S256 PKCE, callbacks, latency) and none about errors from the authorization endpoint. | [D] https://claude.com/docs/connectors/building/authentication.md ("register exactly this redirect URI") |
| Claude Code | `http://localhost/callback` and `http://127.0.0.1/callback`, any port | Not found. The MCP docs describe pasting the callback URL when the redirect fails and re-authenticating from `/mcp`; they do not describe an `error` parameter. Client source is closed; not read. | [D] https://code.claude.com/docs/en/mcp (first 100,000 characters of a 178,344-character page read; the rest not read). [S] live CIMD https://claude.ai/oauth/claude-code-client-metadata, fetched with `curl` today |
| Cursor | Desktop `http://localhost:8787/callback`; web and Cursor Agents `https://www.cursor.com/agents/mcp/oauth/callback` | Not found. The page has no authorization-specific error guidance (the fetch tool's reading of it); its only error text is the MCP Logs panel. Closed source. | [D] https://cursor.com/docs/context/mcp |
| Visual Studio Code | `http://127.0.0.1:33418/` (falls back to a random port) and `https://vscode.dev/redirect` | No. Its loopback callback handler handles `error` by rejecting the sign-in and showing the description (`if (error) { ... deferredPromise.error(new Error(error)) }`). An error redirect gives a faster failure with a message; without one the person stays on Shoko's error page and VS Code keeps waiting until the person cancels. Whether the wait has a timeout was not verified. | [S] https://github.com/microsoft/vscode/blob/main/src/vs/workbench/api/node/loopbackServer.ts (last commit touching it 2026-08-14), read through `gh api`. [S] live CIMD https://vscode.dev/oauth/client-metadata.json. VS Code docs (https://code.visualstudio.com/docs/copilot/customization/mcp-servers, https://code.visualstudio.com/docs/agents/reference/mcp-configuration): nothing on error redirects |
| ChatGPT | `https://chatgpt.com/connector_platform_oauth_redirect`; or `https://chatgpt.com/connector/oauth/{callback_id}` when the server does not meet its issuer-identification rules | Not found as a need. The page says to "Return `iss` in every successful and error authorization response" and that ChatGPT rejects a response whose `iss` is missing or wrong when `authorization_response_iss_parameter_supported` is true; it does not say how an error is shown. | [D] https://developers.openai.com/apps-sdk/build/auth. [S] live CIMD https://chatgpt.com/oauth/client.json |

[I] A normal request from these four (code flow, S256, `resource`, scopes taken from Shoko's own metadata, no `prompt=none`) does not hit the #69 cases. The one realistic pre-consent error is a Shoko mismatch, for example a client asking for a scope the server does not list (Claude appends `offline_access` when the authorization server metadata lists it in `scopes_supported` [D] https://claude.com/docs/connectors/building/authentication.md). That is a Shoko configuration bug; the person would see Shoko's page rather than the client's message. A person denying consent happens after the sign-in and approval screens, so it is not a pre-consent case.

### What I did not find, and where I looked

- Whether Claude Code, Cursor, claude.ai or ChatGPT surface or require an `error` from the redirect: the vendor docs above (no text); a web search for client source (closed; the VS Code source is the only open one found). Not observed on the local stack: the task excluded code changes and I did not run the stack. The hosted apps cannot be pointed at a local stack anyway, so those would stay "not found" even then.
- Cursor's callback handler behaviour on `error`: forum threads about Cursor callbacks exist (redirect changes, IPv6 binding); none was read in full and none showed error handling. Third-party, not used.
- OAuth 2.1 draft §7.12.2, which the MCP spec cites, was not read; RFC 9700 §4.11.2 carries the same rule.
- RFC 6749 and RFC 9700 were read through a summarising fetch tool, the first 100,000 characters of each; the sections quoted are inside that range.

### Facts apart from inferences

- Facts [D][S]: the standard sentences in the table; the fixed redirect URIs per client; VS Code's handler code; the absence of any stated error requirement in the vendor pages named.
- Inferences [I]: that "no document says it" means no client needs it (closed-source clients could still depend on it); that the exception list below would not break the four; that a Shoko-side `invalid_scope` is the only realistic pre-consent error.

### Recommendation

Show Shoko's error page whenever the person has not approved the client, with no redirect to the client's address, for every registered client including loopback and the vendors' https callbacks. The standards ask for this (RFC 9700 §4.11.2, MCP security considerations); no source read says any of the four clients needs a redirected error; and a rule without exceptions is the one a reviewer can check without a client list. Exceptions required by evidence: none. If the owner wants a hedge because three clients are closed source, the narrowest alternative is to redirect before approval only on an exact match of `https://claude.ai/api/mcp/auth_callback`, `https://chatgpt.com/connector_platform_oauth_redirect`, `https://www.cursor.com/agents/mcp/oauth/callback` or `https://vscode.dev/redirect`, or to `http://127.0.0.1`, `http://[::1]` or `http://localhost` on any port (RFC 9700 §2.1) for Claude Code, Cursor desktop and VS Code, with `iss` on the response. [I] Its weakness: with open registration an attacker can register those same URIs, but the redirect then goes to the vendor or the person's own machine, not to an attacker's address; loopback still reaches whatever listens on that port, a risk the MCP spec already names. For #113: ship the strict rule first and add the exact-match list only if a client is seen to hang.

## 2026-12-02: which MCP clients register through open registration (DCR), and with which return addresses (#297, for #295)

Question: can Shoko's open registration (`POST /api/auth/oauth2/register`) refuse every redirect URI that is neither loopback `http` (`127.0.0.1`, `[::1]`, `localhost`, any port) nor a private-use scheme, without locking out a client Shoko supports? Labels are as at the top of this file. Every URL was read on 2026-12-02 unless another date is given. "Server like Shoko's" means one that advertises `client_id_metadata_document_supported: true` and `none` as a token endpoint method, and also a `registration_endpoint`.

### Answer in three lines

1. **Yes, one client sends `https` through DCR today: Cursor.** Its desktop app, and its Cloud Agents, send one registration listing `cursor://anysphere.cursor-mcp/oauth/callback`, `https://www.cursor.com/agents/mcp/oauth/callback` and `http://localhost:8787/callback`. Cursor's own help page for Shoko (`connect/cursor.md`) promises the desktop sign-in, so the rule as written locks it out, unless the server drops the disallowed entries instead of refusing the whole registration.
2. VS Code, claude.ai (and Claude Desktop) and ChatGPT also have a DCR path with `https` return addresses, but against a server like Shoko's they use CIMD first. Their DCR path is reachable only as a fallback (cached or older registrations, a connector builder's choice in ChatGPT), and for it the exact registration body was verified only for VS Code. Claude Code sends loopback only.
3. The narrowest rule that keeps Cursor working: accept loopback `http` on any port, any private-use scheme including host-bearing ones (`cursor://anysphere.cursor-mcp/...`), and an exact allowlist of vendor `https` callbacks; refuse the rest. See "Recommendation".

### Per client

"Sends through DCR" means: the client's registration request to an authorization server like Shoko's. "Preferred" is what it does first against such a server.

| Client | Preferred against a server like Shoko's | Registers through DCR? | Redirect URIs in the DCR request, by kind | Source and kind |
|---|---|---|---|---|
| Cursor desktop | Not found: no CIMD in the docs; DCR is its documented path | Yes | `cursor://anysphere.cursor-mcp/oauth/callback` (private-use, host-bearing); `https://www.cursor.com/agents/mcp/oauth/callback` (https); `http://localhost:8787/callback` (loopback). One request, all three | [D] docs: "With dynamic client registration, the desktop app registers both URLs and can send the provider the web callback." and "Grok Build registers as a public client with no client secret." https://docs.grok.com/build/agents-window/mcp.md (the page at https://cursor.com/docs/context/mcp answers HTTP 308 to it; its footer reads "Last updated: November 28, 2026"). [D] vendor staff on the vendor forum, 2026-09-16, https://forum.cursor.com/t/grok-bot-custom-mcp-oauth-fails-before-sign-in-redirect-uri-not-allowed/171877 : "the full redirect_uris array that gets sent during Dynamic Client Registration (it's the same for desktop and Cloud Agents)" and the three URIs above. [3P] https://github.com/coder/coder/issues/28910 (2026-09-02) reports the same two-URI request |
| Cursor web and Cursor Agents (Cloud Agents) | Not found | Yes, by the same statement: the array is "the same for desktop and Cloud Agents". The docs list the `https` callback as the one for "Web and ... Agents" | Same three; the `https` one is the one these surfaces return to (docs) | Same sources as the row above. Whether the web flow registers separately from the desktop app: not found (docs and forum say nothing more) |
| Claude Code | CIMD `https://claude.ai/oauth/claude-code-client-metadata` | Yes, as fallback. Docs: "`--callback-port` on its own (with dynamic client registration)" | One: `http://localhost:<port>/callback` (loopback). v2.1.229 sent `http://127.0.0.1:PORT/callback`; v2.1.231 restored `localhost` | [S] the installed 2.1.334 binary, searched with `grep -a`: `get clientMetadata(){let e={client_name:\`Claude Code (${this.serverName})\`,redirect_uris:[this.redirectUri],...token_endpoint_auth_method:"none"}` and `redirect_uri` built as `` `http://localhost:${r}/callback` ``. [D] https://code.claude.com/docs/en/mcp (lines on `--callback-port`) |
| Claude Desktop, claude.ai, mobile | CIMD, "normally", only when the server advertises both CIMD values | Yes, as fallback: "otherwise falls back to DCR"; "DCR causes Claude to register a new client on every fresh connection"; "Some connections, such as older ones" use the server's own DCR or CIMD | The request body is not published. The docs say the hosted apps "use one fixed callback URL": `https://claude.ai/api/mcp/auth_callback` (https). [I] the DCR body carries that one | [D] https://claude.com/docs/connectors/building/authentication.md (sections "DCR and CIMD details", "Callback URLs"). Request body: not found; client closed source |
| VS Code | CIMD (`productService.authClientIdMetadataUrl`) when the server advertises it and no registration is cached | Yes, only when no CIMD or a cached DCR client id. Source: `if (clientId) {...use stored} else if (serverMetadata.client_id_metadata_document_supported) { clientId = ...authClientIdMetadataUrl }`, else `fetchDynamicRegistration` | `https://insiders.vscode.dev/redirect`, `https://vscode.dev/redirect` (https); `http://127.0.0.1/` and `http://127.0.0.1:33418/` (loopback). `application_type: 'native'`, `token_endpoint_auth_method: 'none'` | [S] https://github.com/microsoft/vscode `src/vs/base/common/oauth.ts` (`fetchDynamicRegistration`; last commit touching it 2026-09-01) and `src/vs/workbench/api/browser/mainThreadAuthentication.ts` (last commit 2026-11-07), read through `gh api` |
| ChatGPT (and Codex) | CIMD `https://chatgpt.com/oauth/client.json`: "ChatGPT prioritizes CIMD when it is available, but the plugin builder can choose DCR when both CIMD and DCR are available" | Yes, when the person adding the server chooses DCR: "ChatGPT calls your authorization server's `registration_endpoint` once for the MCP server connection" | The registration body is not published. The documented return addresses are `https://chatgpt.com/connector_platform_oauth_redirect` or `https://chatgpt.com/connector/oauth/{callback_id}` (https). [I] the DCR body carries one of them | [D] https://developers.openai.com/apps-sdk/build/auth.md ("Redirect URL", "OAuth flow" step 2). Request body: not found; closed source |
| Windsurf (docs now at docs.devin.ai as "Devin Local") | Not found | Yes by third-party reports | Reports differ: loopback `http://127.0.0.1:<port>/oauth/callback`; private-use schemes. Neither is vendor-confirmed | Vendor docs (https://docs.windsurf.com/windsurf/plugins/cascade/mcp.md, https://docs.devin.ai/desktop/devin-local/customizations.md): "OAuth for each" transport and nothing on registration or return addresses: not found. [3P] https://github.com/qase-tms/qase-mcp-server/issues/126 (2026-11-03, a staged issue with a client log); [3P] https://github.com/trypostit/trypost/pull/336 (2026-09-05, "Desktop agents (Cursor, VS Code, Claude Desktop, Windsurf, ...) register RFC 8252 callbacks"; names Windsurf but gives no URI for it) |

### One-line answers

- Does any client send `https` through DCR to a server like Shoko's? **Yes: Cursor desktop and Cursor Agents, `https://www.cursor.com/agents/mcp/oauth/callback`, in every registration** [D]. VS Code, claude.ai/Claude Desktop and ChatGPT would send `https` only on their DCR fallback path (VS Code [S]; the other two [I] from the documented callbacks).
- Is it a flow a help page promises? **Cursor desktop, yes**: `apps/web/content/docs/connect/cursor.md` ("Save the file, open Customize in the sidebar, find Shoko, and sign in"). The page does not mention Cursor's web or Agents. `chatgpt.md` says "ChatGPT registers itself with Shoko" (CIMD or DCR; the page does not say which), `claude.md` is for "Claude on the web and desktop", `vscode.md` and `claude-code.md` go through CIMD first. Only Cursor's promised flow depends on DCR with an `https` entry.

### What else the sources show that matters for the rule

- **A refused entry refuses the whole registration.** Cloudflare Access rejected Cursor's whole request because of the one `cursor://` entry ("Cloudflare rejects the entire registration", Cursor staff, 2026-09-16, same thread). Shoko's registration through Better Auth does the same if the rule is written as "refuse if any entry is not allowed" [I]. Cursor staff say the aim is to send only `https` and localhost entries (same thread); the `https` entry stays either way.
- **Cursor's `cursor://anysphere.cursor-mcp/oauth/callback` is a private-use scheme with a host part**, not the authority-free reverse-domain form RFC 8252 §7.1 describes (`com.example.app:/path`). Cursor staff acknowledged this on 2026-08-06 ("it registers a custom-scheme redirect URI ... spec-strict servers like Better Auth reject registration before login", https://forum.cursor.com/t/cursor-mcp-dcr-still-omits-application-type-and-uses-a-non-rfc-8252-compliant-private-redirect-uri-3-14-27/167608). A rule that reads "private-use scheme" as the strict RFC form refuses it. The code already treats host-bearing custom schemes as private-use (`packages/auth/src/cimd.ts`, doc comment) and sets `clientRegistrationDefaultApplicationType: "infer"` (`packages/auth/src/server.ts`), which is how the missing `application_type` reported in that thread is handled [S, code read today]; whether production registers Cursor successfully today was not run.
- **Cursor's desktop sign-in itself returns to loopback.** Staff: "Grok Bot desktop authorizes via entry 3 (localhost loopback)" (2026-09-16); the redirect moved from `cursor://` to `http://localhost:8787/callback` in July 2026 and the port is fixed at 8787 (https://forum.cursor.com/t/oauth-redirect-uri-changed-from-cursor-to-http-localhost-for-streamable-http-mcp/165019, staff reply 2026-07-08). Registration still lists all three.
- **Cursor with a static `CLIENT_ID`** in `mcp.json` skips DCR and sends only `http://localhost:8787/callback` (docs: "The desktop app then sends the provider only that URL"). That is a workaround for a server that refuses the `https` entry, at the cost of a manual client on the server; Shoko has none and a customer cannot create one (decisions D10: nobody owns an OAuth client).
- **Naming.** The page that was the Cursor MCP documentation on 2026-11-21 and 2026-11-27 now redirects to a "SpaceXSI Docs" site and calls the product "Grok Build" (and "Grok Bot" in the forum). The product pages at https://cursor.com/ still say Cursor. The help page `cursor.md` says Cursor. Not resolved here; see the questions.

### Recommendation [I]

Adopt the rule **only with a vendor allowlist**, not the bare rule of #295:

1. Accept loopback `http` (`127.0.0.1`, `[::1]`, `localhost`, any port) and any private-use scheme, including host-bearing ones such as `cursor://anysphere.cursor-mcp/...`.
2. Accept `https` only on an exact string match to this list. Required now: `https://www.cursor.com/agents/mcp/oauth/callback` (Cursor, every registration). Optional, for the fallback paths and the existing registrations of clients that use CIMD first: `https://claude.ai/api/mcp/auth_callback`, `https://vscode.dev/redirect`, `https://insiders.vscode.dev/redirect`, `https://chatgpt.com/connector_platform_oauth_redirect`. ChatGPT's per-connection form `https://chatgpt.com/connector/oauth/{callback_id}` needs a pattern, and the form of `{callback_id}` was not found, so it is not listed; ChatGPT's CIMD path does not need DCR (and CIMD addresses are bound to the client id's origin, N11).
3. Refuse the registration (`invalid_redirect_uri`) when any entry fails the check. Dropping the failing entries instead would keep a client working that was refused, but would store something the client did not ask for; choose one deliberately.

What this leaves open: an attacker can still register the exact allowed vendor `https` URIs, loopback addresses and any private-use scheme under any client name. [I] The allowlisted `https` entries send the code to the vendor's own page, not to the attacker; loopback and private-use schemes send it to a program on the person's device, which any local process can imitate (RFC 8252 §8.6; MCP "localhost redirect URI risks", already named in the 2026-11-27 section). Shoko's consent page labels an unverified client and shows where it returns (N11), and #113 sends nobody to a client's address before approval.

What the narrower alternative costs: refusing every `https` entry (the rule as written) stops Cursor desktop and Agents from connecting by DCR; the only workaround is Cursor's static `CLIENT_ID`, which Shoko cannot give a customer. If the owner prefers that rule anyway, `connect/cursor.md` would have to stop promising the OAuth sign-in and offer the API key route only [I].

### Other clients that register `https` through DCR

Found: none beyond the five above. The Casdoor guide (https://casdoor.ai/blog/mcp-oauth-redirect-uris/, 2 November 2026) lists Cursor, Claude and ChatGPT with the same addresses as above [3P]. Codex, Hermes and OpenCode are named in a PR as loopback or https clients (https://github.com/trypostit/trypost/pull/336) without addresses: not verified. Asana's page lists `http://localhost:3334/oauth/callback` for "Windsurf, Kiro, Codex" (https://developers.asana.com/docs/connecting-mcp-clients-to-asanas-v2-server, seen only as a search summary, not opened). So for `other.md` ("registers itself"): a client that sends an `https` entry other than the five vendor callbacks would be refused by the recommended rule; none was found, and clients outside this list were not searched for.

### What I did not find, and where I looked

- The DCR request body of claude.ai, Claude Desktop and ChatGPT: the vendor pages above; closed source. No account was created and no registration was sent to any server.
- Whether Cursor's web flow registers separately from the desktop app: the docs page and the forum thread. Windsurf's own statement: docs.windsurf.com and docs.devin.ai pages.
- Whether VS Code users of Shoko hold a cached DCR registration (from before CIMD was advertised): not observable from sources; the source shows a stored registration is reused first.
- The Cursor forum threads were read as JSON through `curl` (first posts only); later replies in them were not read. Cursor's changelog was not searched. The Claude Code binary was searched for `redirect_uris`, `clientMetadata` and the `/callback` string only; the JavaScript in it is minified.

### Facts apart from inferences

- Facts [D][S]: the Cursor docs sentences and staff statement of the three-URI array; Claude Code's loopback-only `redirect_uris`; VS Code's four-entry array and its CIMD-first branch; the Claude and OpenAI statements on CIMD-first, DCR fallback and callback URLs; that `cursor.md` promises a desktop OAuth sign-in.
- Inferences [I]: that Claude's and ChatGPT's DCR bodies carry the documented `https` callback; that Shoko's registration refuses a whole request on one bad entry (not run); that an allowlisted vendor `https` URI cannot deliver a code to an attacker; that production accepts Cursor's registration today.

### Questions for the owner

1. Is Cursor desktop's OAuth sign-in a flow to keep (it is promised in `connect/cursor.md`)? If yes, the rule needs the Cursor `https` entry (recommendation 2). If not, the help page changes in #295.
2. Refuse the whole registration on one bad entry, or drop the bad entries and register the rest?
3. The Cursor docs now live under a "Grok Build" brand. Does the help page keep the name Cursor?

### Documentation gaps

- `connect/other.md`: "registers itself" holds only for clients whose return addresses are loopback, a private-use scheme or an allowlisted vendor address; if #295 narrows the rule, say so there.
- `connect/cursor.md` does not say that Cursor web and Agents are not covered, and does not name the static `CLIENT_ID` route.
