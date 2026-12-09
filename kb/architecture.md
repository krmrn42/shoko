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
  System_Ext(posthog, "PostHog Cloud EU", "Product analytics, Frankfurt; off while web has no project key (D31)")

  Rel(admin, shoko, "Manages libraries and access", "HTTPS")
  Rel(member, shoko, "Approves their AI client", "OAuth 2.1")
  Rel(agent, shoko, "Searches libraries", "MCP over HTTPS")
  Rel(shoko, sources, "Reads content", "REST / GraphQL")
  Rel(shoko, tpuf, "Writes and queries chunks", "HTTPS")
  Rel(shoko, embed, "Embeds chunks and queries", "HTTPS")
  Rel(shoko, stripe, "Reports usage, takes payment (no Checkout since 5152ee2, #350)", "HTTPS")
  Rel(shoko, mail, "Sends email", "HTTPS")
  Rel(shoko, posthog, "Sends page views and browser errors, and milestone events from #78 (not built), no identifiers", "HTTPS")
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
  System_Ext(posthog, "PostHog Cloud EU", "Product analytics (D31)")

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
  Rel(mcp, db, "Reads access rules and signing keys; counts tool calls and query embeddings")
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
  Rel(admin, web, "Sends scrubbed page views and errors to /ingest", "HTTPS, same origin")
  Rel(web, posthog, "Forwards /ingest events; will send its milestones (#78, not built)", "HTTPS")
  Rel(worker, posthog, "Will send first_sync_succeeded (#78, not built)", "HTTPS")
  Rel(mcp, posthog, "Will send first_search (#78, not built)", "HTTPS")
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
    Component(jobs, "@shoko/jobs", "Cloud Tasks client", "Enqueues syncs, library deletions and connection revocations (D14)")
  }
  Rel(auth, db, "uses")
  Rel(access, db, "uses")
  Rel(tools, access, "checks every call")
  Rel(tools, search, "queries")
  Rel(conn, config, "uses")
  Rel(billing, db, "uses")
  Rel(jobs, config, "uses")
