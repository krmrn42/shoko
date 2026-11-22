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
| An MCP tool         | `packages/mcp-tools/src/tools/<name>.ts` with `defineTool`, then append it to `tools` in `tools/index.ts`. Annotations and error mapping are automatic. Add a case to `apps/mcp/test/oauth-flow.test.ts` if it changes auth behaviour. |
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
