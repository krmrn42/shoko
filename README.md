# Shoko

Let your agent search your docs. Shoko gives AI agents read-only search over a team's data sources through one remote MCP server.

Decisions, architecture and plan live in [`kb/`](kb/README.md). Conventions for contributors are in [`kb/dev-guide.md`](kb/dev-guide.md).

## Layout

| Path                  | What                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------- |
| `apps/web`            | Next.js 16: marketing, dashboard, sign-in, OAuth authorization server (`/api/auth`)       |
| `apps/mcp`            | Hono: the MCP endpoint `POST /mcp`, protected-resource metadata, token and API key checks |
| `apps/worker`         | Hono: ingestion worker, `POST /sync` (stub until phase 3a)                                |
| `packages/config`     | zod-validated environment, JSON logger                                                    |
| `packages/db`         | Drizzle schema, migrations, migrate and seed scripts, test helpers                        |
| `packages/auth`       | Better Auth setup, React client, standalone bearer verifier, `shk_` API keys              |
| `packages/access`     | Which libraries a principal may read (the single tenant-isolation check)                  |
| `packages/mcp-tools`  | MCP tool registry and the stateless MCP handler                                           |
| `packages/search`     | turbopuffer namespace rule, embedder interface (phase 3a fills it)                        |
| `packages/connectors` | Connector interface, source-token encryption (phase 3a fills it)                          |
| `packages/billing`    | Plans, limits, usage weights (phase 4 fills it)                                           |
| `packages/ui`         | Design system: black and white, IBM Plex, Tailwind v4                                     |

## Requirements

- Node 24 (`.nvmrc`)
- pnpm 12, through Corepack: `npm install -g corepack@latest && corepack enable` (the version comes from `packageManager` in `package.json`)
- Docker, for Postgres

## Run it locally

A complete, seeded Shoko with every vendor faked, private to this checkout or worktree:

```sh
pnpm install
docker compose up -d              # Postgres 18 on localhost:55432 (also creates shoko_test)
pnpm stack up                     # own database, free ports, web + mcp + worker; prints URLs, accounts, an API key
pnpm stack status
pnpm stack mail new@fresh.test    # the latest email to an address (subject and links), from the web app's log
pnpm stack down                   # stop and drop the database
```

It reads no `.env` file. Accounts (password `shoko-dev-password`): `owner@acme.test`, `admin@acme.test`, `member@acme.test` (no grant), `owner@other.test` (another organization); `new@fresh.test` is free for sign-up. State is in `.stack.json`, logs in `.stack/logs/`. The index is a local fake, so GitHub libraries cannot be added or synced there.

`pnpm stack up --stripe` adds billing against Stripe test mode (the one case that reads a key: a test key from a file of its own or a named variable, never a live one and never `.env` unless you name it), and `scripts/e2e-stripe-test.sh` runs the whole paid path on such a stack: see kb/dev-guide.md, "Stripe test-mode run".

To run against your own `.env.local` instead (real integrations, fixed ports):

```sh
node scripts/dev-env.mjs          # writes .env.local with fresh local secrets
pnpm db:migrate
pnpm dev                          # web :3100, mcp :3101, worker :3102
```

Open http://localhost:3100, create an account (you get a personal organization), then:

```sh
pnpm db:seed                      # a sample library, an "Everyone" group and a grant per organization
```

Ports are deliberately off the common defaults:

| Service  | Local URL             | In containers  |
| -------- | --------------------- | -------------- |
| web      | http://localhost:3100 | `$PORT` (8080) |
| mcp      | http://localhost:3101 | `$PORT` (8080) |
| worker   | http://localhost:3102 | `$PORT` (8080) |
| Postgres | localhost:55432       | 5432           |

### Environment

All three apps read the same variables through `@shoko/config` ([`.env.example`](.env.example) documents each). Precedence: real environment, then `.env.local`, then `.env`, all from the repository root; a variable set earlier (even blank) is never overridden. Shoko never writes `.env`. The blank alias lines in `.env.local` stop real third-party keys in `.env` from being used by accident; delete a line to opt in.

Optional integrations (turbopuffer, Voyage or Vertex, Resend, Stripe, Cloud Tasks) switch off when unset. Without Resend, invitation links are printed to the web app's log.

## Check it

```sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test                         # needs Postgres (docker compose up -d); uses the shoko_test database
pnpm test:coverage                # the same with coverage; fails under a floor in vitest.config.ts (CI runs this)
pnpm coverage:changed             # changed lines against origin/main; fails under 90% in packages/*
pnpm build                        # web, mcp, worker
```

`apps/mcp/test/oauth-flow.test.ts` runs the whole connect path in-process: 401 challenge, metadata, dynamic client registration, sign-up, authorize with PKCE and `resource`, consent, token, refresh rotation, `list_libraries` with a 2026-07-28 client and a 2025-era client, API keys, and rejection of wrong-audience tokens. Treat it as the regression check for auth and MCP.

Against running servers (`pnpm dev` or the containers below):

```sh
pnpm --filter @shoko/mcp e2e:live
```

Try the MCP endpoint by hand:

```sh
curl -i -X POST http://localhost:3101/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
# 401, WWW-Authenticate: Bearer resource_metadata="http://localhost:3101/.well-known/oauth-protected-resource/mcp", scope="libraries:read"
curl http://localhost:3101/.well-known/oauth-protected-resource/mcp
curl http://localhost:3100/.well-known/oauth-authorization-server
```

## Containers

Build from the repository root:

```sh
docker build -f apps/web/Dockerfile -t shoko-web .
docker build -f apps/mcp/Dockerfile -t shoko-mcp .
docker build -f apps/worker/Dockerfile -t shoko-worker .
```

Run them against the compose database (the worker image also carries the migrations):

```sh
ENV=(--network shoko_default --env-file .env.local -e DATABASE_URL=postgres://shoko:shoko@postgres:5432/shoko)
docker run --rm "${ENV[@]}" -e MIGRATIONS_DIR=/app/migrations shoko-worker node db/migrate.mjs
docker run -d --name shoko-web "${ENV[@]}" -p 3100:8080 shoko-web
docker run -d --name shoko-mcp "${ENV[@]}" -p 3101:8080 shoko-mcp
docker run -d --name shoko-worker "${ENV[@]}" -p 3102:8080 shoko-worker
```

The images run with `NODE_ENV=production`, which refuses the fake embedder and requires `TOKEN_ENCRYPTION_KEY`. For a local smoke test add `-e EMBEDDING_PROVIDER=voyage -e VOYAGE_API_KEY=unused` (nothing calls Voyage yet).

## Deploy

Production runs on Cloud Run in the GCP project `stillshoko` with Neon Postgres. One command builds, pushes, migrates and applies Terraform for a git ref:

```sh
infra/deploy.sh <git-ref>         # infra/deploy.sh --plan checks for drift
```

A pull request that changes `infra/` gets the full `terraform plan` of its head against production as a comment, computed by a read-only identity (`.github/workflows/terraform-plan.yml`, `infra/plan.tf`).

URLs, secrets, rollback, logs, secret rotation and the custom-domain switch are in [`kb/infra.md`](kb/infra.md).

## Database

```sh
pnpm db:generate                  # after editing packages/db/src/schema/shoko.ts: writes a migration
pnpm db:migrate
pnpm auth:schema                  # after changing Better Auth plugins: regenerates schema/auth.ts
```

Commit the generated migration with the schema change.
