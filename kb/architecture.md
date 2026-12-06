# Architecture

Decisions referenced as D-numbers are in [decisions.md](decisions.md).

## System context (C4 level 1)

```mermaid
C4Context
  title Shoko — system context
  Person(admin, "Team admin", "Signs up, connects libraries, manages access")
  Person(member, "Teammate", "Connects their own AI client")
  System_Ext(agent, "AI agent / MCP client", "Claude, ChatGPT, Cursor, VS Code, headless agents")
  System(shoko, "Shoko", "Read-only search over a team's data sources, served over MCP")
  System_Ext(sources, "Data sources", "GitHub, Confluence, Jira, Notion, Linear")
  System_Ext(tpuf, "turbopuffer", "Search index")
  System_Ext(embed, "Embedding API", "Voyage or Vertex AI")
  System_Ext(stripe, "Stripe", "Billing")
  System_Ext(mail, "Resend", "Transactional email")

  Rel(admin, shoko, "Manages libraries and access", "HTTPS")
  Rel(member, shoko, "Approves their AI client", "OAuth 2.1")
  Rel(agent, shoko, "Searches libraries", "MCP over HTTPS")
  Rel(shoko, sources, "Reads content", "REST / GraphQL")
  Rel(shoko, tpuf, "Writes and queries chunks", "HTTPS")
  Rel(shoko, embed, "Embeds chunks and queries", "HTTPS")
  Rel(shoko, stripe, "Reports usage, takes payment", "HTTPS")
  Rel(shoko, mail, "Sends email", "HTTPS")
```

## Containers (C4 level 2)

```mermaid
C4Container
  title Shoko — containers
  Person(admin, "Team admin")
  System_Ext(agent, "MCP client")
  System_Ext(sources, "Data sources")
  System_Ext(tpuf, "turbopuffer")
  System_Ext(embed, "Embedding API")
  System_Ext(mail, "Resend", "Transactional email")

  System_Boundary(shoko, "Shoko on Google Cloud") {
    Container(web, "web", "Next.js on Cloud Run", "Marketing, docs, dashboard, OAuth authorization server")
    Container(mcp, "mcp", "Hono on Cloud Run", "MCP endpoint: verifies tokens and keys, runs search tools")
    Container(worker, "worker", "Hono on Cloud Run (private)", "Syncs libraries: fetch, chunk, embed, index")
    ContainerDb(db, "Postgres", "Neon", "Users, orgs, groups, grants, libraries, sync state, usage, OAuth data")
    ContainerQueue(tasks, "Cloud Tasks + Scheduler", "Google Cloud", "Sync jobs and the 5-minute tick")
    Container(secrets, "Secret Manager", "Google Cloud", "Keys, including the token-encryption key")
  }

  Rel(admin, web, "Uses", "HTTPS")
  Rel(agent, web, "Authorizes", "OAuth 2.1 + PKCE")
  Rel(agent, mcp, "Calls tools", "MCP Streamable HTTP")
  Rel(web, db, "Reads and writes")
  Rel(mcp, db, "Reads access rules and signing keys")
  Rel(worker, db, "Reads libraries, writes sync state and usage")
  Rel(web, tasks, "Enqueues 'sync now'")
  Rel(tasks, worker, "Pushes sync slices", "HTTPS + OIDC")
  Rel(worker, sources, "Reads content")
  Rel(web, sources, "Authorization flows: GitHub user authorization today (D24), provider OAuth next (D25)")
  Rel(worker, embed, "Embeds chunks")
  Rel(worker, tpuf, "Writes chunks")
  Rel(mcp, embed, "Embeds queries")
  Rel(mcp, tpuf, "Queries")
  Rel(web, mail, "Sends account, invitation and non-payment email")
  Rel(worker, mail, "Sends the spending-limit email (D32)")
```

## Components of the shared code (C4 level 3)

