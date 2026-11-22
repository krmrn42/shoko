# Developer guide

How the code is cut, so the phase 3 agents can work in parallel. Decisions are in [decisions.md](decisions.md); this file only says where things go.

## Package boundaries

```mermaid
C4Component
  title Shared packages and who owns them after phase 1
  Container_Boundary(apps, "apps/") {
    Component(web, "web", "Next.js", "3c dashboard, 3d marketing and docs")
    Component(mcp, "mcp", "Hono", "3b MCP service")
    Component(worker, "worker", "Hono", "3a ingestion")
  }
  Container_Boundary(pkgs, "packages/") {
    Component(config, "config", "zod", "env + logger, everyone reads")
    Component(db, "db", "Drizzle", "schema + migrations, see rules below")
    Component(auth, "auth", "Better Auth", "phase 1, change with care")
    Component(access, "access", "TS", "D16: the only read-access check")
    Component(tools, "mcp-tools", "MCP SDK", "3b")
    Component(search, "search", "TS", "3a")
    Component(conn, "connectors", "TS", "3a")
    Component(billing, "billing", "TS", "4")
    Component(ui, "ui", "React + Tailwind", "3c and 3d")
  }
  Rel(mcp, tools, "mounts")
  Rel(tools, access, "every call")
  Rel(tools, search, "queries")
  Rel(worker, conn, "fetches")
  Rel(worker, search, "indexes")
  Rel(web, auth, "mounts /api/auth")
  Rel(mcp, auth, "verify only")
  Rel(web, ui, "renders")
```

Internal packages are TypeScript source (`exports` point at `src/*.ts`); Next transpiles them and esbuild bundles them into the mcp and worker images.

## Rules

