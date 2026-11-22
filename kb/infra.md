# Infrastructure

Google Cloud project **`stillshoko`** (display name "Shoko"), project number **671821410117**, billing account `019291-2CC1C9-145786`, region `us-central1`. Terraform in `infra/`, state in `gs://stillshoko-tfstate` (versioned, uniform access, public access prevented). Production database on Neon. Decisions: D8, D9, D11, D13, D14, D15, D19, D23.

## What is live (since 2026-11-22)

`build/launch` (PR #14) runs since 2026-11-22 12:49 UTC: images `web:5258fc6cf310-d28833`, `mcp:5258fc6cf310`, `worker:5258fc6cf310`, migrations `0000` to `0006` applied (7 rows in `drizzle.__drizzle_migrations`), Terraform from `2463e21` (the same application code plus `infra/logging.tf`). It was first deployed as `555d7b32e29e` at 12:28 UTC; `5258fc6` adds the fixes found by the production check that day (see "Verified on 2026-11-22 (launch)"). Before it: the release deploy `9d6bd64b0ebb` (`build/release`, PR #11, 10:28 UTC) and the foundation deploy `f51fed2f0f39`. Billing runs without Stripe: everyone is on the free plan and the pricing and Billing pages say paid plans cannot be bought yet.

| Service | URL | Access |
|---|---|---|
| web | https://web-671821410117.us-central1.run.app | public. OAuth issuer, sign-up, dashboard |
| mcp | https://mcp-671821410117.us-central1.run.app/mcp | public. MCP endpoint (protected resource) |
| worker | https://worker-671821410117.us-central1.run.app | private: only `tasks-invoker` may invoke (anyone else gets 403 from Google's front end) |

Cloud Run also answers on the older `*-<hash>-uc.a.run.app` hostnames; the apps advertise only the deterministic URLs above. The custom domain is not live yet (see "Custom domain").

```mermaid
C4Container
  title Shoko production on 2026-11-22 (build/launch)
  Person(user, "User", "Browser")
  System_Ext(client, "MCP client", "Claude, Cursor, headless agent")
  System_Ext(neon, "Neon Postgres", "free plan, aws-us-east-2, pooled endpoint, TLS")
  System_Ext(github, "GitHub", "public repositories, REST API")
  System_Ext(resend, "Resend", "email from stillshoko.com")
  System_Ext(tpuf, "turbopuffer", "gcp-us-central1")
  System_Ext(voyage, "Voyage AI", "embeddings")

  System_Boundary(gcp, "GCP project stillshoko, us-central1") {
    Container(web, "web", "Next.js, Cloud Run", "OAuth authorization server, sign-up, dashboard")
    Container(mcp, "mcp", "Hono, Cloud Run", "POST /mcp, protected-resource metadata")
    Container(worker, "worker", "Hono, Cloud Run, private", "sync engine, tick, library deletion")
    Container(migrate, "migrate", "Cloud Run job", "worker image, node db/migrate.mjs")
    Container(sched, "worker-tick", "Cloud Scheduler", "every 5 min, enabled")
    Container(tasks, "sync-jobs, sync-jobs-free", "Cloud Tasks queues", "OIDC as tasks-invoker; free-plan syncs use sync-jobs-free")
    Container(sm, "Secret Manager", "11 secrets", "each service mounts only its own")
    Container(logs, "Cloud Logging", "_Default bucket", "exclusion drops request-log entries whose URL carries a token or invitation id")
  }

  Rel(user, web, "HTTPS")
  Rel(client, web, "OAuth 2.1: DCR, authorize, token")
  Rel(client, mcp, "MCP over HTTPS, Bearer JWT or shk_ key")
  Rel(web, neon, "pg pool, TLS")
  Rel(mcp, neon, "pg pool, TLS: signing keys, access")
  Rel(worker, neon, "pg pool, TLS")
  Rel(migrate, neon, "migrations")
  Rel(web, resend, "password reset, invitations")
  Rel(web, tasks, "enqueue sync, deletion")
  Rel(worker, tasks, "enqueue continuation, tick work")
  Rel(web, github, "validate a repository")
  Rel(sched, worker, "POST /internal/tick, OIDC")
  Rel(tasks, worker, "POST /sync, /internal/delete-library, OIDC")
  Rel(worker, github, "list and fetch")
  Rel(worker, voyage, "document embeddings, paced to 3 req / 10k tok per min")
  Rel(worker, tpuf, "write, delete namespace")
  Rel(mcp, tpuf, "query")
  Rel(mcp, voyage, "query embeddings")
  Rel(web, logs, "request lines, path without query")
  Rel(worker, logs, "request lines, sync results")
```

## What exists in GCP

| Thing | Name |
|---|---|
| Cloud Run services | `web` (512 MiB), `mcp` (256 MiB), `worker` (512 MiB, 1200 s timeout, concurrency 4). All: 1 vCPU, min 0, max 3 instances, request-based billing, startup CPU boost, no VPC connector |
| Cloud Run job | `migrate`: worker image, `node db/migrate.mjs`, runs as `worker-runtime`, no retries, 300 s timeout |
| Cloud Scheduler | `worker-tick`, `*/5 * * * *` UTC, POST `worker` + `/internal/tick` with OIDC as `tasks-invoker`. Enabled since 2026-11-22 (`worker_tick_paused = false`); ticks answered 200 |
| Service accounts | `web-runtime`, `mcp-runtime`, `worker-runtime`, `tasks-invoker`, `deployer` (all `@stillshoko.iam.gserviceaccount.com`). Names are `*-runtime` because account ids need 6+ characters |
| Artifact Registry | Docker repo `us-central1-docker.pkg.dev/stillshoko/shoko`; keeps the 5 most recent versions, deletes untagged after 3 days. One release is about 210 MB compressed (web 96, mcp 57, worker 57) |
| Cloud Tasks queues | `sync-jobs` (not `sync`: that name was reserved by an earlier deleted queue for a week): 2 dispatches/s, 3 concurrent, 5 attempts, backoff 10s to 300s. `sync-jobs-free`: 1 dispatch/s, 1 concurrent, same retries, for free-plan syncs so they cannot starve paid ones; its name reaches web and worker as `TASKS_QUEUE_FREE`; since `build/launch` every free-plan sync goes there (seen in production: `executedLastMinuteCount` 1 on `sync-jobs-free`, none on `sync-jobs`) |
| Workload Identity Federation | pool `github`, provider `github`. Condition: repository `krmrn42/shoko`, `ref == refs/heads/main`, `environment == production`, `job_workflow_ref == krmrn42/shoko/.github/workflows/deploy.yml@refs/heads/main`. `workloadIdentityUser` on `deployer` is bound to the single subject `repo:krmrn42/shoko:environment:production` (since 2026-11-22; before, any branch or workflow of the repository could impersonate the deployer) |
| Budget | "Shoko monthly", $5, alerts at 50%, 90%, 100% of actual spend, emails billing admins |
| APIs | run, artifactregistry, secretmanager, cloudtasks, cloudscheduler, iam, iamcredentials, sts, cloudresourcemanager, aiplatform, billingbudgets, monitoring, logging (plus serviceusage, cloudbilling) |
| Domain mappings | none yet (`domain_mappings_enabled = false`, see "Custom domain") |
| Logging exclusion | `run-request-urls-with-credentials` (`infra/logging.tf`, since 2026-11-22): Cloud Run's own request log (`run.googleapis.com/requests`) stores the full URL and referer, and the email-verification link, the password-reset page and invitations carry a credential there. Entries whose URL or referer contains `token=` or `/accept-invitation/` are not stored (probed 2026-11-22: a control URL was stored, the token and invitation URLs were not). mcp and worker still write their own request line (path only); web writes none for pages, so those requests leave no entry at all |

IAM besides secrets: `web` and `worker` are Cloud Tasks enqueuers on both queues and may act as `tasks-invoker` (the worker enqueues continuations, the tick's due syncs and re-sent deletions to `/sync` and `/internal/delete-library`); No service has `roles/aiplatform.user` (removed in the second security review, I-4: the Vertex fallback embedder is not used; switching `embedding_provider` to `vertex` needs it back for `mcp` and `worker`); `allUsers` may invoke `web` and `mcp`; only `tasks-invoker` may invoke `worker`, and `worker` has internal ingress (Cloud Tasks and Cloud Scheduler in this project reach its run.app URL; the internet gets 404). Workload Identity Federation pins the repository by name and numeric id (`github_repository_id`). `deployer` has `artifactregistry.writer` on the repo, `run.developer` and `serviceusage.serviceUsageConsumer` on the project, `serviceAccountUser` on the three runtime accounts, and `storage.objectAdmin` on the state bucket only.

## Database (Neon)

| | |
|---|---|
| Project | `damp-shape-40885855`, region `aws-us-east-2`, Postgres 18, org `org-empty-truth-18795370`, plan **free** (`subscription_type: free_v3`) |
| Branch | `production` (`br-raspy-wildflower-be47vfsq`), default and primary |
| Database / role | `neondb` / `neondb_owner` (the defaults; the project is dedicated to Shoko, so no separate database or role) |
| Endpoint | `ep-aged-hat-be0sezjo`, read-write, 0.25 to 2 CU autoscaling. The app connects to the **pooled** host `ep-aged-hat-be0sezjo-pooler.c-9.us-east-2.aws.neon.tech` (PgBouncer, transaction mode) |
| Scale to zero | on: `suspend_timeout_seconds: 0` means the plan default (5 minutes idle); the free plan cannot turn it off. Measured resume: first query on an idle endpoint about 1.2 s from this machine, 0.45 s warm |
| Free-plan limits seen through the API | 1 GiB logical size per branch (`branch_logical_size_limit_bytes: 1073741824`), 10 branches, 6 h history (point-in-time restore window), max 2 CU. Neon's published free allowance also caps compute hours per month; the API does not report it |
| Schema | 32 tables in `public` plus `drizzle.__drizzle_migrations`; migrations `0000` to `0006` applied 2026-11-22 (`0003` to `0005` with the launch deploy, `0006_jwks_expiry` with `5258fc6`). The signing key minted at the foundation deploy now expires 2027-02-20 08:45 UTC; Better Auth mints the next one on the first token signed after that, and the old one verifies for 30 more days |

`database-url` holds the pooled connection string with `sslmode=verify-full&channel_binding=require`. `verify-full` is what `pg` 8.x already does for `require` (it warns about it on every start otherwise) and is also what libpq calls certificate plus hostname checking. Neon refuses non-TLS connections (checked: "connection is insecure").

**Driver and the pooler, verified 2026-11-22** with `pg` 8.23.1 (the app's driver, through Drizzle and Better Auth) against the pooled host: 20 concurrent parameterized queries, 20 named prepared statements reused across pooled clients, and a transaction with a temp table all succeed. Neon's PgBouncer supports protocol-level prepared statements, and Drizzle's node-postgres driver sends unnamed statements anyway, so no driver change is needed. Migrations also run through the pooler (Drizzle's migrator uses one transaction, no session state). Pool size stays at `DATABASE_POOL_MAX=5` per instance (3 instances x 3 services x 5 = 45, well under the pooler's limit).

## Secrets

Values never pass through Terraform or its state. Each has exactly one enabled version. Readers are derived from the per-service env map in `infra/services.tf`.

| Secret | Env var | Mounted in | Value |
|---|---|---|---|
| `database-url` | DATABASE_URL | web, mcp, worker, migrate job | Neon pooled URL (v1) |
| `better-auth-secret` | BETTER_AUTH_SECRET | web | generated (v1) |
| `api-key-pepper` | API_KEY_PEPPER | web (creates `shk_` keys), mcp (checks them) | generated 32 bytes (v1). Separate so rotating `better-auth-secret` cannot invalidate `shk_` keys |
| `token-encryption-key` | TOKEN_ENCRYPTION_KEY | web (encrypts pasted tokens), worker (decrypts) | generated 32 bytes (v1) |
| `turbopuffer-api-key` | TURBOPUFFER_API_KEY | mcp, worker | owner's key (v1) |
| `voyage-api-key` | VOYAGE_API_KEY | mcp (queries), worker (documents) | owner's key (v1) |
| `resend-api-key` | RESEND_API_KEY | web (required: web does not start in production without it) | owner's key (v1) |
| `github-token` | GITHUB_TOKEN | (web, worker once it has a version) | none yet, not mounted, no reader. Owner action 10 |
| `stripe-secret-key` | STRIPE_SECRET_KEY | (web: checkout, portal; worker: usage to the meter; once it has a version and is in `optional_secrets_ready`) | none, not mounted, no reader |
| `stripe-webhook-secret` | STRIPE_WEBHOOK_SECRET | (web once ready) | none, not mounted, no reader |
| `worker-shared-secret` | WORKER_SHARED_SECRET | not mounted | generated (v1). Local dev and CI only: in production Cloud Run IAM consumes the Authorization header before the worker sees it, so the worker is reached only through Cloud Tasks or Scheduler OIDC |

Not created: `EDGE_SECRET` (only for the Cloudflare fallback in D19; when set, mcp answers 404 to anything without the header).

Secret readers (`roles/secretmanager.secretAccessor`) are derived from what each service actually mounts (`local.mounted_secret_env`), so they match exactly; an optional secret without a version has no reader.

Plain env (`infra/services.tf`):

| Variable | web | mcp | worker |
|---|---|---|---|
| `EMBEDDING_PROVIDER=voyage` | yes | yes | yes |
| `WEB_PUBLIC_URL`, `MCP_PUBLIC_URL` | yes | yes | (removed from the worker with the launch deploy: it reads neither) |
| `WORKER_URL`, `GCP_PROJECT_ID`, `TASKS_QUEUE=sync-jobs`, `TASKS_QUEUE_FREE=sync-jobs-free`, `TASKS_LOCATION`, `TASKS_INVOKER_SA` | yes | | yes |
| `TURBOPUFFER_REGION=gcp-us-central1` | | yes | yes |
| `TURBOPUFFER_NAMESPACE_PREFIX=lib_` (production's prefix, I5; never change it while namespaces exist) | | yes | yes |
| `EMAIL_FROM="Shoko <hello@stillshoko.com>"`, `TRUSTED_PROXY_HOPS=0` (L6; verified in production on 2026-11-22: the app keys on the address Google's front end appends last) | yes | | |
| `STRIPE_PRICE_ID`, `STRIPE_PORTAL_CONFIGURATION_ID`, `STRIPE_AUTOMATIC_TAX` (only when the Terraform variables are set, owner action 12; not set today) | yes | | |
| `FREE_DAILY_EMBED_BYTES=200000000` (H2; counted in `counters` as `free-embed-bytes:<date>`) | | | yes |
| `VOYAGE_REQUESTS_PER_MINUTE=3`, `VOYAGE_TOKENS_PER_MINUTE=10000` (Terraform `voyage_requests_per_minute` / `voyage_tokens_per_minute`; `null` removes them, owner action 11) | | | yes |

The images set `NODE_ENV=production`, `PORT=8080` and `SHOKO_SERVICE` (web, mcp, worker). mcp embeds one short query per semantic or hybrid search and does not pace itself; while a sync is embedding under the 3-requests-a-minute cap, a query can get a 429, and hybrid then falls back to keyword with a note.

### Per-service configuration (since 2026-11-22)

`packages/config` declares every variable each service reads (`SERVICE_ENV`, since `build/launch`) and, with `SHOKO_SERVICE` set by each image, ignores the rest, so a service behaves locally as in production; `packages/config/test/service-env.test.ts` parses `infra/services.tf` and fails if a service is given a variable it does not declare or cannot start with what it gets. It validates per service: web needs `RESEND_API_KEY` in production (since `build/launch`),  `BETTER_AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY` and a way to reach the worker; mcp needs `API_KEY_PEPPER` (or the auth secret to derive it) and the embedding key; the worker needs `TOKEN_ENCRYPTION_KEY`, the embedding key and Cloud Tasks. Reading a value a service was not given throws a `ConfigError` naming it. Without `SHOKO_SERVICE` (local development, scripts) everything is required. So mcp no longer holds the token-encryption key or the auth secret, web no longer holds the Voyage key, and the worker no longer holds the auth secret or Stripe.

## Public URLs, issuer and audience

| Value | Comes from | Today |
|---|---|---|
| OAuth issuer (`iss` in every access token, AS metadata `issuer`, `iss` on the authorization response) | `WEB_PUBLIC_URL` (`config.auth.issuer`; Better Auth `baseURL`; JWT plugin issuer) | `https://web-671821410117.us-central1.run.app` |
| Authorization endpoints | `WEB_PUBLIC_URL` + `/api/auth/oauth2/...` | |
| Protected resource (`resource` in PRM, `aud` in tokens, RFC 8707 `resource` parameter clients must send) | `MCP_PUBLIC_URL` + `/mcp` (`config.mcp.resource`) | `https://mcp-671821410117.us-central1.run.app/mcp` |
| PRM location in the 401 challenge | `MCP_PUBLIC_URL` + `/.well-known/oauth-protected-resource/mcp` | |
| Trusted browser origin for sign-in (CSRF) and allowed `Origin` on `POST /mcp` | `WEB_PUBLIC_URL` | |
| Session cookies | host-only on the web host, `__Secure-` prefix on https | |
| `oauth_resources` row | Better Auth seeds a row for `config.mcp.resource` on first use, **insert-only**: a new URL adds a row, the old one stays | one row, the run.app resource |

Terraform sets both from `web_public_url` / `mcp_public_url` (empty = the run.app URL), so the switch is a variable change. Its consequences are not.

## Switch to the custom domain

Prerequisites: mappings created and certificates provisioned (owner actions 1b and 1c, "Custom domain: DNS records" in owner-actions.md), and `curl https://stillshoko.com/api/health` and `curl https://mcp.stillshoko.com/health` both answer.

1. In `infra/variables.tf` set `web_public_url = "https://stillshoko.com"` and `mcp_public_url = "https://mcp.stillshoko.com"`, commit, `infra/deploy.sh <ref>`.
2. Check the documents: `curl https://mcp.stillshoko.com/.well-known/oauth-protected-resource/mcp` shows `resource: https://mcp.stillshoko.com/mcp` and `authorization_servers: ["https://stillshoko.com"]`; `curl https://stillshoko.com/.well-known/oauth-authorization-server` shows `issuer: https://stillshoko.com`.
3. Run the live check against the new URLs ("Verify a deploy" below).
4. Delete the stale resource row so the old audience can no longer be minted: `delete from oauth_resources where identifier = 'https://mcp-671821410117.us-central1.run.app/mcp';` (cascades its client links).

What breaks for clients connected before the switch:

- **Every access token stops working at once.** Their `iss` is the run.app web URL and their `aud` the run.app MCP URL; mcp now checks the new issuer and audience and answers 401 `invalid_token`.
- **Refresh does not rescue them.** A client refreshes at the token endpoint it discovered (the run.app web URL still reaches the same service) with `resource` = the old URL. Until step 4 the old `oauth_resources` row still exists, so Better Auth may mint a token with the new issuer and the old audience, which mcp rejects; after step 4 the refresh fails with `invalid_target`. Either way the client must authorize again.
- **A client configured with the old MCP URL cannot simply re-authorize.** The old host still serves mcp, but its metadata now says `resource: https://mcp.stillshoko.com/mcp`, which does not match the URL the client was given; spec-following clients (Claude among them) refuse a mismatched resource. Users must remove the server and add `https://mcp.stillshoko.com/mcp`.
- **Browser sessions end**: cookies are host-only on the run.app host. Users sign in again on stillshoko.com. Sign-in forms served from the old host fail the trusted-origin check.
- **Unaffected:** `shk_` API keys (no issuer or audience; the pepper does not change), users, organizations, libraries, grants, JWT signing keys, DCR client ids (they are rows in the same database; clients usually register again anyway because they key registrations by issuer).
- `www.stillshoko.com` answers 308 to the same path and query on `https://stillshoko.com` (apps/web/proxy.ts, driven by `WEB_PUBLIC_URL`), so nobody signs in on www.
- **The web image must be rebuilt**: prerendered pages carry the public URLs in canonical and Open Graph tags. `infra/deploy.sh` reads the URLs from Terraform, passes them as build args and tags web `<sha>-<hash of the URLs>`, so step 1 builds a new web image by itself.

With no real users before launch, do the switch before announcing anything.

## Deploy

Everything goes through `infra/deploy.sh` (needs git, docker, gcloud logged in as an owner, ADC, terraform):

```sh
infra/deploy.sh                 # deploy HEAD; asks before migrating and before applying
infra/deploy.sh <ref> --yes     # any commit, branch or tag, no prompts
infra/deploy.sh --plan          # drift check: plan against the tags running now (exit 0 = no changes)
```

`<ref>` selects the images; the Terraform configuration always comes from the current checkout, so `infra/deploy.sh <older-sha>` with today's `infra/` redeploys old code on today's infrastructure. It builds the three images from `git archive <ref>` (the committed tree only), tags mcp and worker with the 12-character SHA and web with `<sha>-<6 hex of the public URLs>` (web bakes `WEB_PUBLIC_URL` / `MCP_PUBLIC_URL`, read from Terraform, into its prerendered pages), skips tags already in Artifact Registry, points the `migrate` job at the new worker image and runs it, then plans and applies all of Terraform with the new tags, and finally curls the health endpoints. A redeploy of the same ref is a no-op.

Terraform refuses a plan without image tags (`deploy_services` defaults to `true` and the tags have no default), so a bare `terraform apply` can neither deploy a missing image nor destroy the services. For a manual plan use the tags that are running: `infra/deploy.sh --plan`.

`.github/workflows/deploy.yml` does the same as the `deployer` service account (WIF, no keys): build, push, targeted apply of the migrate job, run it, targeted apply of the services (`-refresh=false`; the deployer cannot change IAM). It runs only on `main` in the GitHub Environment `production` (the owner sets required reviewers), its actions are pinned to commit SHAs, and only that workflow on main can impersonate the deployer. The deployer has no secret role, but it rolls out images that run as the runtime accounts, which read their secrets, so running the workflow is equivalent to secret access. **Unproven**: never run, and it cannot be dispatched until the file is on the default branch.

Targeted applies refuse to run while a `moved` block has not been applied yet ("Moved resource instances excluded by targeting"). The release deploy hit this with the enqueuer bindings; the fix was a one-time `terraform apply -target=google_cloud_tasks_queue_iam_member.enqueuer` with the image-tag variables, then `deploy.sh` again. Whoever adds a `moved` block next: apply it once (untargeted or targeted at it) before the next deploy. Changes to IAM, Scheduler, secrets mounts or domain mappings still need `infra/deploy.sh` run by the owner.

## Roll back

Re-deploy an earlier commit (its images are still in the registry if it was one of the last 5 versions):

```sh
infra/deploy.sh <older-sha> --yes
```

Faster, outside Terraform (then re-run `deploy.sh` with that SHA so state matches):

```sh
gcloud run revisions list --service web --region us-central1 --project stillshoko
gcloud run services update-traffic web --to-revisions <revision>=100 --region us-central1 --project stillshoko
```

Migrations are forward-only (Drizzle). Roll back code only to a version compatible with the current schema; write expand-then-contract migrations so the previous release keeps working.

## Logs

```sh
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="mcp"' \
  --project stillshoko --freshness 1h --limit 50 --format json
gcloud logging read 'resource.type="cloud_run_revision" AND severity>=WARNING' --project stillshoko --freshness 1d
gcloud logging read 'resource.type="cloud_run_job" AND resource.labels.job_name="migrate"' --project stillshoko --freshness 1d
```

The apps log one JSON line per request (`httpRequest` with method, path without query, status, latency, user agent). They never log tokens, keys or Authorization headers. Cloud Run's own request log (`run.googleapis.com/requests`, the entries with `httpRequest.requestUrl`) is different: it stores the full URL, query included, and the referer. The exclusion `run-request-urls-with-credentials` (`infra/logging.tf`) drops the entries that carry `token=` or `/accept-invitation/` (web logs no request line of its own for pages, so those requests leave no entry); anything new that puts a credential in a URL needs a line there too. Better Auth's own log lines go through the sanitiser (seen in production: `Sign-up attempt for existing email: [email]`).

## Rotate a secret

```sh
openssl rand -base64 32 | tr -d '\n' | gcloud secrets versions add better-auth-secret --project stillshoko --data-file=-
# bump secret_generation in infra/variables.tf (1 -> 2), commit, then:
infra/deploy.sh <running-sha> --yes      # rolls new revisions of all three services
gcloud secrets versions disable <old-version> --secret better-auth-secret --project stillshoko
```

Services read `latest` at instance start, so the new revisions pick up the new value (the `migrate` job reads it on its next run). Do not force a revision with `gcloud run services update --update-labels`: Terraform sees the label as drift (tried 2026-11-22). What each rotation does:

- `better-auth-secret`: signs out everyone and makes the stored JWKS private key undecryptable (Better Auth encrypts it with this secret), so web can no longer sign tokens. Delete the `jwkss` rows in the same change so Better Auth creates a new key; that also invalidates outstanding access tokens (mcp verifies against the stored public keys; tokens live 1 hour), so connected clients refresh or re-authorize. API keys survive (separate pepper).
- `api-key-pepper`: invalidates every `shk_` key. Only on compromise.
- `token-encryption-key`: needs re-encryption of stored source tokens with a new key id (`TOKEN_ENCRYPTION_KEY_ID`); not built yet.
- `database-url`: reset the role password in Neon (`neondb_owner`), add the new pooled URL, redeploy all three services and the job.
- Third-party keys: create the new key at the vendor, add the version, roll the services, revoke the old key at the vendor.

## Verify a deploy

```sh
# from the repo root; values come from Secret Manager and stay in the process environment
export WEB_PUBLIC_URL=https://web-671821410117.us-central1.run.app
export MCP_PUBLIC_URL=https://mcp-671821410117.us-central1.run.app
export DATABASE_URL="$(gcloud secrets versions access latest --secret database-url --project stillshoko)"
export BETTER_AUTH_SECRET="$(gcloud secrets versions access latest --secret better-auth-secret --project stillshoko)"
export API_KEY_PEPPER="$(gcloud secrets versions access latest --secret api-key-pepper --project stillshoko)"
E2E_CLEANUP=1 pnpm --filter @shoko/mcp e2e:live
```

It signs up a throwaway `delivered+flow-…@resend.dev` user (sign-up sends a real verification email; Resend's test address accepts it and reaches nobody), registers a client, runs authorization code + PKCE with `resource`, token, refresh rotation, `list_libraries` over OAuth (2026-07-28 and 2025-06-18 clients) and with an API key, checks a wrong-audience token is rejected, then deletes the user, its organization and the client.

Orphaned search namespaces (H1), dry run against production (lists, deletes nothing; `--apply` deletes). The script validates the worker's configuration, so it needs the worker's variables:

```sh
export DATABASE_URL="$(gcloud secrets versions access latest --secret database-url --project stillshoko)"
export TURBOPUFFER_API_KEY="$(gcloud secrets versions access latest --secret turbopuffer-api-key --project stillshoko)"
export VOYAGE_API_KEY="$(gcloud secrets versions access latest --secret voyage-api-key --project stillshoko)"
export TOKEN_ENCRYPTION_KEY="$(gcloud secrets versions access latest --secret token-encryption-key --project stillshoko)"
NODE_ENV=production SHOKO_SERVICE=worker EMBEDDING_PROVIDER=voyage TURBOPUFFER_REGION=gcp-us-central1 \
  TURBOPUFFER_NAMESPACE_PREFIX=lib_ pnpm --filter @shoko/worker orphans
```

## Verified on 2026-11-22 (launch, deploys `555d7b32e29e` and `5258fc6cf310`)

On the run.app URLs, by doing it: headless Chromium 158 driven by `playwright-core` (own profile per user) for the dashboard, `curl` and a small JSON-RPC script for MCP, the Resend API for the emails, SQL on Neon and the turbopuffer API for state, and Claude Code 2.1.330 as the real client. Every test account used a `delivered+…@resend.dev` address. Times are UTC.

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as web
  participant Q as Cloud Tasks (sync-jobs-free)
  participant K as worker
  participant T as turbopuffer
  participant M as mcp
  B->>W: delete organization (Settings)
  W->>W: access gone at once (members, keys, consents)
  W->>Q: one deletion task per library
  M-->>B: next MCP call 401 "no longer a member"
  Q->>K: POST /internal/delete-library (OIDC)
  K->>T: delete namespace lib_<id>
  K->>K: delete library rows, then the organization row
```

| Step | How | Observed | Timing |
|---|---|---|---|
| Plan | `infra/deploy.sh --plan`, then `terraform plan` with the launch tags | exactly the expected diff: new images; web `+TRUSTED_PROXY_HOPS`; mcp `+TURBOPUFFER_NAMESPACE_PREFIX`; worker `−WEB_PUBLIC_URL −MCP_PUBLIC_URL +TURBOPUFFER_NAMESPACE_PREFIX +FREE_DAILY_EMBED_BYTES`; migrate job image; 4 to change, nothing added or destroyed, no secret, IAM, queue or service change | |
| Deploy `555d7b3` | `infra/deploy.sh 555d7b3 --yes` | three images built, migrate job applied 0003, 0004, 0005 (6 rows), apply 3 changed, health 200; drift check "No changes" | 3 min 14 s (warm Docker cache) |
| Deploy `5258fc6` | after the fixes below | migrate applied 0006 (7 rows), apply 1 added (the logging exclusion), 3 changed; drift check "No changes" | 2 min 26 s |
| Basics | `curl` | web `/api/health`, mcp `/health` 200; AS metadata, OIDC configuration, `security.txt`, JWKS (one Ed25519 key), PRM (both paths), mcp AS mirror (byte-identical) 200 JSON; issuer the web run.app URL; revocation accepts `none`; `POST /mcp` without token 401 with `resource_metadata` and `scope`; `GET` and `DELETE /mcp` 405 `Allow: POST`; worker 403 from Google's front end; home, pricing, docs, terms, privacy, security, subprocessors, changelog, connect, sign-up, sign-in, forgot-password 200; `/docs` 308; `/connect.md`, `/docs/tools.md` markdown, `/llms.txt` text; unknown path 404; canonical and `og:url` on the run.app host, no `localhost`; llms.txt, sitemap and connect.md link only the run.app hosts | warm 0.11 to 0.43 s |
| Security headers | `curl -D -` | web: CSP with a fresh nonce per request and `strict-dynamic` (no `unsafe-inline`), `frame-ancestors 'none'`, HSTS two years with subdomains, `nosniff`, `X-Frame-Options: DENY`, `strict-origin-when-cross-origin`, a permissions policy; HTML `private, no-cache, no-store`; `/_next/static` `public, max-age=31536000, immutable`. mcp (also on 401): `default-src 'none'; frame-ancestors 'none'`, HSTS, `nosniff`, `DENY`, `no-referrer` | |
| CSP in the browser | Chromium console | 0 violations and a nonce on every script: home, pricing, two docs pages, terms, sign-up, sign-in, forgot-password, reset-password, accept-invitation, consent, every dashboard page including billing and settings | |
| Client address (L6) | forged `X-Forwarded-For` (single, two entries, garbage plus a forged `X-Shoko-Client-Ip`), `Forwarded` and `X-Real-IP`; then the `rate_limits` keys | all four requests counted in the real address's bucket, no forged address anywhere: Google's front end appends the connecting address last, and `TRUSTED_PROXY_HOPS=0` takes it. Shoko's own sign-up limit keys on it too (`signup-ip:<address>`; it refused the sixth sign-up within the hour, and the check's counter row was deleted to go on) | |
| Sign-up | browser | "Check your email"; no session (`get-session` null), `/app` goes to sign-in; Resend: "Verify your email for Shoko" from `Shoko <hello@stillshoko.com>`, delivered, link on the web host; opening it lands on `/app` signed in, `emailVerified` true, personal organization active | link to dashboard 2.2 s |
| Registered address again | API and form | identical 200 `{token: null, user}` without a cookie, with a made-up id; same "Check your email" page; the real owner gets "Someone tried to create a Shoko account with your email" | 0.62 vs 0.77 s |
| Unverified account | sign in, add a library, open an invitation, call the accept endpoint | can sign in (banner); Add library: "Verify your email address first…"; invitation page: "Verify your email first"; `POST /api/auth/organization/accept-invitation` 403 `EMAIL_VERIFICATION_REQUIRED…` | |
| Password reset | `/forgot-password`, Resend, `/reset-password` | neutral "If an account exists…"; email delivered; "Password changed. You are signed out everywhere. Connected agents stay connected"; old password 401, new 200; the same link again: "This link is not valid or was already used" | 3 s |
| Add a library | dashboard, public GitHub `sindresorhus/escape-string-regexp`, Everyone unchecked | submitted 12:32:33.5; `POST /sync` from Google-Cloud-Tasks 12:32:34.7, dispatched by `sync-jobs-free` (`executedLastMinuteCount` 1; `sync-jobs` none); run **Full**, 13 seen and added, 5,432 bytes; namespace `lib_<id>` | queued to ready about 5 s |
| Sync now | dashboard | run **Changes only**, manual, 0 seen, 0 bytes, 0.9 s; worker "sync succeeded" kind delta; turbopuffer `last_write_at` still the full sync's (no index write), no embedding. GitHub calls are not logged; by the code a no-change delta is one conditional branch-head request | 0.9 s |
| Cooldown | press again | button disabled with "Next manual sync from 13:33 UTC"; from a stale page whose button was still enabled, the server answered "A library can be synced by hand once an hour on the free plan. Next possible at 13:53 UTC." and queued nothing | |
| Non-empty delta | — | skipped: a library's branch cannot be changed after creation (only name and frequency), and a source change forces a full sync anyway (D14a) | |
| Renamed repository | add `sindresorhus/ansi-regex` (now `chalk/ansi-regex`) | **failed** on `555d7b3`: "GitHub redirected the request to api.github.com, which Shoko does not follow" (GitHub's 301 for a renamed repository). Fixed in `16f11f4`; on `5258fc6`: Full, 16 documents, 59.7 KB | 2 min 9 s (Voyage pacing) |
| Group, agent, key | dashboard | group `readers`; agent `prod-bot` (Everyone unchecked) added to it; library granted; key shown once | |
| Every tool with the key | JSON-RPC over `POST <mcp>/mcp` | `tools/list`: 5 tools, all `readOnlyHint`; `list_libraries`: esr, 13 documents; `glob **`: the 13 real paths; `grep replace\(`: `index.js:9`, `:10`, the real lines; keyword `escapeStringRegexp`: test.js, index.test-d.ts, index.d.ts, index.js; semantic "how do I make user input safe to put inside a regular expression pattern": top hit `index.js:1-11`; hybrid "which characters get escaped": readme, index.d.ts, index.js; `read index.js`: the 11 real lines; every answer fenced in `<document-text id="…">`; `grep ^(a\|aa)+$` and `(a+)+$`: no match in 227 and 242 ms; unknown library: "Library not found or not accessible" | 0.19 to 0.49 s (first call 1.2 s) |
| Invitation | Members, invite `delivered+shoko-member@resend.dev` | link shown; "Join Owner One on Shoko" delivered | |
| Only the invited, verified address | another verified account opens the link; then the invited address | other account: "This invitation is not valid… sent to a different email address"; invited and verified: Accept, joined | |
| Member without a grant | OAuth (DCR, PKCE, `resource`, consent with organization picker) | `list_libraries` empty; grep and read by name and by id: "not found or not accessible"; search: "You cannot read any library yet"; no library name on dashboard, group, member, agent, billing, connect or settings pages (the group shows Libraries (0); library and member details 404) | |
| Grant | owner adds the member to `readers` | `list_libraries` shows esr; `grep x2d`: `index.js:10`, `test.js:14` | immediate |
| Other organization | a verified user in their own organization, OAuth | `list_libraries` empty; esr by name and by id: "not found or not accessible" | |
| Organization limit | Settings, New organization; Better Auth's endpoint | second and third created; fourth: "You have reached the maximum number of organizations"; `POST /api/auth/organization/create` 403 | |
| Billing and pricing | Billing page of a new organization; pricing page | Billing: "Paid plans are not available yet. Everyone is on the free plan for now."; free allowance "5 KB of 100 MB, 1 of 3 libraries", shared with the person's other organizations; pricing: "Paid plans cannot be purchased yet. Checkout is not available." | |
| Claude Code | `claude mcp add --transport http shoko-prod <mcp>/mcp`, `claude mcp login --no-browser` under `script`, consent in Chromium, `claude -p` with only `mcp__shoko-prod` | CIMD client `https://claude.ai/oauth/claude-code-client-metadata`, PKCE S256, `resource`, `libraries:read offline_access`, `prompt=consent`; consent "Allow Claude Code from claude.ai…, Published by claude.ai"; Connected; answer correct, citing `esr:index.js:9`, `:10`, `:7`, `:6`, `:2-3`; mcp log: discover, tools/list, 4 tool calls, longest 1.4 s, no listen stream, nothing held, no "Truncated response body" | 13.7 s, 6 turns |
| Disconnect | Connect page, Disconnect | next `claude -p`: `POST /mcp` 401 at once, refresh 400, "Needs authentication" | immediate |
| Logout | log in again, `claude mcp logout` | two `POST /api/auth/oauth2/revoke`, both 200; no refresh-token row for the client, consent gone, the access token's `jti` listed; server entry removed | |
| Delete a library | dashboard | submitted 12:54:42.3; `POST /internal/delete-library` 200 at 12:54:42.7; namespace, library, document, run and grant rows gone | about 1 s |
| Delete an organization (H1) | Settings; the organization held library `ar`; an MCP token for it taken first | to the next organization; MCP with its token 401 "no longer a member" 1 s later; set-active to it 403; gone from the list; deletion task 12:55:30.5; at +3 s namespace, library rows, memberships and the organization row gone, no tick needed | 3 s |
| Delete an account (H1) | the member, sole owner of "Member Two" (library `mesr`) and member of another organization | to `/sign-in?deleted=1`; MCP tokens for both organizations 401; sign-in 401; at +3 s user, sessions, memberships, consents, refresh tokens, "Member Two" and its library gone; turbopuffer lists no namespace | 3 s |
| Orphans | `pnpm --filter @shoko/worker orphans` (dry run, production database and turbopuffer) | "Scanned 0 namespace(s) with prefix "lib_". 0 orphaned" | |
| Live check | `E2E_CLEANUP=1 pnpm --filter @shoko/mcp e2e:live` | all steps passed, signing up `delivered+flow-…@resend.dev` | 8 s |
| IAM (M2) | `get-iam-policy` on project, service accounts, registry, bucket, worker; WIF provider | as `infra/iam.tf` and `wif.tf` say: deployer has run.developer and serviceUsageConsumer (project), artifactregistry.writer (repository), objectAdmin (state bucket), serviceAccountUser on the three runtime accounts; workloadIdentityUser only for `repo:krmrn42/shoko:environment:production`; the provider condition pins repository, main, environment and workflow; no project-level secret accessor; only `tasks-invoker` may invoke the worker | |
| Signing key | `jwkss` | the foundation key had `expires_at` NULL and would never rotate; fixed by `0006` (`936066c`): expires 2027-02-20 08:45:05 | |
| Logs | `gcloud logging read` over all services and the migrate job, 12:20 to 13:18, 2,338 entries, scanned by pattern | no 5xx, no ERROR entry; warnings are the expected 401, 403, 404, 405, 429 and Better Auth's "Invalid password" and "User not found"; no JWT outside URLs, no `shk_` key, bearer value, connection string, Resend, Voyage, turbopuffer or Stripe key, password or search query text; emails only in Cloud Audit Logs (the owner's account, service accounts, `EMAIL_FROM`). **Found:** Cloud Run's request log held 5 verification links, 3 reset-page URLs and 25 invitation URLs (12:32 to 12:40); fixed by the exclusion (`2463e21`, applied 12:49); none since. No "Truncated response body" | |
| Cleanup | accounts deleted through Settings (each deleted its organizations and libraries through the worker), then SQL for the test OAuth clients, the revoked-token row, rate-limit and counter rows; the leftover Stripe test webhook endpoint deleted with the test key | remaining in production: the `jwkss` signing key and the `oauth_resources` row for the run.app resource; the other 30 tables empty; turbopuffer lists no namespace | |

### Cold start (2026-11-22 13:16 UTC, launch)

After 16 minutes without traffic to web and mcp (the worker's 5-minute tick kept running, so Neon may have been awake), six requests at once; the logs show new instances for both services. Time to first byte from this machine:

| Request | Cold | Right after | Server latency, cold | Before (release, cold) |
|---|---|---|---|---|
| mcp `POST /mcp` without token (401) | 2.64 s | 0.12 s | 2.07 s | 1.21 s |
| mcp `search` with an API key (keyword) | 2.53 s | 0.29 s | 2.21 s | 3.39 s |
| web `GET /` (rendered per request since `build/launch`) | 4.01 s | 0.15 s | 2.89 s | 3.87 s |
| web `GET /pricing` | 4.00 s | 0.36 s | 3.79 s | |
| web `GET /.well-known/oauth-authorization-server` | 4.22 s | 0.12 s | 3.09 s | 4.17 s |
| web `POST /api/auth/oauth2/token` (bogus code, 400) | 4.32 s | 0.20 s | 3.20 s | 4.70 s |

Warm, 20 sequential requests each: home p50 0.123 s (p90 0.127), `/docs/tools` p50 0.127 s (one 2.3 s outlier, a new instance), `/pricing` p50 0.115 s, a `/_next/static` chunk p50 0.104 s, `/api/health` p50 0.106 s. Rendering every page per request (for the CSP nonce) costs nothing measurable warm; the release's single warm samples were 0.33 to 0.53 s. HTML stays `private, no-store` (a nonce page must not be cached); static assets are `immutable` for a year. The unauthenticated mcp 401 is slower cold than before (2.6 s against 1.2 s; both mcp requests started their own instance, the first container listened 1.2 s after start, the second 2.4 s); everything stays well inside Claude's roughly 10 s allowance, so nothing was changed.

## Verified on 2026-11-22 (release, deploy `9d6bd64b0ebb`)

On the run.app URLs, by doing it: a headless Chromium (Playwright, own profiles per user) for the dashboard, `curl` and a small JSON-RPC script for MCP, and Claude Code 2.1.330 as the real client. Test users used `delivered+…@resend.dev` addresses. Times are UTC.

| Step | How | Observed | Timing |
|---|---|---|---|
| Deploy | `infra/deploy.sh HEAD --yes` | first run stopped at the targeted migrate apply ("Moved resource instances excluded by targeting"); after a one-time targeted apply of the moved enqueuer bindings, build reused, migrate job ran (migration 0002), apply 1 added, 5 changed, 1 destroyed; health 200 | images built in about 6 min |
| Drift | `infra/deploy.sh --plan` | "No changes" | |
| Health, worker private | curl | web `/api/health`, mcp `/health` 200 JSON; worker `/health` and `POST /sync` 403 from Google's front end | 0.1 s warm |
| Discovery | curl | AS metadata, OIDC configuration, PRM (both paths), mcp AS mirror, JWKS: 200 `application/json`; issuer = web run.app URL; `revocation_endpoint_auth_methods_supported` includes `none` | |
| 401 challenge | `POST /mcp` without token | 401, `WWW-Authenticate: Bearer resource_metadata="<mcp>/.well-known/oauth-protected-resource/mcp", scope="libraries:read"` | |
| Agent and public pages | curl | `/connect.md` 200 `text/markdown`; `/llms.txt` 200 `text/plain`; `/`, `/pricing`, `/docs/tools`, `/docs/sync-and-limits`, `/terms`, `/privacy`, `/security`, `/subprocessors` 200 `text/html`; `/docs` 308 to `/docs/quickstart`; `/docs/tools.md` 200 markdown; sitemap and robots 200; unknown path 404 | |
| Canonical URLs | grep the HTML | `rel=canonical` and `og:url` on home, pricing and a docs page are the web run.app URL; no `localhost` in the home page; sitemap and llms.txt links use the run.app URLs | |
| Sign-up | browser | account created, landed on `/app` ("Get started") | 1.3 s |
| Add a library | browser, Add library: public GitHub `sindresorhus/escape-string-regexp`, Everyone unchecked | submitted 10:29:53.5; Cloud Tasks delivered `POST /sync` 10:29:54.5 (user agent Google-Cloud-Tasks, 200, OIDC checked by the worker); run started 10:29:55.2, finished 10:29:58.3: 13 seen, 13 added, 0 skipped, 1 slice; library Ready, 13 documents, 5 KB, `voyage-4-lite`; namespace `lib_<id>` in turbopuffer with the documented schema. The dashboard showed Queued, then Ready on its next refresh (the sync took 3 s, so Syncing was not caught on screen) | queued to ready 4.8 s |
| Scheduler tick | logs | `POST /internal/tick` 200 from Google-Cloud-Scheduler every 5 minutes from 10:30 | |
| Group, agent, key | browser | group `readers`; agent `release-bot` (Everyone unchecked) added to it; key created and shown once; library granted to the group | |
| Every tool with the API key | JSON-RPC over `POST <mcp>/mcp` | `tools/list`: 5 tools, all `readOnlyHint`; `list_libraries`: esr, ready, 13 docs; `glob **`: the 13 real paths; `grep replace\(`: `index.js:9` and `:10`, the real lines; `search` keyword `escapeStringRegexp`: test.js, index.test-d.ts, index.d.ts; semantic paraphrase "how do I make user input safe to put inside a regular expression pattern": top hit `index.js:1-11`; hybrid "which characters get escaped": readme, index.d.ts, index.js; `read index.js`: the 11 real lines | 0.26 to 0.51 s each |
| Real client: Claude Code | `claude mcp add --transport http shoko-prod <mcp>/mcp` in a throwaway directory, `claude mcp login --no-browser`, sign-in and consent in the browser, then `claude -p` with only `mcp__shoko-prod` allowed | CIMD client, PKCE, `resource`, `offline_access`; status Connected; asked which characters escapeStringRegexp escapes: correct answer citing `esr:index.js:9`, `:10`, `:6-7` and `esr:test.js` lines | answer in 16 s, 3 turns |
| Disconnect | dashboard Connect page, Disconnect | consent deleted, refresh token marked revoked; the next `claude -p` got 401 on its first call, its refresh got 400, and the server showed "Needs authentication" | immediate |
| Logout revocation | login again (a call worked), then `claude mcp logout` | two `POST /api/auth/oauth2/revoke` (refresh token, then access token), both **200**; no refresh-token row left, consent gone, the access token's `jti` listed. (After the disconnect above Claude had already dropped its tokens, so that logout sent nothing.) The server entry was removed afterwards | |
| Invitation | Members, invite `delivered+shoko-member@resend.dev` | link shown to copy; Resend email "Join Release Owner on Shoko" from `Shoko <hello@stillshoko.com>`, delivered, link `https://web-…run.app/accept-invitation/…` | |
| Second user, no grant | sign up, accept the invitation, OAuth token for the shared organization | dashboard "Nothing shared with you yet"; `list_libraries` empty; `grep` on esr: "Library not found or not accessible"; `search`: "You cannot read any library yet" | |
| Grant | owner adds the member to `readers` | `list_libraries` shows esr; `grep x2d` returns `index.js:10` and `test.js:14` | immediate |
| Other organization | third user, own organization, OAuth token | `read` esr by name and by library id: "Library not found or not accessible"; `list_libraries` empty | |
| Password reset email | `POST /api/auth/request-password-reset` (there is no page for it) | 200; Resend email "Reset your Shoko password", delivered, link on the web run.app URL. No page exists to request a reset or to set the new password: **password reset is not usable by people** | |
| Delete the library | dashboard, Delete library (type the name) | 10:59:23.5 submitted, list shows Deleting; Cloud Tasks `POST /internal/delete-library` 200 at 10:59:24.2; namespace gone from turbopuffer (`GET /v1/namespaces` empty), library, document and run rows gone | namespace gone within about 1 s |
| Cleanup | SQL on Neon (organizations, then users, then the three OAuth clients, verifications, rate-limit row, revoked-jti row) | remaining in production: one `jwkss` row (the signing key) and one `oauth_resources` row (the run.app resource); 0 users, organizations, libraries, clients, consents, tokens, sessions, audit rows; no turbopuffer namespaces | |
| Logs | `gcloud logging read` over all services and the migrate job, 10:20 to 11:05, 727 entries | no ERROR entries; warnings are the expected 401/403/404s, the token 400 after the disconnect, and "Truncated response body" for Claude Code's listen streams cut at 60 s. Scanned for JWTs, `shk_` keys, bearer values, connection strings, Resend/Voyage/turbopuffer/Stripe key shapes, `code=`, token parameters, reset tokens, test emails, passwords and the three search queries: none. Found: the invitation id appears in Cloud Run's own request log (request URL and referer of `/accept-invitation/<id>`), not in app logs | |

### Cold start (2026-11-22 10:58 UTC, release)

After 16 minutes without traffic to web and mcp (Neon suspended too), five requests at once; the logs show five "Starting new instance" events (web 3, mcp 2). Time to first byte from this machine:

| Request | Cold | Right after | Server latency, cold |
|---|---|---|---|
| mcp `POST /mcp` without token (401) | 1.21 s | 0.13 s | 0.93 s |
| mcp `search` with an API key (keyword; Neon resume, turbopuffer query) | 3.39 s | 0.98 s | 2.98 s |
| web `GET /` | 3.87 s | 0.53 s | 3.54 s |
| web `GET /.well-known/oauth-authorization-server` | 4.17 s | 0.78 s | 3.83 s |
| web `POST /api/auth/oauth2/token` (bogus code, 400) | 4.70 s | 0.88 s | 4.32 s |

Within Claude's roughly 10 s allowance and close to the foundation numbers; nothing changed.

## Verified on 2026-11-22 (deploy `f51fed2f0f39`)

| Check | How | Result |
|---|---|---|
| Health | `curl <web>/api/health`, `curl <mcp>/health` | 200 `{"status":"ok"}` both |
| Worker is private | `curl <worker>/health`, `curl -X POST <worker>/sync` | 404 from Google's front end (internal ingress since the second security review; 403 before it was applied), request never reaches the app |
| 401 challenge | `POST <mcp>/mcp` without token | 401, `WWW-Authenticate: Bearer resource_metadata="<mcp>/.well-known/oauth-protected-resource/mcp", scope="libraries:read"` |
| Protected-resource metadata | `GET <mcp>/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` | identical: `resource` = `<mcp>/mcp`, `authorization_servers` = [`<web>`], `scopes_supported` = [`libraries:read`] (no `offline_access`), `bearer_methods_supported` = [`header`], `resource_name` Shoko, `resource_documentation` `<web>/connect.md` (404 until phase 3d) |
| AS metadata | `GET <web>/.well-known/oauth-authorization-server` | `issuer` = `<web>`; S256 only; `client_id_metadata_document_supported: true`; `registration_endpoint`; `token_endpoint_auth_methods_supported` includes `none`; `authorization_response_iss_parameter_supported: true`; `scopes_supported` includes `offline_access` and `libraries:read`. The mcp mirror at `<mcp>/.well-known/oauth-authorization-server` is byte-identical |
| OIDC discovery | `GET <web>/.well-known/openid-configuration` | same issuer, S256, same key set as the AS document |
| JWKS | `GET <web>/api/auth/jwks` | one Ed25519 (EdDSA) key |
| `resource` required | authorize without `resource` | 400 `invalid_target` naming `<mcp>/mcp` |
| Scripted connect flow | `E2E_CLEANUP=1 pnpm --filter @shoko/mcp e2e:live` ("Verify a deploy") | all steps passed: DCR, sign-up into a personal organization (no email sent), authorize with PKCE and `resource`, consent, token (`aud` = `<mcp>/mcp`, `iss` = `<web>`, `org` claim), refresh rotation, `list_libraries` with a 2026-07-28 client and a 2025-06-18 client, an agent identity plus `shk_` API key, wrong-audience token rejected 401; test data deleted |
| Real Claude client | Claude Code 2.1.330: `claude mcp add --transport http shoko-prod <mcp>/mcp`, `claude mcp login shoko-prod --no-browser` (under `script` for a TTY), sign-up and consent in a Playwright browser, then `claude -p` | `claude mcp get` showed "Needs authentication" after add. Claude used **CIMD** (`client_id=https://claude.ai/oauth/claude-code-client-metadata`), PKCE S256, `resource=<mcp>/mcp`, `scope=libraries:read offline_access`, `prompt=consent`, redirect `http://localhost:<port>/callback`. Better Auth fetched the metadata document, sent the browser to sign-in, then consent ("Allow Claude Code?", published by claude.ai). After Allow, Claude's local listener received the code: "Authenticated with shoko-prod", status **Connected**; in `claude -p` the tool list was `list_libraries` and calling it returned `{"libraries":[]}`. Then `claude mcp logout` (its revoke call got 400, see loose ends) and `claude mcp remove` |
| Email | Resend API, from `Shoko <hello@stillshoko.com>` to `delivered@resend.dev` | accepted, `last_event: delivered`; domain `stillshoko.com` verified in Resend |
| Vendor keys | turbopuffer `GET /v1/namespaces` in gcp-us-central1 | 200 |
| Logs | `gcloud logging read` over all services and the job, 2 hours | no 5xx, no app errors; warnings are the expected 4xx above. Scanned for JWTs, `shk_` keys, bearer values, connection strings, Neon/Resend/Voyage/turbopuffer/Stripe key shapes, auth codes, refresh tokens, passwords and test emails: none |
| Drift | `infra/deploy.sh --plan` | no changes |
| Cleanup | test users, organizations, clients, rate-limit rows deleted | the database holds only the JWT signing key (`jwkss`) and the seeded `oauth_resources` row |

### Cold start (2026-11-22 09:06 UTC)

After 17 minutes without traffic (every service at zero instances; Neon suspended too, its timeout is 5 minutes), five requests fired at once from the development machine. The logs show five "Starting new instance" events, one per request, so each number is a true cold start. Time to first byte (`curl -w %{time_starttransfer}`):

| Request | Cold | Warm | Server-side latency, cold (request log) |
|---|---|---|---|
| mcp `POST /mcp` without token (401) | 1.23 s | 0.12 s | 0.84 s |
| mcp `GET /.well-known/oauth-protected-resource/mcp` | 2.61 s | 0.12 s | 2.16 s |
| web `GET /.well-known/oauth-authorization-server` | 3.90 s | 0.31 s | 3.57 s |
| web `GET /` | 4.20 s | 0.33 s | 3.77 s |
| web `POST /api/auth/oauth2/token` (bogus code, 400; reads the database) | 4.45 s | 0.37 s | 4.10 s |

Where the time goes: mcp's container is listening about 1 s after the instance starts (one esbuild bundle, no database work before the first authenticated call). web's TCP probe passes 1.1 to 2.2 s after start; the remaining 2 s of the first request is Next.js loading the route and Better Auth initialising, plus the Neon resume on the token call. Claude allows roughly 10 s for discovery and token calls; the worst case here is 4.5 s, so nothing was changed (startup CPU boost is already on). Cheapest levers if it ever creeps up: keep the PRM document static in mcp (already), lazy-load Better Auth plugins, or a Cloud Scheduler warm-up ping (has a cost in instance time, so not now).

## Bootstrap, plan and apply (first time only)

You need your own gcloud login and ADC (`gcloud auth application-default login`). The Terraform provider bills API calls to the project (`user_project_override`), which is what lets the budgets API accept user credentials.

```sh
infra/bootstrap.sh          # idempotent; project, billing link, base APIs, state bucket
infra/deploy.sh             # everything else
```

Never change your default gcloud project for this; pass `--project=stillshoko`.

## Revocation (RFC 7009), since 2026-11-22

`POST /api/auth/oauth2/revoke` is answered by Shoko (`packages/auth/src/revocation.ts`, a Better Auth before-hook). Public clients authenticate with `client_id` only; the metadata lists `none` for revocation. A JWT access token's `jti` goes into `oauth_revoked_access_tokens` until it expires and mcp refuses it; a refresh token is deleted with its grant, and when it was the connection's last live refresh token the consent goes too, so every access token of that connection is refused at once. Unknown, retired or foreign tokens get 200. Better Auth's own endpoint answered 400 to all of Claude Code's revocations and, worse, deleted a client's live refresh token whenever it revoked the token it had just rotated away (Claude Code does that after every refresh).

## Custom domain

D19: `stillshoko.com` and `www` to web, `mcp.stillshoko.com` to mcp, through Cloud Run domain mappings (`infra/domains.tf`, gated by `domain_mappings_enabled`, default false). Not created: the domain is not verified for the account that runs Terraform (re-checked 2026-11-22 13:00 UTC: `gcloud domains list-user-verified` lists only slipstreamai.dev and streetrace.ai; public DNS has no A, AAAA or CNAME for the apex, `www` or `mcp`, and the apex TXT carries a `google-site-verification` value for a different account). The owner's steps and the exact Route 53 records are in [owner-actions.md](owner-actions.md#custom-domain-dns-records-d19). Mapping the domain changes nothing the apps advertise; "Switch to the custom domain" above is the second, separate step.

## Tear down

```sh
terraform -chdir=infra destroy -var web_image_tag=x -var mcp_image_tag=x -var worker_image_tag=x
gcloud projects delete stillshoko      # removes everything, including the state bucket, after 30 days
```

`terraform destroy` leaves the state bucket and APIs (`disable_on_destroy = false`). Deleting the project is the clean exit. The Neon project is separate (delete it in the Neon console).

## Known issues and loose ends

- **MCP listen streams**: fixed and verified in production on 2026-11-22. The server advertises `tools.listChanged: false`; Claude Code 2.1.330 opened no listen stream, no request was held, and no "Truncated response body" line appeared. `GET` and `DELETE /mcp` answer `405 Allow: POST`.
- **Stale organization name after deleting one.** Settings → Delete organization redirects to `/app` without refreshing the shared dashboard layout, so the sidebar kept the deleted organization's name until the next navigation (everything else, including the page content, access and MCP, had already moved on). Cosmetic; fix by refreshing the layout in `deleteOrgAction` (it passes `refresh: false`).
- **`/sign-in?deleted=1`** (after deleting an account) shows the plain sign-in form; the `deleted` flag is not read, so there is no "Your account was deleted" notice.
- **Better Auth clears the active organization** when someone asks to switch to an organization they are not in (`set-active` answers 403 and sets it to none); the dashboard then shows "Choose an organization". Harmless, seen when probing a deleted organization.
- **GitHub calls are not counted per run.** The worker logs "sync succeeded" with the kind, not how many GitHub requests a run made; a no-change delta is one conditional branch-head request by the code (ETag, 304). Without the GitHub token (owner action 10) all of Cloud Run shares 60 unauthenticated calls an hour, and a renamed repository costs two requests per call (the 301, then the target).
- **Worker deletion has no result line**: `/internal/delete-library` logs only its request line; the order (namespace, library rows, organization) was confirmed from the database.
- **Turbopack warnings in the web build**: `instrumentation.ts` uses `process.exit` (not Edge-compatible; the proxy runs on Node, so harmless) and `packages/config/src/env-files.ts` reads files with dynamic paths, which makes Next trace the whole project into the server bundle. The web image is 98 MB either way.
- **Database region.** Neon is in AWS us-east-2, Cloud Run in GCP us-central1, so every query crosses providers and roughly 1,000 km. Fine for the foundation; measure again when search traffic exists.
- **GitHub deploy workflow never run** (needs the file on the default branch).
- **Revocation is Shoko's code** (`packages/auth/src/revocation.ts`) in front of Better Auth's endpoint: re-check it, and whether Better Auth fixed its own, when upgrading Better Auth.

## Deliberately not created

- Custom domain mappings (verification pending, above).
- Monitoring alerts and dashboards (no paid monitoring, D23).
- Anything with a standing cost: load balancer, NAT, VPC connector, Cloud SQL, min instances above zero.