```mermaid
C4Component
  title Shared packages used by web, mcp and worker
  Container_Boundary(pkgs, "packages/") {
    Component(db, "@shoko/db", "Drizzle", "Schema, migrations, client")
    Component(auth, "@shoko/auth", "Better Auth", "Sessions, orgs, OAuth provider, API keys, token verification")
    Component(access, "@shoko/access", "TypeScript", "Resolves which libraries a principal may read (D16)")
    Component(search, "@shoko/search", "TypeScript", "turbopuffer client, chunking, embeddings, glob/grep/search/read")
    Component(conn, "@shoko/connectors", "TypeScript", "One interface, one implementation per source")
    Component(tools, "@shoko/mcp-tools", "MCP SDK", "Tool definitions built on access + search")
    Component(billing, "@shoko/billing", "TypeScript", "Plans, limits, usage metering, Stripe")
    Component(config, "@shoko/config", "zod", "Typed environment configuration")
  }
  Rel(auth, db, "uses")
  Rel(access, db, "uses")
  Rel(tools, access, "checks every call")
  Rel(tools, search, "queries")
  Rel(conn, config, "uses")
  Rel(billing, db, "uses")
```

## Repository layout

```
apps/web        Next.js: (marketing), docs, dashboard, /api/auth, well-known metadata
apps/mcp        Hono MCP server
apps/worker     Hono ingestion worker
packages/*      config, db, auth, access, search, connectors, mcp-tools, billing, ui
infra/          Terraform
kb/             this knowledge base
```

## Data model

```mermaid
erDiagram
  ORGANIZATION ||--o{ MEMBER : has
  USER ||--o{ MEMBER : is
  ORGANIZATION ||--o{ AGENT_IDENTITY : owns
  AGENT_IDENTITY ||--o{ API_KEY : has
  ORGANIZATION ||--o{ GROUP : has
  GROUP ||--o{ GROUP_MEMBER : contains
  GROUP ||--o{ LIBRARY_GRANT : receives
  ORGANIZATION ||--o{ LIBRARY : owns
  LIBRARY ||--o{ LIBRARY_GRANT : "is granted by"
  LIBRARY ||--o{ SYNC_RUN : has
  LIBRARY ||--o{ DOCUMENT : indexes
  ORGANIZATION ||--o{ USAGE_DAY : accrues
  ORGANIZATION ||--o| SUBSCRIPTION : has
  ORGANIZATION ||--o{ BUDGET_ALERT : "spending-limit email, one per owner and period (D32)"
  USER ||--o{ BUDGET_ALERT : "is sent"
  ORGANIZATION ||--o| ORGANIZATION_STATE : "creator, deletion"
  ORGANIZATION ||--o{ MCP_TOOL_DAY : "activation counter"
  ORGANIZATION ||--o{ GITHUB_INSTALLATION : "linked after proof (D24); one GitHub connection each (D25)"
  GITHUB_INSTALLATION ||--o{ LIBRARY : "github libraries read through"
  USER ||--o{ GITHUB_LINK_FLOW : "authorizes the app"
  GROUP_MEMBER {
    string principal_type "user or agent"
    string principal_id
  }
  LIBRARY {
    string source_type "github, linear, notion, jira, confluence; fake (local stack only)"
    json   source_config "GitHub: installationId, repositoryId, repo; no branch (default branch)"
    bytes  credential_ciphertext "never for GitHub"
    bigint github_installation_id "FK with organization_id"
    bigint github_repository_id
    string sync_frequency "daily, hourly or live"
    string status
    bigint stored_bytes
  }
  MCP_TOOL_DAY {
    date day "UTC; key with organization, tool, principal_type"
    string tool
    string principal_type "user (OAuth) or agent (API key)"
    bigint calls "successful calls, upsert increment"
    timestamp first_call_at
    timestamp last_call_at
  }
  USER {
    string signup_source "ref or utm_source, [a-z0-9_-]{1,64}, first touch"
  }
  GITHUB_INSTALLATION {
    bigint installation_id "unique with organization_id"
    string account_login
    string linked_by_github_login
    timestamp suspended_at
    timestamp removed_at
  }
  GITHUB_LINK_FLOW {
    string state_hash "sha256, single use, 10 min"
    string code_verifier "PKCE, until the callback"
    string session_id
    json result "what the user token could see, 30 min"
  }
  DOCUMENT {
    string path
    string content_hash
    bigint bytes
    timestamp source_updated_at
  }
```

A GitHub library exists only with an installation (D25): there is no public-by-URL source. A `github` row without `github_installation_id` is one added before D25 (migration 0014 converted `github_public` rows); it stays searchable and never syncs.