- **Access.** Turn a library id into a turbopuffer namespace only after `readableLibraryIds` or `assertCanRead` from `@shoko/access` returned it. Never take an organization id, namespace or raw filter from tool input. Use `namespaceForLibrary()` from `@shoko/search`.
- **Denials are tool errors.** Throw `LibraryNotAccessibleError` (same message for missing and forbidden); the MCP layer turns it into `isError: true`. Never a 403.
- **Every Shoko table carries `organization_id`** and references parents by `(id, organization_id)` so cross-tenant rows are impossible in Postgres.
- **Group members** are written as `principal_type` + `principal_id`. The `user_id` / `agent_identity_id` columns are generated; never write them.
- **Config** comes from `getConfig()` inside handlers or factories, never at module top level (Next builds without secrets). Each image sets `SHOKO_SERVICE`; a value that service was not configured with throws when read, so read only what your service needs.
- **OAuth endpoints** are Better Auth's, except `POST /api/auth/oauth2/revoke` (Shoko's, `packages/auth/src/revocation.ts`) and the discovery documents (`authServerMetadata` / `openIdConfigMetadata` in `@shoko/auth`, which add `none` for revocation).
- **Logs** are JSON through `createLogger` from `@shoko/config/logger`. Never log tokens, keys, Authorization headers or query text. Log the `Error` itself (`{ error }`), not its message: in production the logger keeps only name, code, status, stack frames and a redacted message (no SQL parameters, emails, link paths; an HTTP error's body is replaced by its status). Better Auth logs through it too.
- **UI** is black and white only. State is shown with weight, borders, inversion and words. Use `@shoko/ui` primitives; add new ones there, not in an app.

## Where to add things

| Thing               | Where                                                                                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An MCP tool         | `packages/mcp-tools/src/tools/<name>.ts` with `defineTool`, then append it to `tools` in `tools/index.ts`. Get library ids from `resolveLibraries` (it calls `@shoko/access`). Annotations, rate limiting and error mapping are automatic. Add a case to `apps/mcp/test/oauth-flow.test.ts` if it changes auth behaviour. |
| A connector         | `packages/connectors/src/<source>.ts` implementing `Connector`. A new source type also needs the `source_type` enum in `packages/db/src/schema/shoko.ts` and a migration.                                                       |
| A dashboard page    | `apps/web/app/(app)/app/<section>/page.tsx` (replace the placeholder). Sidebar entries live in `sidebar-nav.tsx`. Guard writes with `assertCanManage` from `@shoko/access`.                                                     |
| A marketing page    | `apps/web/app/(marketing)/...`. `connect.md` and `llms.txt` go there too (research 6.2).                                                                                                                                       |
| A table or column   | Edit `packages/db/src/schema/shoko.ts`, run `pnpm db:generate`, commit the SQL in `packages/db/migrations/`. Never edit an applied migration; add a new one.                                                                    |
| A Better Auth plugin | `packages/auth/src/server.ts`, then `pnpm auth:schema` and `pnpm db:generate`. Never hand-edit `schema/auth.ts`.                                                                                                               |
| An env variable     | `packages/config/src/index.ts` (schema + `Config`), `.env.example`, and a test in `packages/config/test`. If a service must have it, add it to `requirements` for that service only (web, mcp, worker; `SHOKO_SERVICE`), then mount it only there in `infra/services.tf`. |

## Signing keys and secrets (security review I2)

- **JWT signing key (MCP access tokens).** Better Auth's JWT plugin keeps Ed25519 keys in the `jwkss` table and rotates them itself: `jwks.rotationInterval` is 90 days (`JWT_KEY_ROTATION_S`), so the first token signed after a key's `expires_at` mints a new key and signs with it. Old keys stay in `/api/auth/jwks` and are accepted by `@shoko/auth/verify` for a 30-day grace period (`JWT_KEY_GRACE_S`; access tokens live 1 hour), and the verifier reloads keys when it sees an unknown `kid`. Clients notice nothing: their next refresh returns a token signed with the new key.
- **Rotate the key now** (suspected leak): `UPDATE jwkss SET expires_at = now() - interval '30 days 1 minute';` in production. The next token mints a new key; tokens signed with the old one stop verifying within a minute (the verifier caches keys for up to 5 minutes, then reloads), so connected clients see one 401 and refresh (refresh tokens are opaque rows, not signed by the key). To keep old tokens working instead, set `expires_at = now()`: they then verify until their 1-hour expiry.
- **Private keys are encrypted with `BETTER_AUTH_SECRET`.** Changing that secret makes existing private keys unreadable ("Failed to decrypt private key") and invalidates sessions. Rotate it with Better Auth's versioned `BETTER_AUTH_SECRETS` (`"2:<new>,1:<old>"`, newest first) rather than replacing the value, or expire every `jwkss` row in the same change so a new key is minted. `API_KEY_PEPPER` must be set separately so that `shk_` keys survive.

## Tests

- `pnpm test` runs every `apps/*/test` and `packages/*/test` file against the `shoko_test` database. Files run one at a time and truncate tables between tests.
- `@shoko/db/testing` gives `setupTestDatabase()` and `fixtures(db)` for users, organizations, members, agents, libraries, groups and grants.
- Better Auth seeds the MCP resource row once per instance: truncate before `createAuth()` in a test, as `oauth-flow.test.ts` does.
- `fixtures().member` inserts a membership directly and skips the organization hooks (no Everyone membership). Use `join()` from `apps/web/test/helpers.ts` when the test needs production behaviour.
- `SHOKO_LIVE_GITHUB=1 pnpm vitest run apps/worker/test/live-github.test.ts` syncs a real public repository (default `chalk/chalk`, or `SHOKO_LIVE_GITHUB_REPO`) through the real connector into the in-memory index. It is skipped otherwise.

## Search and tools

```mermaid
C4Component
  title How a tool call reaches turbopuffer
  Container_Boundary(mcp, "apps/mcp") {
    Component(app, "app.ts", "Hono", "verifies the caller, builds the search service from config")
  }
  Container_Boundary(tools, "packages/mcp-tools") {
    Component(server, "server.ts", "MCP SDK", "registration, rate limit, error mapping, instructions")
    Component(libs, "libraries.ts", "TS", "resolveLibraries: library arg -> ids via @shoko/access")
    Component(t, "tools/*.ts", "TS", "glob, grep, search, read: arguments in, compact text out")
  }
  Container_Boundary(search, "packages/search") {
    Component(svc, "search-service.ts", "TS", "glob, grep, search, read, stats, fan-out")
    Component(idx, "library-index-impl.ts", "TS", "LibraryIndex for the worker")
    Component(chunk, "chunking.ts / text.ts", "TS", "line-aware chunks, normalisation")
    Component(re, "regex.ts / line-matcher.ts", "TS", "pattern translation, RE2 line matching")
    Component(emb, "embedders.ts", "TS", "Voyage, Vertex, fake")
  }
  System_Ext(tp, "turbopuffer", "namespace lib_<libraryId>")
  Rel(app, server, "mounts")
  Rel(server, t, "calls")
  Rel(t, libs, "every call")
  Rel(t, svc, "queries with authorised ids")
  Rel(svc, tp, "query / multiQuery")
  Rel(svc, re, "grep")
  Rel(svc, emb, "query vectors")
  Rel(idx, chunk, "chunks")
  Rel(idx, emb, "document vectors")
  Rel(idx, tp, "write")
```

- **Contract.** The worker uses `createLibraryIndexFromConfig(config)` (or `createLibraryIndex`) and the `LibraryIndex` interface in `library-index.ts`. `contentHash` is sha256 of the content string's UTF-8 bytes as given; `decodeDocumentBytes()` helps connectors turn raw bytes into text (returns `null` for binary).
- **Chunks partition documents.** Stored chunks never overlap, so `read` reassembles by concatenation and a grep hit is reported once. Overlap (title, path, tail of the previous chunk) goes only into the text that is embedded. A line longer than 2,000 characters is cut into pieces that each report that line.
- **Line numbers** are 1-based over the normalised text (BOM dropped, CRLF and CR to LF, lone surrogates to U+FFFD).
- **Replacing a document** writes chunk ids `<sha256(sourceId)[0:32]>:<n>` and, in the same request, deletes `doc_id = X AND chunk >= n`. Safe in any order; see the header of `library-index-impl.ts`.
- **grep** sends `(?m)` + pattern to turbopuffer, then re-runs the pattern per line with RE2 (`re2js`, a pure-JavaScript port: linear time, no native code, bundles as is) in the request's thread, yielding to the event loop every 5 ms and stopping at a 1.5 s budget (security review M1; it used to be a JavaScript RegExp in a worker thread per grep). `compileGrepPattern` emits one string that RE2 and turbopuffer's Rust engine both read (`\x{...}`, `\p{Greek}`), and rejects look-around, backreferences, `\A`/`\z`, nested classes and mid-pattern flags with a message for the agent.
- **Glob semantics are turbopuffer's:** `*` crosses `/` (so `*.md` is recursive), `**/` also matches zero directories.
- **Tests.** `@shoko/search/testing` has an in-memory turbopuffer that enforces the schema rules (glob/regex/filterable). The live suite is `SHOKO_LIVE_TESTS=1 pnpm vitest run packages/search/test/live.test.ts` with `TURBOPUFFER_API_KEY` and `VOYAGE_API_KEY` in the environment; it uses `dev_lib_test-*` namespaces and deletes them. Namespaces are `<prefix><libraryId>`: `lib_` in production only; every other environment defaults to `dev_lib_` (`TURBOPUFFER_NAMESPACE_PREFIX`, I5) and the config refuses `lib_` outside production. `pnpm --filter @shoko/mcp e2e:live` also exercises the tools when `TURBOPUFFER_API_KEY` is set. `E2E_PASS=fake scripts/e2e-local.sh` runs the whole system locally with a local fake turbopuffer (`apps/mcp/scripts/fake-turbopuffer.ts`; only public GitHub is contacted), and `E2E_LIVE=1 E2E_PASS=fake|voyage` against a real (development) turbopuffer account. It reads email verification links from the web app's console email fallback (development only), so it runs the web app with `next dev`. It runs (sign-up, dashboard operations, worker, GitHub, turbopuffer, MCP over OAuth and an API key, re-sync, deletion); see the header of the script.
- **Errors.** Throw `SearchError` (or a subclass) for anything the agent should read; the tool layer returns its message. Any other error is logged through `onToolError` and the agent sees a generic tool error.
- **Rate limit.** `createTokenBucket` (60 burst, 1/s per principal) plus a per-organization bucket (300 burst, 5/s across all its people and agents) and at most 2 concurrent greps per organization (`createConcurrencyLimiter`; a third gets a tool error asking to retry). All in memory: each instance has its own, so the effective limits are up to 3x with 3 instances.

## Adding a connector

1. Add the source type to the `source_type` enum (migration) and to `SourceType` in `@shoko/connectors`.
2. Describe the form in `packages/connectors/src/sources.ts`. Keys and types there are a contract with the dashboard.
3. Write `packages/connectors/src/<source>.ts` with a `create<Source>Connector(options)` factory and register it in `registry.ts`. Use `HttpClient` from `http.ts` for every request: it retries 429 and 5xx, honours `Retry-After`, spaces requests (`minIntervalMs`), follows no redirect unless you allow its host, and never logs. A user-supplied host must pass an allow-pattern first (see `site-url.ts`).
4. Rules every connector follows:
   - `validate` throws `ConnectorError` with a message a non-engineer can act on (which token, where to get it, which key is unknown).
   - `list(ctx, cursor)` returns one page and an opaque cursor. It must be deterministic for a given cursor, because the engine re-requests the same page when a slice resumes. Return every document, including ones over the per-file cap (set `bytes`); the engine skips and counts them.
   - `sourceId` is stable for the life of the document (an id, not a title). `path` is unique within the library and glob-friendly (`pathSegment()`). `version` is the cheapest change signal the listing has (blob sha, `updatedAt`, version number); equal version and path means no fetch.
   - `fetch` returns null for a document that is gone or turns out unindexable. Implement `fetchMany` when the source can return many documents in one request.
5. Test against recorded HTTP with `mockFetch` from `packages/connectors/test/helpers.ts`: pagination, rate limiting, error messages, and conversion.

## How a sync runs

```mermaid
sequenceDiagram
  participant Q as Cloud Tasks (or direct call locally)
  participant W as worker POST /sync
  participant D as Postgres
  participant C as Connector
  participant I as LibraryIndex
  Q->>W: {libraryId, syncRunId?, slice?}
  W->>D: take the lease (libraries.locked_until)
  W->>D: find or create the run, drop the delivery if that slice already ran
  loop pages until the slice budget is used
    W->>C: list(cursor)
    W->>D: diff the page against documents (source_version, path, title, url)
    W->>C: fetchMany / fetch what changed
    W->>I: upsertDocuments (batches of 32 docs or 4 MB)
    W->>D: upsert manifest rows (last_seen_run_id = run), heartbeat the lease
  end
  alt listing complete
    W->>I: deleteDocuments(rows not seen by this run)
    W->>D: run succeeded, library ready, totals, next_sync_at
  else budget used
    W->>D: save cursor, release lease
    W->>Q: enqueue slice n+1
  end
```

- The slice budget is `SYNC_SLICE_SECONDS` (default 900), under the worker's 20-minute request timeout. The lease lasts the budget plus 5 minutes.
- A resumed slice re-lists the page it stopped in; documents already handled by the run compare equal and are skipped. The run's counters stay exact: a document counts as seen when its manifest row first gets this run's `last_seen_run_id`, and one skipped without a manifest update (too big, blank, gone, invalid, over the storage cap) is remembered in the cursor's `pageSkipped` until its page completes, so it is neither fetched nor counted again.
- Outcomes: `succeeded`, `continued`, `failed` (with a user-facing `libraries.last_error`), `duplicate` (that slice or run already finished), `locked` (another slice holds the lease: 409 for a continuation so Cloud Tasks retries, 200 for a fresh request), `gone`. Unexpected errors (database, index) return 500, keep the run, and fail it after 5 in a row.
- Caps: the free plan holds 100 MB across the organization and syncs only its 3 oldest libraries; a paid plan with `spend_ceiling_cents` allows bytes up to where the projected monthly cost would pass the ceiling. At the cap a sync does not stop: new documents and growing updates that do not fit are skipped (no manifest row, or the old row with its old `source_version`, so a later sync fetches them again), shrinking and same-size updates and deletions are applied, the run succeeds and the library ends `limit_reached` with the count in `last_error`. `limit_reached` libraries are searchable and scheduled like `ready` ones.
- If a complete listing returns nothing while the index has documents, the run fails instead of deleting everything.
- `POST /internal/tick` (Cloud Scheduler, every 5 minutes) enqueues due libraries (free plans at daily frequency), resumes runs whose task was lost, fails runs stuck for 6 hours, and writes today's `usage_days` row per organization (peak stored bytes and weighted GB-days; ingested bytes are added during sync).
- `POST /internal/delete-library` deletes the namespace, then the library row (documents, runs and grants cascade), then the organization if its deletion was requested and this was its last library. It only acts on a library already marked `deleting`; a library id with no row anywhere still gets its namespace (`<prefix><libraryId>`) deleted (outcome `gone`).
- **Deleting an organization** (dashboard, or account deletion for an organization the user is alone in) sets `organization_states.deletion_requested_at` and, in one transaction, marks every library `deleting` and removes members, invitations, OAuth consents and tokens, disables agents and revokes their keys: the organization is gone for sign-in, the dashboard, MCP and `@shoko/access` at once. The row itself stays until the worker has deleted the last namespace (`finishOrganizationDeletion`); the tick retries both. Better Auth's `POST /organization/delete` is disabled. `pnpm --filter @shoko/worker orphans` lists namespaces with this environment's prefix that no library row owns; `--apply` deletes them.
- The worker's `LibraryIndex` is `createLibraryIndexFromConfig(config, { specFor })` (apps/worker/src/library-index.ts): each write embeds with the model recorded on the library row (D13). Without `TURBOPUFFER_API_KEY`, development and tests use an in-memory index and production answers 503 to `/sync`.
- **Embedding model per library.** At the first index the engine stamps the library with the model actually used (clearing the namespace first). An indexed library whose model this deployment cannot produce fails its sync with a clear message; semantic search reports that it could not search that library (`Use mode keyword or grep`) and hybrid falls back to keyword with a note.
- **Rate-limited embeddings.** `VOYAGE_REQUESTS_PER_MINUTE` / `VOYAGE_TOKENS_PER_MINUTE` turn on a client-side window in the worker; a 429 waits its full `Retry-After` within a 120 s budget per batch. Upsert batches are then sized to about a minute of tokens. `EmbeddingRateLimitedError` ends the slice and the next one is scheduled after the wait (`SyncJob.notBefore`, Cloud Tasks `scheduleTime`). A single document that cannot be embedded within the budget is deferred and the run ends `failed`, never `ready`.
- **Bad documents** (empty or >4000-byte path or source id) are skipped and counted; source ids are deduped within an upsert (last wins). The manifest's `content_hash` and `bytes` are the index's own results (sha256 and length of the content's UTF-8 bytes as given).
- **Deletions** the worker refused (a slice held the lease) are re-sent by the tick after 10 minutes; a slice that sees its library marked `deleting` releases the lease at once.