```

## Repository layout

```
apps/web        Next.js: (marketing), docs, dashboard, /api/auth, well-known metadata
apps/mcp        Hono MCP server
apps/worker     Hono ingestion worker
packages/*      config, db, auth, access, search, connectors, mcp-tools, billing, jobs, ui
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

`plan_limits` (migration 0024, issue #376) holds each plan's agent throughput: N, the operations a team may make in a UTC day (null: no limit), and the paced rate past it. One row per plan, global, so it carries no `organization_id`. The count itself is a `counters` row per organization and UTC day (`dev-guide.md`, "Agent throughput per team").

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
  participant S as 5-minute tick on the worker / "Sync now" on web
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

## Organizations above teams (D33, issue #385)

**Designed, not built** (2026-12-06; the build is #380). Everything above this section describes production. Where this design takes a side on a point `billing-model.md` marks `[R]`, it says which alternative it rejected; the owner's approval of the PR that wrote it settles each such point.

### Words

D33's words and the code's differ, and the code keeps its own.

| Product word (UI, help, pricing) | In code and schema |
|---|---|
| **Team**: the tenant boundary, with its own libraries, agents, groups, members and plan | `organizations` (Better Auth's table), `organization_id` on every tenant table, `Principal.organizationId`, `sessions.active_organization_id`. Everything above this section that says "organization" means a team |
| **Organization**: above teams, unlocked by a paid team | `companies`, `company_members`, `organization_states.company_id` |

Rejected: renaming `organizations` to `teams`. `organization_id` is in every tenant table, every `(id, organization_id)` reference, Better Auth's model, OAuth consents (D17, #99) and every query; renaming them rewrites the tenant boundary and is a migration the running code cannot read. Rejected: Better Auth's own teams (`organization({ teams: { enabled: true } })`). They sit inside an organization, so the tenant boundary would move from `organization_id` to `team_id` on every table: the same rewrite.

### Data model

```mermaid
erDiagram
  COMPANY ||--o{ COMPANY_MEMBER : "administered by"
  USER ||--o{ COMPANY_MEMBER : is
  COMPANY |o--o{ ORGANIZATION_STATE : "contains teams"
  ORGANIZATION ||--o| ORGANIZATION_STATE : "creator, deletion, organization"
  ORGANIZATION ||--o| SUBSCRIPTION : "its own plan and Stripe subscription"
  COMPANY {
    string id
    string name
    int free_teams_per_paid_team "copied from FREE_TEAMS_PER_PAID_TEAM at creation, >= 0"
    string created_by_user_id
    timestamp created_at
  }
  COMPANY_MEMBER {
    string company_id "unique with user_id"
    string user_id
    string role "owner or admin"
    timestamp created_at
  }
  ORGANIZATION_STATE {
    string organization_id "the team, primary key"
    string created_by_user_id
    string company_id "null: a team outside any organization"
    timestamp company_joined_at "set with company_id; orders free teams"
  }
```

- **A team belongs to at most one organization**, recorded on its `organization_states` row. Null, the state of every team today, is a team outside any organization.
- **`companies` and `company_members` carry no `organization_id`.** They are above the tenant boundary and hold no tenant data: no library, document, group, grant, agent or key. The canon's rule (every table carries `organization_id`) holds for every tenant table, unchanged.
- **Billing stays per team.** Each team keeps its own `subscriptions` row and Stripe subscription, paid by its owner (D17, `billing.manage`). An organization has no Stripe object. One invoice for an organization is Enterprise ("Company controls" in `billing-model.md`).
- **The free-team setting is copied when an organization is made** (`free_teams_per_paid_team`, from `FREE_TEAMS_PER_PAID_TEAM`, 1 to start). Lowering the setting changes it for organizations made afterwards only, as D33 says ("lowered for new sign-ups").
- **An organization is deleted when its last team is**, in the step that removes the team row (`finishOrganizationDeletion`). `organization_states.company_id` references `companies` with `ON DELETE RESTRICT`, so an organization row never goes while a team names it. There is no other way to delete an organization.

### Migration

One migration, additive only:

- `CREATE TABLE companies` and `CREATE TABLE company_members` (`company_id` cascades from `companies`, `user_id` from `users`; `role` checked to `owner` or `admin`; unique `(company_id, user_id)`).
- `ALTER TABLE organization_states ADD company_id text REFERENCES companies (id) ON DELETE RESTRICT, ADD company_joined_at timestamptz`, with a check that both are null or both are set, and a partial index on `company_id` where it is set.

**No row is written, rewritten or deleted.** Every existing organization stays a team outside any organization, with its libraries, members, plan and free pool as they are. The code running before the migration never reads the new tables or columns, so it runs unchanged on the new schema, and a rollback of the code needs no rollback of the schema. There is no backfill. A team whose `organization_states` row is missing (made before that table) gets one when it joins an organization (insert, or update on conflict).

### Who administers the organization

Two roles, in `company_members`: **owner** and **admin**. They are a separate thing from each team's roles (D17), and neither one grants the other.

| | Organization owner | Organization admin | Team owner or admin (D17), as such |
|---|---|---|---|
| Create a team in the organization, becoming its owner | yes | yes | no |
| See the organization's teams: name, plan, standing (paid, free, free waiting), text stored against its limit, number of members, the owners' names and addresses | yes | yes | its own team's standing and the organization's name only |
| Move a team into the organization | yes, a team they own | no | no |
| Make a person of the organization's teams an organization owner or admin, or remove one | yes | no | no |
| Read a team's libraries, manage its libraries, groups, agents, keys, members or billing | only as a member of that team, with that team's role | same | yes (D17) |

- **The first owner** is the person who made the organization: an owner of a paid team outside any organization, who chooses "Create another team" on it. That one step makes the organization, puts the paid team in it as its first team, and creates the new team.
- **Organization admins are chosen among the people of its teams**, by an owner. There is no organization invitation and no email; nothing new reaches an address.
- **The creator of a team is its owner**, through Better Auth's `creatorRole`, as today. That membership is ordinary: it shows in the team's member list, and the team's owners can change it.
- **An organization always has an owner.** Its last owner cannot leave the role or delete their account while it has a team; the answer names the organization and says to make someone else its owner first.
- **Leaving an organization is not designed.** A team leaves by being deleted. A rule for taking a team out (where its free allowance goes, and the one team outside an organization) is a decision of its own.

### An agent's access stays within one team

- **`@shoko/access` does not change** (D16). A `Principal` names one team in `organizationId`; `readableLibraryIds` reads that team's `members`, `group_members`, `library_grants` and `libraries`, and nothing else. It never reads `companies` or `company_members`, and a test fails if it does.
- **No organization role is a team role.** An organization owner or admin who is not a member of a team: `readableLibraryIds` returns nothing for them in it; Better Auth's `setActiveOrganization` refuses it (membership); the OAuth consent page offers only teams the person is a member of (D17, #99); and they cannot invite themselves, because invitations stay with the team's owners and admins (`member.manage`).
- **An OAuth connection and an API key still read one team** (D17): the consent binds one team, a key belongs to one team's agent identity.
- **The organization's pages read no tenant content.** They read `companies`, `company_members`, `organization_states`, `subscriptions`, each team's name and member count, and its stored bytes as one sum. Never a library name, document, group, agent or key. Their check is `assertCanManageCompany` in `@shoko/access`, beside `assertCanManage` and separate from the read path; an organization that does not exist and one the person does not administer answer alike.

### The free-team rule

A team is **paid** when its subscription is on a paid plan and active or past due (`isPaidSql` in `packages/billing/src/free-allowance.ts` today; the Team plan once #379 ships). Every other team is free.

- **Outside an organization, a person may create one team**: a team can be created there only while no team the same person created exists outside an organization (not being deleted). Sign-up's first team counts. This replaces D6's "3 organizations per person". It is checked where that limit is today (`organizationLimit` and `claimOrganizationSlot` in `packages/auth`, under the same per-person advisory lock), on every path, Better Auth's `POST /organization/create` included.
- **Inside an organization, free teams are unlocked by paid ones.** Allowance = paid teams × `free_teams_per_paid_team`. The organization's free teams, ordered by `company_joined_at` (oldest first), take the allowance; the ones past it are **waiting**.
- **When no team in the organization pays,** its oldest team works as a normal Free team, as the one team every account may have, and the others wait.
- **Creating a team in an organization** (an owner or admin, under a lock on the `companies` row, with the counts read again inside it): within the allowance it is a free team; past it, the team is created and its creator goes straight to Checkout, and until the first payment it is a waiting team with nothing in it. An abandoned Checkout leaves an empty waiting team, which costs nothing and can be deleted; its invitations are still budgeted per sender (N5).
- **Moving a team into an organization** (an owner of both): a paid team always can; a free team only within the allowance, otherwise the answer offers to upgrade it first.
- **Standing is computed when asked, never stored.** `@shoko/billing` answers "paid, free, or free and waiting" for a team from these rows. Nothing flips it, so a team that pays, or a free team deleted ahead of it, unlocks the next one at once; the queue (#374) then resumes what waited.

**A waiting team** stays searchable, and adding waits. Its agents and people search as before. The worker treats it as at its cap: new and growing documents wait in the queue, deletions and changes that do not grow are applied (D6 details, "At a cap a sync does not stop"). A new library cannot be added; the dashboard says the team is waiting for a paid team in its organization, and offers to upgrade this team. Members and agents can still be added within the team's own limits.

```mermaid
stateDiagram-v2
    [*] --> Unlocked: created or moved in within the allowance
    [*] --> Waiting: created past the allowance, Checkout not yet paid
    Unlocked --> Waiting: a paid team ends or is deleted, and this one is now past the allowance
    Waiting --> Unlocked: a team pays, or an older free team goes
    Unlocked --> Paid: Checkout
    Waiting --> Paid: Checkout
    Paid --> Unlocked: cancelled or ended unpaid, within the allowance
    Paid --> Waiting: cancelled or ended unpaid, past it
```

### The free allowance

- **Inside an organization, each free team has its own 100 MB and 3 libraries** (D33), and its own members limit (#375) and throughput (#376, already counted per team). It is in nobody's per-person pool.
- **Outside an organization, D6's per-person pool stays**: 100 MB and 3 libraries across the free teams one person created outside any organization (`freePoolOrganizationIds` gains `company_id IS NULL`). Since a person can now create only one team there, for everyone who signs up from now on the pool is that one team's 100 MB, which is what D33 says. It matters only to people who hold 2 or 3 free organizations today, and keeps them where they are.
  - Rejected: dropping the pool, so that every free team has its own 100 MB everywhere. It would raise those people's free allowance from 100 MB to as much as 300 MB for no reason a customer gave, and needs code; keeping it changes nothing for anyone and needs one condition.
- **D6's daily guardrails stay per person** (`billing-model.md`, "Guardrails not on the plan table"): a free team's syncs draw the daily embedding budgets and library creations of its creator, inside an organization too.

### People who hold 2 or 3 free organizations today

- **They keep every one of them**, each a team outside any organization, with its libraries, members and index. Nothing is deleted or hidden while they are in good standing ("Downgrade below a limit" in `billing-model.md`).
- **Their 100 MB and 3 libraries stay pooled** across them, as today (the point above).
- **They cannot create another team outside an organization** while one of them exists (the one-team rule). Deleting all of them frees it.
- **Once one of them pays,** its owner can make an organization around it and move the others in, each as a free team within the allowance; each that moves leaves the pool and has its own 100 MB. With one paid team and the starting setting, one of the others moves in, and the third stays outside in the pool.
- **Paid organizations today** stay paid teams outside any organization, and each can make an organization the same way. Moving them to the Team plan is #379's.

### When the last paid team ends

**The organization's free teams stay searchable, and adding to them waits until a team pays again** (the `[R]` in `billing-model.md`, "Lifecycle"). With no paid team the allowance is zero, so by the rule above:

- **The oldest team works as a normal Free team,** whether or not it is the one that was paid. A team that has just ended its paid plan also follows the Cancel or non-payment schedule for its content over 100 MB ("Lifecycle").
- **Every other free team waits**: searchable, nothing added. Nothing is deleted while the teams are in good standing.
- **When any team in the organization pays again,** the allowance returns, the oldest waiting teams unlock, and the queue resumes.
- **Deleting a paid team** has the same effect at once; its confirmation names the free teams that will wait.
- **The cost:** a person who once paid can hold the organization's working Free team and also create one team outside an organization. Each such organization exists only because a team paid at least once, so this is at most one extra Free team per organization.
- Rejected: every team of an organization with no paid team waits, the one that was paid included. A company that stops paying would then have no working team at all, while a team outside an organization that cancels keeps working as Free.
- Rejected: free teams of an organization with no paid team are hidden, or deleted after a period. That breaks "nothing is deleted while in good standing".

### Who touches what

```mermaid
C4Component
  title Organizations above teams (D33): what reads what
  Person(orgAdmin, "Organization owner or admin", "Creates teams; sees each team's plan, standing and size")
  Person(teamAdmin, "Team owner or admin", "Manages one team (D17)")
  System_Ext(agent, "MCP client", "An OAuth token or shk_ key of one team")

  Container_Boundary(web, "web") {
    Component(orgPages, "Organization pages", "Next.js", "Teams, create team, move a team in, organization admins")
    Component(teamPages, "Team dashboard", "Next.js", "Today's organization dashboard, one team")
  }
  Container_Boundary(mcp, "mcp") {
    Component(tools, "@shoko/mcp-tools", "MCP SDK", "Tools over one team's libraries")
  }
  Container_Boundary(worker, "worker") {
    Component(sync, "Sync and tick", "Hono", "Limit check per team; alerts")
  }
  Container_Boundary(pkgs, "packages") {
    Component(access, "@shoko/access", "TypeScript", "readableLibraryIds: one team, never reads companies (D16). assertCanManage per team; assertCanManageCompany")
    Component(billing, "@shoko/billing", "TypeScript", "Team standing: paid, free, free waiting. Free pool outside an organization")
    Component(auth, "@shoko/auth", "Better Auth", "Team creation: one team outside an organization, free-team rule inside")
  }
  ContainerDb(db, "Postgres", "Neon", "Tenant tables by organization_id; companies, company_members, organization_states.company_id")

  Rel(orgAdmin, orgPages, "Uses", "HTTPS")
  Rel(teamAdmin, teamPages, "Uses", "HTTPS")
  Rel(agent, tools, "Calls tools", "MCP")
  Rel(orgPages, access, "assertCanManageCompany")
  Rel(orgPages, auth, "Creates teams")
  Rel(orgPages, billing, "Standing of each team")
  Rel(teamPages, access, "assertCanManage, one team")
  Rel(teamPages, billing, "May this team add?")
  Rel(tools, access, "readableLibraryIds, one team")
  Rel(sync, billing, "Cap of this team")
  Rel(access, db, "Team rows only")
  Rel(billing, db, "subscriptions, organization_states, companies")
  Rel(auth, db, "organizations, members, organization_states")
```