### Connections (D25, issue #30)

Built: the tables, the generic flow, refresh and revocation, proven against a fake provider (`FAKE_OAUTH_*`, never in production). No real connector uses them yet: GitHub's `GITHUB_INSTALLATION` moves in with issue #31 (`GITHUB_LINK_FLOW` becomes `CONNECTION_FLOW`), the four pasted-key connectors with #32 to #35, and `LIBRARY.credential_ciphertext` is dropped after the last one.

```mermaid
erDiagram
  ORGANIZATION ||--o{ CONNECTION : "many per provider"
  CONNECTION ||--o{ LIBRARY : "is read through"
  USER ||--o{ CONNECTION_FLOW : starts
  CONNECTION_FLOW }o--o| CONNECTION : "reconnects, then names the result"
  CONNECTION {
    string provider "descriptor id: fake today; atlassian, notion, linear, github later"
    string external_account_id "unique with organization and provider; read with the new token"
    string display_name
    string status "active, needs_reauth, suspended, removed"
    string scopes "exactly the provider's read-only set"
    string client_id "the OAuth client the grant was issued to, always set; the worker presents it only as that client"
    bytes access_token_ciphertext "AES-256-GCM, AAD = connection id + kind"
    bytes refresh_token_ciphertext "rotated by the worker"
    string token_key_id
    timestamp access_expires_at
    timestamp refresh_expires_at
    json provider_metadata "sites, cloud ids; no secret"
    string connected_by_user_id
    string connected_by_external_login
    timestamp verified_at
    timestamp last_refreshed_at
    timestamp refresh_attempted_at "set before a refresh, cleared with its answer"
    timestamp removed_at
    int revoke_attempts
  }
  CONNECTION_FLOW {
    string provider
    string state_hash "sha256, single use, 10 min; bound to user, organization, session, provider"
    string code_verifier "PKCE where the provider supports it; until the callback"
    string session_id
    string connection_id "reconnect target, then the connection made"
    json result "account and what can be indexed, 30 min; never a token"
  }
  LIBRARY {
    string connection_id "FK with organization_id; never with a pasted key"
    string connection_provider "FK with connection_id and organization_id: the connection's provider; a check ties fake to fake"
  }
```

Which service touches what:

```mermaid
C4Container
  title Connection tokens (D25)
  Person(admin, "Owner or admin")
  System_Ext(provider, "Provider", "authorization server and API")
  Container(web, "web", "Next.js", "start and callback: exchanges the code, encrypts the tokens, never reads them back")
  Container(worker, "worker", "Hono, private", "the only service that decrypts: refresh, sync, revoke")
  Container(mcp, "mcp", "Hono", "no provider client, no encryption key")
  ContainerDb(db, "Postgres", "connections: ciphertext only")
  Rel(admin, web, "connect, reconnect, remove")
  Rel(web, provider, "code exchange, identity, list (client id and secret)")
  Rel(web, db, "writes ciphertext")
  Rel(worker, db, "reads and rotates ciphertext under a per-connection lock")
  Rel(worker, provider, "refresh, read, revoke (client id and secret)")
  Rel(mcp, db, "never reads connections")
```

`DOCUMENT` rows in Postgres hold only the manifest (path, hash, size) used for diffing and billing. Content lives in turbopuffer.

