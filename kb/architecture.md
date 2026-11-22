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
  Rel(web, sources, "GitHub: user authorization, lists what the person can see (D24)")
  Rel(worker, embed, "Embeds chunks")
  Rel(worker, tpuf, "Writes chunks")
  Rel(mcp, embed, "Embeds queries")
  Rel(mcp, tpuf, "Queries")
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
  ORGANIZATION ||--o| ORGANIZATION_STATE : "creator, deletion"
  ORGANIZATION ||--o{ MCP_TOOL_DAY : "activation counter"
  ORGANIZATION ||--o{ GITHUB_INSTALLATION : "linked after proof (D24)"
  GITHUB_INSTALLATION ||--o{ LIBRARY : "github libraries read through"
  USER ||--o{ GITHUB_LINK_FLOW : "authorizes the app"
  GROUP_MEMBER {
    string principal_type "user or agent"
    string principal_id
  }
  LIBRARY {
    string source_type
    json   source_config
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

`DOCUMENT` rows in Postgres hold only the manifest (path, hash, size) used for diffing and billing. Content lives in turbopuffer.

`MCP_TOOL_DAY` (`mcp_tool_days`, migration 0010) is the activation metric: the MCP server adds 1 to the row for (organization, UTC day, tool, principal type) after a tool call that did not return an error, in a fire-and-forget upsert whose failure is logged and otherwise ignored. It is one row per active combination per day, not one per call, and by construction holds no query text, pattern, path, result, principal id or client id (privacy and security pages promise this). `audit_log` is separate: it records dashboard management actions only, and nothing writes `mcp.search` to it. `USER.signup_source` is set at sign-up (a sign-up that re-claims a never-verified account replaces it; nothing else changes it) from the landing URL's `ref` (fallback `utm_source`), carried in the sign-up URL or, after browsing the marketing pages, a per-tab `sessionStorage` entry (no cookie); the server validates it again and a database CHECK enforces the format. Queries for both are in `kb/dev-guide.md`.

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

Connecting a GitHub repository through the Shoko GitHub App (D24). The user token proves what the person can see and is then revoked; the installation token is minted by the worker for one repository at the start of every slice. Nothing is linked on the strength of the setup URL's `installation_id`.

```mermaid
sequenceDiagram
  participant U as Admin's browser
  participant W as web
  participant G as GitHub
  participant D as Postgres
  participant T as Cloud Tasks
  participant K as worker
  U->>W: Add library, "Install the Shoko GitHub App"
  W-->>U: redirect github.com/apps/stillshoko/installations/new
  U->>G: install on an account, select repositories
  G-->>U: redirect setup URL ?installation_id=…&setup_action=install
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
  W-->>U: repository picker
  U->>W: choose installation, repository, branch
  W->>D: check choice is in the result; link installation to org; insert library (installation id, repository id)
  W->>T: enqueue initial sync
  T->>K: POST /sync (OIDC)
  K->>D: library, link row for (org, installation)
  K->>G: GET /app/installations/{id} (app JWT): exists, this app, not suspended
  K->>G: POST /app/installations/{id}/access_tokens {repository_ids:[repo], permissions: contents+metadata read}
  G-->>K: token for one repository, 1 hour
  K->>G: list and fetch the repository (installation token)
  K->>D: manifest, status; on refusal: library error, link removed_at / suspended_at
  G-->>W: webhooks: installation deleted / suspend / unsuspend, installation_repositories removed (signed)
  W->>D: flag or reschedule the installation's libraries (idempotent)
```
