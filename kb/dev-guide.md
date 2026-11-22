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
- **Config** comes from `getConfig()` inside handlers or factories, never at module top level (Next builds without secrets).
- **Logs** are JSON through `createLogger` from `@shoko/config/logger`. Never log tokens, keys, Authorization headers or query text.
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
| An env variable     | `packages/config/src/index.ts` (schema + `Config`), `.env.example`, and a test in `packages/config/test`.                                                                                                                      |

## Tests

- `pnpm test` runs every `apps/*/test` and `packages/*/test` file against the `shoko_test` database. Files run one at a time and truncate tables between tests.
- `@shoko/db/testing` gives `setupTestDatabase()` and `fixtures(db)` for users, organizations, members, agents, libraries, groups and grants.
- Better Auth seeds the MCP resource row once per instance: truncate before `createAuth()` in a test, as `oauth-flow.test.ts` does.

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
    Component(re, "regex.ts / line-matcher.ts", "TS", "pattern translation, time-boxed line matching")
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
- **grep** sends `(?m)` + pattern to turbopuffer, then re-runs the pattern per line in a worker thread with a 2 s budget (JavaScript regexes backtrack). `compileGrepPattern` rejects look-around, backreferences, `\A`/`\z`, nested classes and mid-pattern flags with a message for the agent.
- **Glob semantics are turbopuffer's:** `*` crosses `/` (so `*.md` is recursive), `**/` also matches zero directories.
- **Tests.** `@shoko/search/testing` has an in-memory turbopuffer that enforces the schema rules (glob/regex/filterable). The live suite is `SHOKO_LIVE_TESTS=1 pnpm vitest run packages/search/test/live.test.ts` with `TURBOPUFFER_API_KEY` and `VOYAGE_API_KEY` in the environment; it uses `lib_test-*` namespaces and deletes them. `pnpm --filter @shoko/mcp e2e:live` also exercises the tools when `TURBOPUFFER_API_KEY` is set.
- **Errors.** Throw `SearchError` (or a subclass) for anything the agent should read; the tool layer returns its message. Any other error is logged through `onToolError` and the agent sees a generic tool error.
- **Rate limit.** `createTokenBucket` (60 burst, 1/s per principal) is in memory: each instance has its own buckets, so the effective limit is up to 3x with 3 instances.