`MCP_TOOL_DAY` (`mcp_tool_days`, migration 0010) is the activation metric: the MCP server adds 1 to the row for (organization, UTC day, tool, principal type) after a tool call that did not return an error, in a fire-and-forget upsert whose failure is logged and otherwise ignored. It is one row per active combination per day, not one per call, and by construction holds no query text, pattern, path, result, principal id or client id (privacy and security pages promise this). `audit_log` is separate: it records dashboard management actions only, and nothing writes `mcp.search` to it. An account made through Google (D26) has an `ACCOUNT` row with provider `google`, the Google account id and no password or token; one with a password has a `credential` row; an account can have a password and several Google rows (issue #87: every Google identity that is authoritative for its address), never two users for one address and never one Google identity on two accounts. `google_identities` (per user, no `organization_id`) holds what Settings shows of each identity (the name Google reported, its last sign-in) and, with `removed_at`, the ones the owner removed, which are not linked again; `SESSION.google_account_id` is the `ACCOUNT` row of the Google identity whose sign-in started the session (null otherwise), never set by or returned to a client. `USER.signup_source` is set at sign-up (a sign-up that re-claims a never-verified account replaces it; nothing else changes it) from the landing URL's `ref` (fallback `utm_source`), carried in the sign-up URL or, after browsing the marketing pages, a per-tab `sessionStorage` entry (no cookie); the server validates it again and a database CHECK enforces the format. Queries for both are in `kb/dev-guide.md`.

`plan_limits` (migration 0023, issue #376) holds each plan's agent throughput: N, the operations a team may make in a UTC day (null: no limit), and the paced rate past it. One row per plan, global, so it carries no `organization_id`. The count itself is a `counters` row per organization and UTC day (`dev-guide.md`, "Agent throughput per team").

## Flows

Connecting a client:

```mermaid
sequenceDiagram
  participant C as MCP client
  participant M as mcp
  participant W as web (authorization server)
  participant U as User
  C->>M: POST /mcp (no token)
  M-->>C: 401 + WWW-Authenticate (resource metadata URL)
  C->>M: GET /.well-known/oauth-protected-resource
  C->>W: GET /.well-known/oauth-authorization-server
  C->>W: authorize (PKCE, resource=…/mcp)
  W->>U: sign in, consent
  U-->>W: allow
  W-->>C: code
  C->>W: token
  W-->>C: access token (audience = …/mcp) + refresh token
  C->>M: POST /mcp with token
  M->>M: verify, resolve readable libraries
  M-->>C: tool result
```

Until the person has approved the client at the address the request names (D17, `clientApproved`), the authorization endpoint sends nothing to that address: the consent page for a valid request, Shoko's error page (`/auth-error`) for anything it refuses (#113).

Syncing a library:

```mermaid
sequenceDiagram
  participant S as Scheduler / "Sync now"
  participant T as Cloud Tasks
  participant K as worker
  participant X as Source
  participant E as Embedding API
  participant P as turbopuffer
  participant D as Postgres
  S->>T: enqueue sync(library)
  T->>K: POST /sync (OIDC)
  K->>D: load library, cursor, manifest
  K->>X: list documents
  K->>K: diff against manifest (new, changed, deleted)
  loop until slice budget is used
    K->>X: fetch changed documents
    K->>K: chunk
    K->>E: embed
    K->>P: upsert chunks, delete stale
    K->>D: update manifest, cursor, bytes
  end
  alt more work
    K->>T: enqueue next slice
  else finished
    K->>D: mark run complete, record usage
  end
```

Connecting a source by authorization (D25, issue #30), the generic flow every provider descriptor uses. Nothing in the provider's redirect is trusted as identity; the state is consumed before the provider is asked anything; the tokens reach Postgres only as ciphertext.

```mermaid
sequenceDiagram
  participant U as Admin's browser
  participant W as web
  participant P as Provider
  participant D as Postgres
  participant T as Cloud Tasks
  participant K as worker
  U->>W: tile or Reconnect: GET /api/connections/{provider}/start[?connection=id]
  W->>W: library.manage, verified address, not started by another site, rate limits
  W->>D: flow row: sha256(state), PKCE verifier, user, org, session, provider, 10 min
  W-->>U: redirect to the provider (fixed client, scopes, redirect URI; state; S256 challenge)
  U->>P: consent
  P-->>U: redirect /api/connections/{provider}/callback ?code&state[&iss]
  U->>W: GET callback (Referrer-Policy: no-referrer)
  W->>D: consume state once (same user, org, session, provider; not expired)
  W->>P: token endpoint (code, verifier, client secret)
  P-->>W: access token, refresh token, scope
  W->>W: scopes must be exactly the read-only set
  W->>P: who is this (identity), what can be indexed (with the new token)
  W->>D: under the connection lock: insert, or replace the tokens of the same account (ciphertext bound to the row); reconnect must show the same account; libraries failed by the connection resume
  W->>D: flow result (account, resources; no token), 30 min
  W-->>U: picker (a new connection, or more from one), or Libraries with a notice when the authorization repaired a stopped connection
  Note over W,P: any failure after the exchange: the tokens are revoked at the provider and a fixed message code is shown
  U->>W: tick resources, submit
  W->>D: one transaction: plan limits, each resource is in the result and not added, one library each with connection_id and its provider, under a name no other row or library has
  W->>T: initial syncs
  T->>K: POST /sync
  K->>D: connection of the library (same organization)
  alt access token expires within 5 minutes
    K->>D: refresh_attempted_at (committed), then lock the connection and re-read
    K->>P: refresh (refresh token, client secret)
    P-->>K: new access token, rotated refresh token
    K->>D: both ciphertexts in one transaction, attempt cleared
  end
  K->>P: read with the access token
  alt the worker's client is not the one the grant was issued to
    K->>K: nothing is presented; the slice fails as try again, error line connection-client-mismatch
  end
  alt 401 on a token Shoko believed valid
    K->>P: refresh, then who is this (identity) with the new token
    P-->>K: accepted: the token had only been ended early
    K->>T: the same run's next slice, at once; the library shows no error
  end
  alt invalid_grant, or 401 on a token renewed and checked
    K->>D: connection needs_reauth; its libraries error with the Reconnect message; the index stays
  end
  U->>W: Remove (keep or delete the libraries)
  W->>D: connection removed, libraries failed or marked for deletion
  W->>T: revoke-connection
  T->>K: POST /internal/revoke-connection
  K->>P: revoke refresh and access token
  K->>D: delete the ciphertexts (also when the provider did not confirm, after bounded retries)
```

Connecting GitHub repositories through the Shoko GitHub App (D24, D25), the only way GitHub is read. The user token proves what the person can see and is then revoked; the installation token is minted by the worker for one repository at the start of every slice. Nothing is linked on the strength of the setup URL's `installation_id`. When the app is already installed on the chosen account and the person changes nothing, GitHub does not redirect; "continue to your repositories" in Shoko then calls `/api/github/authorize`, which enters the same flow at the authorization step.

```mermaid
sequenceDiagram
  participant U as Admin's browser
  participant W as web
  participant G as GitHub
  participant D as Postgres
  participant T as Cloud Tasks
  participant K as worker
  U->>W: Add library, GitHub tile (GET /api/github/install)
  W-->>U: redirect github.com/apps/stillshoko/installations/new
  U->>G: install on a new account, or change the repositories of an installed one
  G-->>U: redirect setup URL ?installation_id=…&setup_action=install or update
  U->>W: GET /api/github/setup (session; installation_id = hint only)
  W->>D: flow row: sha256(state), PKCE verifier, user, org, session, 10 min
  W-->>U: redirect github.com/login/oauth/authorize (client_id, state, S256 challenge)
  U->>G: authorize the app
  G-->>U: redirect /api/github/callback ?code&state
  U->>W: GET /api/github/callback
  W->>D: consume state once (same user, org, session, not expired)
  W->>G: POST /login/oauth/access_token (code, client secret, code_verifier)
  G-->>W: user token (ghu_)
  W->>G: GET /user/installations, GET /user/installations/{id}/repositories (user token)
  W->>G: DELETE /applications/{client_id}/token (revoke)
  W->>D: flow result: installations and repositories the person can see, 30 min
  W-->>U: repository checklist, one group per GitHub account
  U->>W: tick repositories, submit
  W->>D: one transaction: plan limits for the whole selection, every choice is in the result and not yet added, link installations to org, insert one library per repository (name owner/repo, no branch, grant Everyone)
  W->>T: enqueue an initial sync per library
  T->>K: POST /sync (OIDC)
  K->>D: library, link row for (org, installation)
  K->>G: GET /app/installations/{id} (app JWT): exists, this app, not suspended
  K->>G: POST /app/installations/{id}/access_tokens {repository_ids:[repo], permissions: contents+metadata read}
  G-->>K: token for one repository, 1 hour
  K->>G: read the default branch, list and fetch the repository (installation token)
  K->>D: manifest, status; on refusal: library error, link removed_at / suspended_at
  G-->>W: webhooks: installation deleted / suspend / unsuspend, installation_repositories removed (signed)
  W->>D: flag or reschedule the installation's libraries (idempotent)
```
