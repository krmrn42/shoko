# Infrastructure

Google Cloud project **`stillshoko`** (display name "Shoko"), project number **671821410117**, billing account `019291-2CC1C9-145786`, region `us-central1`. Terraform in `infra/`, state in `gs://stillshoko-tfstate` (versioned, uniform access, public access prevented). Production database on Neon. Decisions: D8, D9, D11, D13, D14, D15, D19, D23.

## What is live (since 2026-11-22)

**Since 2026-11-23 08:20 UTC production runs `main` at `51d5833`** (PR #44: `secret_generation` 4, the webhook mode of the smoke script, kb): images `web:51d583369a28-60f3be`, `mcp:51d583369a28`, `worker:51d583369a28`, revisions `web-00020-d9h`, `mcp-00021-wcz`, `worker-00020-qwx`, migrations `0000` to `0014` unchanged, drift check "No changes" at 08:26. Every service now holds version 2 of `stripe-secret-key` (the restricted key `shoko-production`), a subscription was cancelled with it without Stripe asking for approval, and version 1 is destroyed; the worker no longer carries `GITHUB_APP_OWN_INSTALLATION_ID`. **NOT COMPLETE**: ❌ the owner's paid test subscription is still running; ❌ no usage on the meter for a paying customer; ❌ `installation_repositories` webhooks never delivered; ❌ the owner's own library has not synced on a worker newer than `36b76fc` (due 2026-11-24 03:46 UTC). See "Verified on 2026-11-23 UTC (deploy `51d583369a28`…)".

**2026-11-23 07:05 to 07:50 UTC, no deploy: production still ran `a981d23`, but the new Stripe key was already in use by web.** The owner added version 2 of `stripe-secret-key` at 07:05:52 (the restricted key `shoko-production`). The services mount `latest` and read it when an instance starts, so the web instance that started at 07:16:18 holds the new key, and the first real payment (07:19 UTC, $5, a throwaway organization) ran on it; the worker's instance has been up since 06:08:02 and still holds version 1 (`local-lightview`). Both versions are enabled. Closed by the 08:20 deploy above. See "Verified on 2026-11-23 UTC (first real payment, the new Stripe key, payment methods…)".

**Before that, from 2026-11-23 06:08 UTC (2026-11-22 evening, Pacific) production ran `main` at `a981d23`** (PR #36 merged as `d7cceb5`: decision D25, the connector gallery, GitHub only through the Shoko GitHub App, the repository checklist, no add-by-URL, no "own installation" code; PR #28 merged as `a981d23`: the Voyage cap removal and the Stripe live settings that were already deployed from the branch): images `web:a981d2356173-60f3be`, `mcp:a981d2356173`, `worker:a981d2356173`, migrations `0000` to `0014` (15 rows in `drizzle.__drizzle_migrations`; `0014_connectors_github_only` found no `github_public` library, so it changed no row), Terraform from the same commit (the plan was the three images and the migrate job, nothing else; drift check "No changes" at 06:14). **NOT COMPLETE**: ✅ the owner walked the new GitHub path on 2026-11-23 06:36 to 06:39 UTC in a standing smoke-test account, its first sync succeeded on the new worker, and since 06:53 an agent can repeat sync, search and MCP there with one command ("Production smoke test"; "Verified on 2026-11-23 UTC (the owner's GitHub walk…)"); ❌ GitHub has never delivered an `installation` webhook event (the webhook is probably not active on the app: owner-actions.md); ❌ the owner's own library has not synced on the new worker yet (due 2026-11-24 03:46 UTC); 🚧 the worker still carries `GITHUB_APP_OWN_INSTALLATION_ID=184861636`, which no code reads, until the next deploy applies its removal from Terraform; ❌ the Stripe items below are unchanged.

Before that, from 2026-11-23 03:56 UTC, production ran `ops/0623` at `ba6e67f` (PR #28, CI green, not merged at the time: it is `main` at `1ec22db` plus two commits that change only `infra/variables.tf`; the owner merges): images `web:ba6e67f7dda3-60f3be`, `mcp:ba6e67f7dda3`, `worker:ba6e67f7dda3`, no new migration (still `0000` to `0013`), Terraform from the same commit (drift check "No changes" at 04:01). Two deploys got there: `36b76fc` at 03:42 UTC (the worker's Voyage rate cap removed: owner action 11 is done) and `ba6e67f` at 03:56 UTC (**Stripe live billing on**: `stripe-secret-key` and `stripe-webhook-secret` mounted, `STRIPE_PRICE_ID` and `STRIPE_PORTAL_CONFIGURATION_ID` set, `secret_generation` 3; `GITHUB_APP_OWN_INSTALLATION_ID=184861636` on the worker). **NOT COMPLETE**: ❌ nobody has paid through live Checkout yet (the owner's test, owner-actions.md "Stripe go-live" step 6); ❌ the live key in use needs a person's approval in Stripe to cancel a subscription, so deleting a paying organization is refused until it is replaced (owner-actions.md, "Replace the live Stripe key"); ❌ the worker refused Shoko's own GitHub installation because of a defect in the check (moot since `a981d23`: D25 removed that path). See "Verified on 2026-11-23 UTC (Voyage cap, Stripe live, first library through the GitHub App; deploys `36b76fca1a06` and `ba6e67f7dda3`)".

Before that, from 2026-11-23 02:52 UTC, production ran `main` at `f18d2b5`: images `web:f18d2b5385a6-60f3be`, `mcp:f18d2b5385a6`, `worker:f18d2b5385a6`, migrations `0000` to `0013` (14 rows in `drizzle.__drizzle_migrations`), Terraform from the same commit (drift check "No changes" at 02:58). Two deploys got there: `4f1ef56` at 02:42 UTC (PR #25, the subprocessors page and the Voyage opt-out wording, merged as `85576d6`; PR #23, the GitHub App, merged as `4f1ef56`, migration `0013_github_app`; the three `github-app-*` secret containers created empty, the empty `github-token` container destroyed), then, after the three secret versions were uploaded from the owner's files, `f18d2b5` (PR #26: the secrets mounted, `secret_generation` 2). ❌ Shoko's own installation on `stillshoko` does not exist, so `GITHUB_APP_OWN_INSTALLATION_ID` is empty and public repositories are still read unauthenticated. See "Verified on 2026-11-23 UTC (GitHub App, deploys `4f1ef561bc37` and `f18d2b5385a6`)".

Before that, from 2026-11-22 23:25 UTC, production ran `launch/domain` at `e108d22` on the custom domain: web on `https://stillshoko.com` (and `www`, which redirects), mcp on `https://mcp.stillshoko.com/mcp`; images `web:e108d2275068-60f3be`, `mcp:e108d2275068`, `worker:e108d2275068`, no new migration (still `0000` to `0012`), Terraform from the same commit (drift check "No changes" at 23:36). It is `main` (`be6a50c`, which equals `872f2cd` plus kb) plus three commits: the domain mappings (`ea5d111`, applied 23:03 with the `872f2cd` images), the legal entity on the legal pages (`39da04c`) and the URL switch with the one-public-host redirect (`e108d22`). See "Verified on 2026-11-22 (custom domain, deploy `e108d2275068`)".

Before that, `build/launch` at `872f2cd` ran since 2026-11-22 19:27 UTC: images `web:872f2cdb4d17-d28833`, `mcp:872f2cdb4d17`, `worker:872f2cdb4d17`, migrations `0000` to `0012` applied (13 rows in `drizzle.__drizzle_migrations`), Terraform from the same commit (drift check "No changes" at 19:29). It is `81859e5` (deployed 18:25 UTC: the third security review's fixes and their three re-checks, PRs #19, #21, #22; activation metrics, PR #18; the launch kit, PR #17; the Stripe test-mode fixes, PR #20) plus two fixes found by that evening's production check, `2a38e83` (19:06, Better Auth's Origin refusals logged as warnings) and `872f2cd` (a stale active organization redirects instead of logging an uncaught error); see "Verified on 2026-11-22 (third security review, deploy `81859e5e311f`)". Before: `cb96f5d3ac0a` (15:26 UTC, the second security review's fixes plus `bcc6f02`, `e08bca3`, `7ad9bb2`), `0863cc6`, `5258fc6cf310` (launch, 12:49 UTC), `555d7b32e29e`, the release `9d6bd64b0ebb` and the foundation `f51fed2f0f39`. Until `ba6e67f` (2026-11-23 03:56 UTC) billing ran without Stripe: everyone was on the free plan and the pricing and Billing pages said paid plans could not be bought yet.

| Service | URL | Access |
|---|---|---|
| web | https://stillshoko.com | public. OAuth issuer, sign-up, dashboard. `www.stillshoko.com` and both run.app hosts (`web-671821410117.us-central1.run.app`, `web-uzojwtz6ka-uc.a.run.app`) answer 308 to the same path on the apex, except `/api/health` |
| mcp | https://mcp.stillshoko.com/mcp | public. MCP endpoint (protected resource). Both run.app hosts answer 308 to the same path on `mcp.stillshoko.com`, except `/health`; they never check a token |
| worker | https://worker-671821410117.us-central1.run.app | private: ingress `internal` since 2026-11-22 13:54 UTC (the internet gets 404 from Google's front end), and only `tasks-invoker` may invoke. Cloud Tasks and Cloud Scheduler in this project still reach it on the run.app URL (proved after the change: Scheduler ticks and Tasks syncs and deletions answered 200) |

Cloud Run still routes the run.app hostnames (deterministic `*-671821410117.us-central1.run.app` and older `*-uzojwtz6ka-uc.a.run.app`) to web and mcp; the apps redirect them (see "run.app URLs after the switch"). The worker is reached only on its run.app URL, by Cloud Tasks and Cloud Scheduler.

```mermaid
C4Container
  title Shoko production on 2026-11-23 (main at 51d5833, stillshoko.com)
  Person(user, "User", "Browser")
  System_Ext(client, "MCP client", "Claude, Cursor, headless agent")
  System_Ext(neon, "Neon Postgres", "free plan, aws-us-east-2, pooled endpoint, TLS")
  System_Ext(github, "GitHub", "REST API, GitHub App stillshoko")
  System_Ext(resend, "Resend", "email from stillshoko.com")
  System_Ext(tpuf, "turbopuffer", "gcp-us-central1")
  System_Ext(voyage, "Voyage AI", "embeddings")
  System_Ext(stripe, "Stripe", "live mode: Checkout, customer portal, meter, webhooks")

  System_Boundary(gcp, "GCP project stillshoko, us-central1") {
    Container(web, "web", "Next.js, Cloud Run", "stillshoko.com: OAuth authorization server, sign-up, dashboard")
    Container(mcp, "mcp", "Hono, Cloud Run", "mcp.stillshoko.com: POST /mcp, protected-resource metadata")
    Container(worker, "worker", "Hono, Cloud Run, ingress internal", "sync engine, tick, library deletion")
    Container(migrate, "migrate", "Cloud Run job", "worker image, node db/migrate.mjs")
    Container(sched, "worker-tick", "Cloud Scheduler", "every 5 min, enabled")
    Container(tasks, "sync-jobs, sync-jobs-free", "Cloud Tasks queues", "OIDC as tasks-invoker; free-plan syncs use sync-jobs-free")
    Container(sm, "Secret Manager", "16 secrets", "each service mounts only its own")
    Container(logs, "Cloud Logging", "_Default bucket", "exclusion drops request-log entries whose URL carries a token or invitation id")
  }

  Rel(user, web, "HTTPS via Cloud Run domain mapping")
  Rel(client, web, "OAuth 2.1: DCR, authorize, token")
  Rel(client, mcp, "MCP over HTTPS via domain mapping, Bearer JWT or shk_ key")
  Rel(web, neon, "pg pool, TLS")
  Rel(mcp, neon, "pg pool, TLS: signing keys, access")
  Rel(worker, neon, "pg pool, TLS")
  Rel(migrate, neon, "migrations")
  Rel(web, resend, "password reset, invitations")
  Rel(web, tasks, "enqueue sync, deletion")
  Rel(worker, tasks, "enqueue continuation, tick work")
  Rel(web, github, "GitHub App install link and user authorization with PKCE (D24, D25)")
  Rel(sched, worker, "POST /internal/tick, OIDC")
  Rel(tasks, worker, "POST /sync, /internal/delete-library, OIDC")
  Rel(worker, github, "list and fetch with installation tokens only (D25); GitHub App JWT")
  Rel(worker, voyage, "document embeddings, no client-side cap since 2026-11-23")
  Rel(web, stripe, "customers, Checkout and portal sessions, subscriptions")
  Rel(stripe, web, "POST /api/stripe/webhook, signed, 8 event types")
  Rel(worker, stripe, "daily usage to the meter")
  Rel(worker, tpuf, "write, delete namespace")
  Rel(mcp, tpuf, "query")
  Rel(mcp, voyage, "query embeddings")
  Rel(web, logs, "request lines, path without query")
  Rel(worker, logs, "request lines, sync results")
```

## What exists in GCP

| Thing | Name |
|---|---|
| Cloud Run services | `web` (512 MiB), `mcp` (256 MiB), `worker` (512 MiB, 1200 s timeout, concurrency 4, ingress `internal` since 2026-11-22). All: 1 vCPU, min 0, max 3 instances, request-based billing, startup CPU boost, no VPC connector. web and mcp have ingress `all` |
| Cloud Run job | `migrate`: worker image, `node db/migrate.mjs`, runs as `worker-runtime`, no retries, 300 s timeout |
| Cloud Scheduler | `worker-tick`, `*/5 * * * *` UTC, POST `worker` + `/internal/tick` with OIDC as `tasks-invoker`. Enabled since 2026-11-22 (`worker_tick_paused = false`); ticks answered 200 |
| Service accounts | `web-runtime`, `mcp-runtime`, `worker-runtime`, `tasks-invoker`, `deployer` (all `@stillshoko.iam.gserviceaccount.com`). Names are `*-runtime` because account ids need 6+ characters |
| Artifact Registry | Docker repo `us-central1-docker.pkg.dev/stillshoko/shoko`; keeps the 5 most recent versions, deletes untagged after 3 days. One release is about 210 MB compressed (web 96, mcp 57, worker 57) |
| Cloud Tasks queues | `sync-jobs` (not `sync`: that name was reserved by an earlier deleted queue for a week): 2 dispatches/s, 3 concurrent, 5 attempts, backoff 10s to 300s. `sync-jobs-free`: 1 dispatch/s, 1 concurrent, same retries, for free-plan syncs so they cannot starve paid ones; its name reaches web and worker as `TASKS_QUEUE_FREE`; since `build/launch` every free-plan sync goes there (seen in production: `executedLastMinuteCount` 1 on `sync-jobs-free`, none on `sync-jobs`) |
| Workload Identity Federation | pool `github`, provider `github`. Condition: repository `krmrn42/shoko` and its numeric id `1467317431` (applied 2026-11-22, second security review I-4), `ref == refs/heads/main`, `environment == production`, `job_workflow_ref == krmrn42/shoko/.github/workflows/deploy.yml@refs/heads/main`. `workloadIdentityUser` on `deployer` is bound to the single subject `repo:krmrn42/shoko:environment:production` (since 2026-11-22; before, any branch or workflow of the repository could impersonate the deployer) |
| Budget | "Shoko monthly", $5, alerts at 50%, 90%, 100% of actual spend, emails billing admins |
| APIs | run, artifactregistry, secretmanager, cloudtasks, cloudscheduler, iam, iamcredentials, sts, cloudresourcemanager, aiplatform, billingbudgets, monitoring, logging (plus serviceusage, cloudbilling) |
| Domain mappings | `stillshoko.com` and `www.stillshoko.com` → `web`, `mcp.stillshoko.com` → `mcp` (`infra/domains.tf`, `domain_mappings_enabled = true`, created 2026-11-22 23:03 UTC). Managed certificates (Google Trust Services WR3, one per host, valid to 2027-02-20, renewed by Google) provisioned at 23:17, served from 23:23. Route 53 records unchanged since 17:09 (see "Custom domain") |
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
| Schema | 35 tables in `public` plus `drizzle.__drizzle_migrations` (33 before 0010 and 0011 added `mcp_tool_days` and `sign_up_proofs`); migrations `0000` to `0012` applied 2026-11-22 (`0010_activation`, `0011_signup_proofs`, `0012_billing_credit_reset` with `81859e5` at 18:24 UTC, in journal order; production had no users, so 0011's deletion of `signup-contended:%` counters changed no row; `0003` to `0005` with the launch deploy, `0006_jwks_expiry` with `5258fc6`, `0007_sec2_sync_engine`, `0008_billing_credit_control` and `0009_no_unverified_sessions` with `0863cc6`; production had no users, libraries, sessions or grants, so 0007's backfill and 0009's revocations changed no row). The signing key minted at the foundation deploy now expires 2027-02-20 08:45 UTC; Better Auth mints the next one on the first token signed after that, and the old one verifies for 30 more days |

`database-url` holds the pooled connection string with `sslmode=verify-full&channel_binding=require`. `verify-full` is what `pg` 8.x already does for `require` (it warns about it on every start otherwise) and is also what libpq calls certificate plus hostname checking. Neon refuses non-TLS connections (checked: "connection is insecure").

**Driver and the pooler, verified 2026-11-22** with `pg` 8.23.1 (the app's driver, through Drizzle and Better Auth) against the pooled host: 20 concurrent parameterized queries, 20 named prepared statements reused across pooled clients, and a transaction with a temp table all succeed. Neon's PgBouncer supports protocol-level prepared statements, and Drizzle's node-postgres driver sends unnamed statements anyway, so no driver change is needed. Migrations also run through the pooler (Drizzle's migrator uses one transaction, no session state). Pool size stays at `DATABASE_POOL_MAX=5` per instance (3 instances x 3 services x 5 = 45, well under the pooler's limit).

## Secrets

Values never pass through Terraform or its state. Each has exactly one enabled version (older ones are destroyed, not disabled: a disabled version is still billed). Readers are derived from the per-service env map in `infra/services.tf`.

| Secret | Env var | Mounted in | Value |
|---|---|---|---|
| `database-url` | DATABASE_URL | web, mcp, worker, migrate job | Neon pooled URL (v1) |
| `better-auth-secret` | BETTER_AUTH_SECRET | web | generated (v1) |
| `api-key-pepper` | API_KEY_PEPPER | web (creates `shk_` keys), mcp (checks them) | generated 32 bytes (v1). Separate so rotating `better-auth-secret` cannot invalidate `shk_` keys |
| `token-encryption-key` | TOKEN_ENCRYPTION_KEY | web (encrypts pasted tokens), worker (decrypts) | generated 32 bytes (v1) |
| `turbopuffer-api-key` | TURBOPUFFER_API_KEY | mcp, worker | owner's key (v1) |
| `voyage-api-key` | VOYAGE_API_KEY | mcp (queries), worker (documents) | owner's key (v1) |
| `resend-api-key` | RESEND_API_KEY | web (required: web does not start in production without it) | owner's key (v1) |
| `github-app-private-key` | GITHUB_APP_PRIVATE_KEY | worker only (since `f18d2b5`) | the GitHub App's PEM (D24), v1, uploaded 2026-11-23 02:43 UTC from the owner's file; byte-identical to it (SHA-256 compared, nothing printed) |
| `github-app-client-secret` | GITHUB_APP_CLIENT_SECRET | web only (since `f18d2b5`) | v1, from the owner's file (it ends with a newline; `packages/config` trims it). Exchanges a person's authorization code; useless without one |
| `github-app-webhook-secret` | GITHUB_APP_WEBHOOK_SECRET | web only (since `f18d2b5`) | v1, from the owner's file (128 hex characters, not the 64 the runbook's command makes; it matches what GitHub signs with: a redelivered ping answered 200). Verifies `X-Hub-Signature-256` |
| `stripe-secret-key` | STRIPE_SECRET_KEY | web (checkout, portal, webhook), worker (usage to the meter), since `ba6e67f` | **v2**, added by the owner 2026-11-23 07:05:52 UTC: the restricted live key named `shoko-production` in Stripe, made for the runtime (byte-identical to `.env` `STRIPE_PROD_RK`; SHA-256 compared, nothing printed). On every service since `51d5833` (08:20 UTC, `secret_generation` 4). No approval rule covers it: a subscription was cancelled with it at once. It reads and writes what the app calls and is refused events, charges, refunds, meters (reading), webhook endpoints and the account. v1 (the key `local-lightview`, `.env` `STRIPE_SK_LIVE`) was destroyed 08:26 UTC; that key still exists in Stripe for `pnpm stripe:setup --live` |
| `stripe-webhook-secret` | STRIPE_WEBHOOK_SECRET | web, since `ba6e67f` | v1, uploaded 2026-11-23 03:34 UTC: the signing secret Stripe returned when `stripe:setup --live` created endpoint `we_1Ueo0xDerdL0GpAcCN6rhpsQ` (the file was deleted after the upload) |
| `worker-shared-secret` | WORKER_SHARED_SECRET | not mounted | generated (v1). Local dev and CI only: in production Cloud Run IAM consumes the Authorization header before the worker sees it, so the worker is reached only through Cloud Tasks or Scheduler OIDC |
| `smoke-test-password` | — | not mounted, no reader binding | v2, 2026-11-23 08:02 UTC, stored by the owner after rotating the password; sign-in with it proven 08:22 (`scripts/smoke-prod.sh --sync`); v1 destroyed. The standing smoke-test account's password ("Production smoke test") |
| `smoke-test-agent-key` | — | not mounted, no reader binding | v3, 2026-11-23: the `shk_` key of that account's agent `release-smoke`, moved from the page into the secret by `scripts/smoke-prod-browser.mjs` |
| `smoke-test-github-pat` | — | not mounted, no reader binding | ❌ no version (container created 2026-11-23 08:19 UTC). For the owner's classic GitHub token that lets `scripts/smoke-prod.sh --webhook` add and remove a repository on the `testshoko` installation (owner-actions.md, "Smoke-test account") |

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
| `STRIPE_PRICE_ID=price_1Ueo0xDerdL0GpAc7tvXXrvQ`, `STRIPE_PORTAL_CONFIGURATION_ID=bpc_1Ueo0xDerdL0GpAcsrSuXi4d` (live-mode ids from `pnpm stripe:setup --live`, since `ba6e67f`; Terraform `stripe_price_id`, `stripe_portal_configuration_id`). `STRIPE_AUTOMATIC_TAX` is not set (`stripe_automatic_tax = false`: Stripe Tax is active on the account but has no registration) | yes | | |
| `GITHUB_APP_SLUG=stillshoko`, `GITHUB_APP_CLIENT_ID=Iv23liJVPa8iMiyEF4xc` (D24, public values; Terraform `github_app_slug`, `github_app_client_id`) | yes | | client id only |
| `GITHUB_APP_ID=5879629` (Terraform `github_app_id`). `GITHUB_APP_OWN_INSTALLATION_ID` is gone from the worker since `51d5833` (2026-11-23 08:20 UTC; nothing read it since D25) | | | yes |
| `FREE_DAILY_EMBED_BYTES=200000000` (H2; counted in `counters` as `free-embed-bytes:<date>`) | | | yes |
| `VOYAGE_REQUESTS_PER_MINUTE`, `VOYAGE_TOKENS_PER_MINUTE`: **not set since `36b76fc`** (2026-11-23; Terraform `voyage_requests_per_minute` / `voyage_tokens_per_minute` are `null`; they were 3 and 10000 while the Voyage account had no payment method) | | | (removed) |

The images set `NODE_ENV=production`, `PORT=8080` and `SHOKO_SERVICE` (web, mcp, worker). mcp embeds one short query per semantic or hybrid search and does not pace itself. Until 2026-11-23, while a sync was embedding under the 3-requests-a-minute cap, a query could get a 429 (hybrid then falls back to keyword with a note); the account now has Voyage's tier 1 limits (2,000 requests and 16M tokens a minute for `voyage-4-lite`, https://docs.voyageai.com/docs/rate-limits).

### Per-service configuration (since 2026-11-22)

`packages/config` declares every variable each service reads (`SERVICE_ENV`, since `build/launch`) and, with `SHOKO_SERVICE` set by each image, ignores the rest, so a service behaves locally as in production; `packages/config/test/service-env.test.ts` parses `infra/services.tf` and fails if a service is given a variable it does not declare or cannot start with what it gets. It validates per service: web needs `RESEND_API_KEY` in production (since `build/launch`),  `BETTER_AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY` and a way to reach the worker; mcp needs `API_KEY_PEPPER` (or the auth secret to derive it) and the embedding key; the worker needs `TOKEN_ENCRYPTION_KEY`, the embedding key and Cloud Tasks. Reading a value a service was not given throws a `ConfigError` naming it. Without `SHOKO_SERVICE` (local development, scripts) everything is required. So mcp no longer holds the token-encryption key or the auth secret, web no longer holds the Voyage key, and the worker no longer holds the auth secret or Stripe.

## GitHub App

**Since `a981d23` (2026-11-23 06:08 UTC, D25) the app is the only way Shoko reads GitHub.** Adding a public repository by URL is gone, and so is "Shoko's own installation": the worker reads every GitHub library with a token of the installation the library was added through, and a library without one fails with a message to add it through the app. The installation on `stillshoko` (184861636) is now an ordinary installation nobody has linked; it was left as it is. The paragraph below is the history up to `ba6e67f`; its ❌ about the own installation is closed by removal, not by a fix. Since 2026-11-23 06:37 UTC there is a third installation, `testshoko` (184900422), linked to the smoke-test organization; ❌ GitHub delivered no `installation` event for it either.

D24. The app is `stillshoko` (https://github.com/apps/stillshoko), app id 5879629, client ID `Iv23liJVPa8iMiyEF4xc` (public), owned by the GitHub organization `stillshoko`. **Configured in production since 2026-11-23 02:52 UTC** (`f18d2b5`): the three secrets have one version each and are mounted (private key on the worker only; client secret and webhook secret on web only), the webhook URL on GitHub is `https://stillshoko.com/api/github/webhook` and a signed delivery answers 200. Read live with an App JWT on 2026-11-23: permissions exactly contents read and metadata read, no subscribed events, one installation (`streetrace-ai`, id 184848169, selected repositories, made by the owner as a customer would). **Since 2026-11-23 03:16 UTC the person's half works in production**: the owner authorized on GitHub, the callback completed (two link flows used, each holding a result), `github_installations` has one row (`streetrace-ai`, id 184848169, linked 03:21:47), and a library added through the picker synced to Ready (761 documents; see "Verified on 2026-11-23 UTC (Voyage cap, Stripe live…)"). The app now has two installations (App JWT, 03:38 UTC): `streetrace-ai` (184848169) and **`stillshoko` (184861636, created 03:24:41, selected repositories: one, public)**, which is Shoko's own; `github_app_own_installation_id = "184861636"` since `ba6e67f`. ❌ **The worker refuses the own installation** ("Shoko's own installation covers unlisted non-public repositories; select only public ones", alert `github-own-installation`, first seen 03:59:48 UTC), so public repositories are still read unauthenticated (60 requests an hour per Cloud Run egress address, shared). The installation is fine; the check is wrong: `createPublicTokenSource` in `packages/connectors/src/github-app.ts` reads the covered repositories from the token response (`minted.repositories`), and GitHub's `POST /app/installations/{id}/access_tokens` returns `repositories` only when the request names repositories; for a token requested with permissions only, the response has `token`, `expires_at`, `permissions`, `repository_selection` and nothing else (checked against the live API with an App JWT, 2026-11-23). The fix is product code (list `GET /installation/repositories` with the minted token and check each one's visibility, or request the token for the repository ids from that list); ❌ not done here. Until then the worker logs that warning at most once every 5 minutes while public libraries sync, and nothing else changes. ❌ GitHub still lists no `installation` webhook delivery for either installation (`GET /app/hook/deliveries`: the two pings only), so `deleted`, `suspend` and `installation_repositories` events remain unproven. Without the secrets (local development, a fresh environment) web shows "This Shoko server is not set up for the GitHub App yet" for GitHub other than public repositories. The `github-token` secret is gone (destroyed by the 02:42 deploy; it never had a version, a reader or a mount).

Who gets what, and why (`packages/config` `SERVICE_ENV`, `infra/services.tf`):

| Value | web | worker | Why |
|---|---|---|---|
| `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID` (plain) | yes | client id | install URL and user authorization (web); JWT issuer (worker) |
| `GITHUB_APP_CLIENT_SECRET` (secret) | yes | | exchanges a person's authorization code; cannot read any repository by itself |
| `GITHUB_APP_WEBHOOK_SECRET` (secret) | yes | | `/api/github/webhook` is public, so it is on web |
| `GITHUB_APP_PRIVATE_KEY` (secret) | **never** | yes | mints installation tokens for every installation: kept off the internet-facing service. The worker has internal ingress only |
| `GITHUB_APP_ID` (plain) | | yes | installations of another app are refused |

Endpoints on web (paths are fixed; the host is `WEB_PUBLIC_URL`): `GET /api/github/install`, `GET /api/github/setup` (the app's Setup URL), `GET /api/github/authorize` ("Choose from installed"), `GET /api/github/callback` (the app's Callback URL), `POST /api/github/webhook` (the app's Webhook URL; 404 while no webhook secret is configured).

### Deploy runbook

Do these in order, after the pull request is merged. Nothing here prints a secret: values go from files straight into Secret Manager.

1. **Deploy the code** as usual (`infra/deploy.sh <ref>`): migration `0013_github_app` runs, the three secret containers are created empty and not mounted, `github-token` is destroyed, web and worker get the plain values. The product behaves as before.
2. **Configure the app on GitHub** (owner checklist in `kb/owner-actions.md`, "GitHub App"): callback URL, setup URL, webhook URL and secret, permissions, events, "Request user authorization (OAuth) during installation" off, "Any account". The webhook secret is generated in step 3 first.
3. **Make the secret files** (on the owner's machine, readable only by the owner; nothing is echoed):

   ```sh
   umask 077 && mkdir -p ~/.config/shoko
   # Webhook secret: generate it, then paste the file's content into GitHub's "Webhook secret".
   openssl rand -hex 32 | tr -d '\n' > ~/.config/shoko/github-app-webhook-secret
   # Client secret: GitHub App page, "Generate a new client secret", copy it, then:
   IFS= read -rs SECRET && printf '%s' "$SECRET" > ~/.config/shoko/github-app-client-secret && unset SECRET
   # Private key: the .pem GitHub downloaded (already at ~/Downloads/stillshoko.2026-11-22.private-key.pem).
   ```

4. **Upload the versions** (each command reads a file; `--data-file` never prints it):

   ```sh
   gcloud secrets versions add github-app-private-key    --project stillshoko --data-file="$HOME/Downloads/stillshoko.2026-11-22.private-key.pem"
   gcloud secrets versions add github-app-client-secret  --project stillshoko --data-file="$HOME/.config/shoko/github-app-client-secret"
   gcloud secrets versions add github-app-webhook-secret --project stillshoko --data-file="$HOME/.config/shoko/github-app-webhook-secret"
   gcloud secrets versions list github-app-private-key --project stillshoko   # one enabled version each
   ```

5. ~~Install the app on `stillshoko` for Shoko's own public reads.~~ Obsolete since D25 (`a981d23`): there is no own installation; public repositories go through the installation of whoever adds them.
6. **Mount them**: in `infra/variables.tf` add `"github-app-private-key"`, `"github-app-client-secret"` and `"github-app-webhook-secret"` to `optional_secrets_ready` (keep the ones already there), bump `secret_generation`, commit, pull request, merge, `infra/deploy.sh <ref>`.
7. **Verify**:
   - `gcloud run services describe worker --project stillshoko --region us-central1 --format='value(spec.template.spec.containers[0].env[].name)' | tr ';' '\n' | grep GITHUB_APP` shows `GITHUB_APP_PRIVATE_KEY` on the worker and the same command for `web` shows `GITHUB_APP_CLIENT_SECRET` and `GITHUB_APP_WEBHOOK_SECRET` but **not** `GITHUB_APP_PRIVATE_KEY`.
   - In the dashboard, Add library, the **GitHub** tile: GitHub's installation page opens; after an install or a change GitHub returns to Shoko, asks to authorize, and "Add GitHub repositories" lists the repositories your GitHub account can see through the app ("continue to your repositories" under the tiles does the same without changing anything on GitHub). Tick a small repository; its library is named `owner/repo` and its first sync succeeds.
   - GitHub App page, Advanced, Recent Deliveries: the `installation` delivery of step 5 answered 200.
   - ~~Worker logs have no `github-own-installation` warning after a public library syncs.~~ Obsolete since D25: the alert and the code behind it are gone.
   - Locally, `SHOKO_LIVE_GITHUB_APP=1 pnpm vitest run apps/worker/test/live-github-app.test.ts` lists the installations and syncs the smallest repository of the first installation end to end.
8. Delete the local secret files once a password manager holds them: `shred -u ~/.config/shoko/github-app-client-secret ~/.config/shoko/github-app-webhook-secret`.

Rotating: generate a new client secret (GitHub allows two at once) or private key (several can be active), upload a new version as in step 4, bump `secret_generation`, deploy, then delete the old one on GitHub. For the webhook secret, change it on GitHub and in Secret Manager together (deliveries in between fail with 401 and GitHub's redelivery covers them).

## Public URLs, issuer and audience

| Value | Comes from | Today |
|---|---|---|
| OAuth issuer (`iss` in every access token, AS metadata `issuer`, `iss` on the authorization response) | `WEB_PUBLIC_URL` (`config.auth.issuer`; Better Auth `baseURL`; JWT plugin issuer) | `https://stillshoko.com` (since 2026-11-22 23:25 UTC) |
| Authorization endpoints | `WEB_PUBLIC_URL` + `/api/auth/oauth2/...` | |
| Protected resource (`resource` in PRM, `aud` in tokens, RFC 8707 `resource` parameter clients must send) | `MCP_PUBLIC_URL` + `/mcp` (`config.mcp.resource`) | `https://mcp.stillshoko.com/mcp` (since 2026-11-22 23:25 UTC) |
| PRM location in the 401 challenge | `MCP_PUBLIC_URL` + `/.well-known/oauth-protected-resource/mcp` | |
| Trusted browser origin for sign-in (CSRF) and allowed `Origin` on `POST /mcp` | `WEB_PUBLIC_URL` | |
| Session cookies | host-only on the web host, `__Secure-` prefix on https | |
| `oauth_resources` row | Better Auth seeds a row for `config.mcp.resource` on first use, **insert-only**: a new URL adds a row, the old one stays | one row, `https://mcp.stillshoko.com/mcp` (the run.app row was deleted at 23:33, step 4 below) |

Terraform sets both from `web_public_url` / `mcp_public_url` (empty = the run.app URL; since `e108d22` they default to the custom domain), so the switch is a variable change. Its consequences are not.

## Switch to the custom domain

✅ Done 2026-11-22 23:25 UTC (`e108d22`; production had no users, tokens or libraries, so nothing broke for anyone). Kept as the runbook for reference and for a rollback.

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
- `www.stillshoko.com` answers 308 to the same path and query on `https://stillshoko.com` (apps/web/proxy.ts, driven by `WEB_PUBLIC_URL`), so nobody signs in on www. Since `e108d22` the same rule covers every host that is not the public one, on web and on mcp (next section).
- **The web image must be rebuilt**: prerendered pages carry the public URLs in canonical and Open Graph tags. `infra/deploy.sh` reads the URLs from Terraform, passes them as build args and tags web `<sha>-<hash of the URLs>`, so step 1 builds a new web image by itself.

With no real users before launch, do the switch before announcing anything.

## run.app URLs after the switch (decided 2026-11-22)

**Decision: keep Cloud Run's default run.app URLs enabled, and make web and mcp redirect every host that is not their public one.** `packages/config/src/canonical-host.ts`, used by `apps/web/proxy.ts` and `apps/mcp/src/app.ts`: when the public URL is https, a request whose Host is anything else (`www.stillshoko.com`, `web-671821410117.us-central1.run.app`, `web-uzojwtz6ka-uc.a.run.app`, the two mcp run.app hosts) answers **308** to the same path and query on the public URL. Only the health paths (`/api/health` on web, `/health` on mcp) answer on any host. So:

- web's run.app URL serves no page, sets no cookie and runs no sign-in or OAuth endpoint; a browser lands on `stillshoko.com`, the only cookie host and trusted origin.
- mcp's run.app URL never checks a token (not even one for the new audience) and serves no metadata of its own; `POST /mcp` with a Bearer token gets 308 to `https://mcp.stillshoko.com/mcp` and no `WWW-Authenticate`. A client following the redirect talks to the public URL, which is the same service.
- Plain-http public URLs (local development, e2e on loopback) and in-process tests (no Host header) are never redirected.

**Why not disable the default URLs** (`gcloud run services update --no-default-url`, Terraform `default_uri_disabled`), evaluated against Google's docs on 2026-11-22 (docs.cloud.google.com/run/docs/securing/ingress, "Disable the default URL"): Google says domain mappings keep working and lists what breaks (Cloud Scheduler, Cloud Tasks, Pub/Sub, Eventarc, Workflows, uptime checks and others that call the run.app URL). Nothing calls web's or mcp's run.app URL (Tasks and Scheduler only call the worker, whose URL must stay), so it would not break Shoko. It was not done because it is not clearly safe to *keep*: the docs present the Terraform field as Preview, and the provider this repo pins (`hashicorp/google` 6.50.0) has no `default_uri_disabled` at all (`terraform providers schema` shows no such attribute; it is in `google-beta`). Setting it with gcloud outside Terraform would be drift Terraform cannot see, and a later in-place update of the service could quietly turn the URL back on. Revisit when the GA provider supports it; then set it on web and mcp only (never on the worker) and keep the redirect as the second layer.

**The worker's run.app URL stays as it is** (ingress internal, `tasks-invoker` only). Proved after the switch: Scheduler `POST /internal/tick` 200 at 23:25 and 23:30 UTC, Cloud Tasks `POST /sync` 200 at 23:29:59 (user agents `Google-Cloud-Scheduler`, `Google-Cloud-Tasks`); the internet still gets 404.

**Rolling the URLs back** (keep DNS and the mappings): set `web_public_url` and `mcp_public_url` back to `""` in `infra/variables.tf`, commit, `infra/deploy.sh <ref> --yes`; web is rebuilt with the run.app URLs and the redirect then points the custom hosts at run.app instead. Every token minted for `https://mcp.stillshoko.com/mcp` stops working, as in the switch.

## Deploy

Everything goes through `infra/deploy.sh` (needs git, docker, gcloud logged in as an owner, ADC, terraform). Terraform's state backend bills its requests to the ADC quota project; the old one on this machine (`krmrn-source`) is being deleted, and the owner pointed the ADC quota project at a live one on 2026-11-22 (owner action 14). If `terraform init` ever fails with "bucket doesn't exist … project was not found", prefix the command with `GOOGLE_CLOUD_QUOTA_PROJECT=stillshoko` (the 23:03 and 23:25 deploys did, as a precaution). Never change the default gcloud project; pass `--project stillshoko`:

```sh
infra/deploy.sh                 # deploy HEAD; asks before migrating and before applying
infra/deploy.sh <ref> --yes     # any commit, branch or tag, no prompts
infra/deploy.sh --plan          # drift check: plan against the tags running now (exit 0 = no changes)
```

`<ref>` selects the images; the Terraform configuration always comes from the current checkout, so `infra/deploy.sh <older-sha>` with today's `infra/` redeploys old code on today's infrastructure. It builds the three images from `git archive <ref>` (the committed tree only), tags mcp and worker with the 12-character SHA and web with `<sha>-<6 hex of the public URLs>` (web bakes `WEB_PUBLIC_URL` / `MCP_PUBLIC_URL`, read from Terraform, into its prerendered pages), skips tags already in Artifact Registry, points the `migrate` job at the new worker image and runs it, then plans and applies all of Terraform with the new tags, and finally curls the health endpoints on the public URLs (since `e108d22`). A redeploy of the same ref is a no-op.

Terraform refuses a plan without image tags (`deploy_services` defaults to `true` and the tags have no default), so a bare `terraform apply` can neither deploy a missing image nor destroy the services. For a manual plan use the tags that are running: `infra/deploy.sh --plan`.

`.github/workflows/deploy.yml` does the same as the `deployer` service account (WIF, no keys): build, push, targeted apply of the migrate job, run it, targeted apply of the services (`-refresh=false`; the deployer cannot change IAM). It runs only on `main` in the GitHub Environment `production` (the owner sets required reviewers), its actions are pinned to commit SHAs, and only that workflow on main can impersonate the deployer. The deployer has no secret role, but it rolls out images that run as the runtime accounts, which read their secrets, so running the workflow is equivalent to secret access. **Unproven**: never run. Since PR #16 merged (2026-11-22) the file is on `main`; `main` is protected and the `production` environment exists, without a required reviewer (owner action 13).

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

The apps log one JSON line per request (`httpRequest` with method, path without query, status, latency, user agent). They never log tokens, keys or Authorization headers. Cloud Run's own request log (`run.googleapis.com/requests`, the entries with `httpRequest.requestUrl`) is different: it stores the full URL, query included, and the referer. The exclusion `run-request-urls-with-credentials` (`infra/logging.tf`) drops the entries that carry `token=` or `/accept-invitation/` (web logs no request line of its own for pages, so those requests leave no entry); anything new that puts a credential in a URL needs a line there too. Better Auth's own log lines go through the sanitiser (seen in production: `Sign-up attempt for existing email: [email]`, 8 times on 2026-11-22, never with an address). Requests Better Auth refuses for their Origin or a callback or redirect URL are logged as warnings, not errors (since `2a38e83`), so an ERROR line means something is broken, not that someone sent a bad request.

## Rotate a secret

```sh
openssl rand -base64 32 | tr -d '\n' | gcloud secrets versions add better-auth-secret --project stillshoko --data-file=-
# bump secret_generation in infra/variables.tf (1 -> 2), commit, then:
infra/deploy.sh <running-sha> --yes      # rolls new revisions of all three services
gcloud secrets versions disable <old-version> --secret better-auth-secret --project stillshoko
```

Services read `latest` at instance start, so the new revisions pick up the new value (the `migrate` job reads it on its next run). **A new version is therefore live before the deploy**: every instance that starts after `gcloud secrets versions add` reads it, and web scales to zero, so its next cold start is on the new value while a long-lived instance (the worker, kept warm by the 5-minute tick) stays on the old one. Seen 2026-11-23: version 2 of `stripe-secret-key` was added at 07:05:52, web's next instance started at 07:16:18 and served a real payment with it, the worker's instance from 06:08 kept version 1. So add a version only when it is ready to serve, keep the old one enabled until the deploy has rolled every service, and never add a value "to try later". Bumping `secret_generation` is what makes the switch complete and visible. Do not force a revision with `gcloud run services update --update-labels`: Terraform sees the label as drift (tried 2026-11-22). What each rotation does:

- `better-auth-secret`: signs out everyone and makes the stored JWKS private key undecryptable (Better Auth encrypts it with this secret), so web can no longer sign tokens. Delete the `jwkss` rows in the same change so Better Auth creates a new key; that also invalidates outstanding access tokens (mcp verifies against the stored public keys; tokens live 1 hour), so connected clients refresh or re-authorize. API keys survive (separate pepper).
- `api-key-pepper`: invalidates every `shk_` key. Only on compromise.
- `token-encryption-key`: needs re-encryption of stored source tokens with a new key id (`TOKEN_ENCRYPTION_KEY_ID`); not built yet.
- `database-url`: reset the role password in Neon (`neondb_owner`), add the new pooled URL, redeploy all three services and the job.
- Third-party keys: create the new key at the vendor, add the version, roll the services, revoke the old key at the vendor.

## Verify a deploy

```sh
# from the repo root; values come from Secret Manager and stay in the process environment
export WEB_PUBLIC_URL=https://stillshoko.com
export MCP_PUBLIC_URL=https://mcp.stillshoko.com
export PGSSLROOTCERT=system   # psql only: verify-full needs a root store
export DATABASE_URL="$(gcloud secrets versions access latest --secret database-url --project stillshoko)"
export BETTER_AUTH_SECRET="$(gcloud secrets versions access latest --secret better-auth-secret --project stillshoko)"
export API_KEY_PEPPER="$(gcloud secrets versions access latest --secret api-key-pepper --project stillshoko)"
E2E_CLEANUP=1 pnpm --filter @shoko/mcp e2e:live
```

Run it from a checkout whose `.env` supplies the rest of the configuration (without `SHOKO_SERVICE` every variable is required). On 2026-11-23, from a worktree without `.env` and with `TURBOPUFFER_API_KEY` exported, every step through `list_libraries` passed and the script then failed at "read via OAuth": it indexes its two test documents under the local prefix `dev_lib_` while production's mcp reads `lib_`, and the configuration refuses `lib_` outside `NODE_ENV=production`. The script cleaned up after itself. ❌ Not fixed; until it is, check the tools with the smoke-test library ("Production smoke test", next section). Since `a981d23` an agent cannot add a library in production.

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

## Production smoke test

Goal: after every deploy, prove on the real domain that a sync runs on the worker that is now live and that an agent reads the result over MCP, and nothing else, without a person and without touching a customer.

**What exists (since 2026-11-23).** A standing Shoko account made by the owner for agents: `sh+test@stillshoko.com` (an alias of the owner's mailbox), owner of the free-plan organization "DevTest Account". In it: the GitHub installation `testshoko` (184900422, selected repositories, a GitHub organization that exists only for this), the library `testshoko/testpublic` (public, one README, readable by Everyone) and the agent `release-smoke` (in Everyone) with one API key.

| Secret (project `stillshoko`) | Holds | Readers |
|---|---|---|
| `smoke-test-password` | the account's password | project owners through gcloud; no service account, mounted nowhere |
| `smoke-test-agent-key` | the `shk_` key of agent `release-smoke` | the same |

**Run it** from a checkout of `main`:

```sh
scripts/smoke-prod.sh --dry-run   # what it would do; reads no secret, contacts nothing
scripts/smoke-prod.sh --sync      # sign in, press "Sync now", wait for the worker, then the MCP checks
scripts/smoke-prod.sh             # the MCP checks only
scripts/smoke-prod.sh --webhook   # the GitHub webhook loop on the testshoko installation, then the MCP checks
```

It passed when every line says `ok` and the exit code is 0: "Sync now" was accepted, the worker log has "sync succeeded" for the library on the revision that is live, `list_libraries` shows exactly `testshoko/testpublic` as ready, `glob`, `read`, `grep` and `search` (hybrid, keyword, semantic) return the README, a library that does not exist is refused, and a wrong key gets 401. `--foreign <library id>` also asks for a library of another organization and requires the same refusal as for a missing one; nothing of that answer is printed. Exit 3 means only the sync was skipped: the free plan allows one manual sync an hour, so run `--sync` once per release, after the deploy. `--sync` needs Playwright, which the repository does not depend on: set `PLAYWRIGHT_DIR` to a directory whose `node_modules` has `playwright-core` (and `SMOKE_CHROMIUM` to a Chromium binary if needed); `scripts/smoke-prod-browser.mjs` explains. The browser half signs out when it is done.

A manual sync of an unchanged repository is a delta run with 0 documents: it proves the installation token and GitHub read on the live worker, not embedding or the index write. To prove those too, change the README of `testshoko/testpublic` on GitHub first (a person), or rely on the search checks, which read the index and embed the query.

**The webhook loop (`--webhook`, since 2026-11-23).** As the GitHub App (a JWT signed with `github-app-private-key`, piped from Secret Manager to `openssl`), the script finds the installation whose account is `testshoko`, reads it back by id and refuses anything else; the account name is a constant in the script, not an option. Then: the library must be ready; `PUT /app/installations/<id>/suspended`; GitHub's `installation` `suspend` delivery (`GET /app/hook/deliveries`) must show that Shoko answered 200; `list_libraries` must show the library as `error` and a keyword search must still find the README ("what was indexed stays searchable"); `DELETE …/suspended`; the `unsuspend` delivery must show 200; within 8 minutes the library must be `ready` again (the handler makes it due, the next 5-minute tick enqueues a scheduled sync). An exit trap unsuspends whatever happened, also after a failure or Ctrl-C, and says so loudly if GitHub still reports the installation suspended. A run takes 1 to 7 minutes, mostly the wait for the tick. While suspended (about 10 seconds) agents see the library as `error` but still searchable; nothing else in production is touched.

With a version in `smoke-test-github-pat` (a person's classic GitHub token, owner-actions.md, "Smoke-test account"; the container is in Terraform, ❌ no version yet) the same run also adds the repository `testshoko/testwebhook` (public, a README, made for this; it is not a library) to the installation and removes it, and requires the `installation_repositories` `added` and `removed` deliveries to show 200 and the smoke library to stay the only library and ready. Without the secret that part prints `skip` and the run still passes. ❌ Never run with a token.

| Who can test it in production | What |
|---|---|
| An agent alone | `--sync`: sign-in, a manual sync on the live worker. Default: the five tools, the refusals. `--webhook`: installation suspended and unsuspended, the deliveries, the library flagged and recovering |
| An agent with the owner's token (`smoke-test-github-pat`) | a repository added to and removed from the installation (`installation_repositories`). GitHub offers this to no app and not to `gh`'s own login (403); only to a person's classic token |
| Only a person signed in on GitHub | installing the app on an account, the authorization redirect back to Shoko, the repository checklist, adding a library (owner-actions.md, "Walk the GitHub flow once") |
| Nobody, in production | uninstalling the app (`installation` `deleted`): reinstalling needs a person and the library would have to be made again. Never uninstall the app from any account. These paths are covered locally with a fake GitHub once [#40](https://github.com/krmrn42/shoko/issues/40) is done; until then by the handler's tests |

**Never** with this account: print, paste or commit the password or the key (names and paths only; the scripts pass them on stdin); add a payment method or press Upgrade; invite people; give the `testshoko` installation a private repository or "All repositories"; delete or rename the library, the agent's group membership or the installation; use it for sign-up, verification or account-deletion checks (those still take a throwaway `delivered+<tag>@resend.dev` account, deleted afterwards). Its calls land in `mcp_tool_days`; the metrics queries in dev-guide.md exclude it.

**Rotate the key** (any time; on suspicion at once): `node scripts/smoke-prod-browser.mjs new-key` creates a key on `release-smoke`, moves it from the page into `smoke-test-agent-key`, revokes the agent's other keys and destroys the older secret versions. Nobody sees the key. Run on 2026-11-23, twice.

**Rotate the password** (a person, signed in as the account; no script; ✅ done once by the owner 2026-11-23 08:02 UTC, the old version destroyed after the next `--sync` signed in): Settings, "Change password", with a generated value kept in a mode-600 file, then

```sh
gcloud secrets versions add smoke-test-password --project stillshoko --data-file="$HOME/.config/shoko/smoke-test-password"
gcloud secrets versions list smoke-test-password --project stillshoko     # destroy the older version: gcloud secrets versions destroy <n> --secret smoke-test-password --project stillshoko
shred -u ~/.config/shoko/smoke-test-password
```

The file must not end with a newline (the version is used as typed). If the password is lost, "Forgot password" mails the owner's mailbox.

## Verified on 2026-11-23 UTC (deploy `51d583369a28`: the new Stripe key on every service, its cancellation proven)

2026-11-23 08:10 to 08:27 UTC. `main` at `51d5833` (the merge of PR #44) deployed at 08:20 UTC. **NOT COMPLETE**, all of it outside this deploy: ❌ the owner's paid test subscription is still running (his to end: owner-actions.md, "Cancel and refund"); ❌ no usage has reached the meter for a paying customer (a zero-value event only); ❌ Shoko's own cancellation path (deleting a paying organization) has not run in live mode, only the same API call; ❌ `installation_repositories` never delivered (no token). Everything below passed. Created in Stripe and removed again: one customer with one $0 trial subscription and one meter event of 0; one more customer by the throwaway Shoko account. The owner's subscription, customer and organization were read only (counts and statuses).

| Check | How | Result | Status |
|---|---|---|---|
| The commit | `git log origin/main`; `gh pr view 44`; check runs on the merge commit | `51d5833` "Merge pull request #44", merged by the owner 08:09:43; four checks green at 08:16 | ✅ |
| Before | read-only counts | 2 users, 3 organizations, 2 libraries (both `ready`), 2 subscription rows, 10 Stripe events, 15 migrations | ✅ |
| Plan | `terraform plan` with the new tags, before `--yes` | 1 to add, 4 to change, 0 to destroy: the images of web, mcp, worker and the migrate job; `secret-generation` 3 to 4 on the three services; the worker loses `GITHUB_APP_OWN_INSTALLATION_ID`; the empty secret container `smoke-test-github-pat` | ✅ |
| Deploy | `infra/deploy.sh 51d583369a28… --yes`, 08:16:58 to 08:20:28 | migrate job `migrate-k9dhv` succeeded (no new migration: still 15 rows); "Apply complete! 0 added, 3 changed, 0 destroyed" (the script's own plan showed 0 to add: the container already existed, created 08:19:00, during the script's targeted apply of the migrate job; not looked into further); health 200 on both public URLs | ✅ |
| What runs | `gcloud run services describe` | `web-00020-d9h`, `mcp-00021-wcz`, `worker-00020-qwx`, 100% traffic, label `secret-generation` 4, images `web:51d583369a28-60f3be`, `mcp:51d583369a28`, `worker:51d583369a28`; no service has `GITHUB_APP_OWN_INSTALLATION_ID`; web has both Stripe secrets, the worker the key, mcp none. New instances started 08:20:09 to 08:20:17, so each read secret version 2 | ✅ |
| **The approval rule does not cover the new key** | with the key from Secret Manager `latest` (never printed), 08:21:01 to 08:21:04: `POST /v1/customers`, `POST /v1/subscriptions` (minimum price, 7-day trial, no payment method), `DELETE /v1/subscriptions/<id>` | 200, 200 `trialing`, **200 `canceled`** at once, no "requires human approval"; read back: `canceled` with `ended_at`. Its one invoice: `paid`, $0 | ✅ |
| The worker's permission | `POST /v1/billing/meter_events`, `shoko_gb_days`, value 0, for that throwaway customer | 200 | ✅ |
| Cleanup in Stripe | `DELETE /v1/customers/<id>` | deleted | ✅ |
| Web handled those events on the new revision | `stripe_events`; "stripe event" log lines | three new rows at 08:21:03 (`customer.subscription.created`, `invoice.paid`, `customer.subscription.deleted`), outcome `unknown_organization`, each logged by `web-00020-d9h`: signature verified and the subscription re-read from Stripe with the new key | ✅ |
| Billing, Checkout, portal as a user | Chromium, a throwaway `delivered+relkey…@resend.dev` account (signed up 08:21:45, verified with its real email link) | Billing 200, plan Free, **Upgrade**; redirect to `checkout.stripe.com` with a `cs_live_` session, "$5.00 … due today", Card and Bank shown; back on Billing "Checkout cancelled. Nothing changed." and **Manage billing**; redirect to `billing.stripe.com`: "No payment method", "No invoice history"; 0 console errors. No card entered | ✅ |
| That session | `GET /v1/checkout/sessions/<id>`, then `POST …/expire` | `livemode` true, `mode` subscription, `open`, `unpaid`, 500; this time Stripe offered `card`, `link`, `amazon_pay` (it chooses per session); expired | ✅ |
| Throwaway account removed | Settings, "Delete account"; `DELETE /v1/customers/<its customer>` (it had no subscription) | "Your account is deleted"; customer deleted. After: 2 users, 3 organizations, 2 libraries, 2 subscription rows, as before | ✅ |
| The smoke-test organization's unpaid sessions | `GET /v1/checkout/sessions?customer=…&status=open`, `POST …/expire` (the orchestrator's decision: Shoko's own test objects) | two were open (Upgrade had been pressed twice), both expired, none left; its customer is kept (the row points at it) | ✅ |
| Old key version | `gcloud secrets versions disable 1`, then, after the smoke run and a tick on the new worker, `destroy 1` | `stripe-secret-key`: version 2 enabled, version 1 destroyed. The key itself still exists in Stripe as `local-lightview` and in `.env` (`STRIPE_SK_LIVE`) for `stripe:setup`; the running services cannot read it any more | ✅ |
| Smoke test with sync | `scripts/smoke-prod.sh --sync --webhook --foreign <id>`, 08:22:42 to 08:25:24 | exit 0, every line `ok`: signed in with the rotated password (version 2 of `smoke-test-password`, created by the owner 08:02), "Sync now" accepted 08:22:48, "sync succeeded" on **`worker-00020-qwx`**, the live revision; the webhook loop (suspend and unsuspend delivered and answered 200, library `error` yet searchable, `ready` again at 08:25:07); the repository part skipped (no token); the 12 MCP checks | ✅ |
| Stale password version | `gcloud secrets versions destroy 1 --secret smoke-test-password`, after that sign-in | version 2 enabled, version 1 destroyed | ✅ |
| After | read-only | both libraries `ready` (the owner's untouched, `updated_at` still 03:46:53); no installation suspended (database and GitHub); the owner's test subscription `paid`, `active`, no cancellation pending; 13 Stripe events; ticks on `worker-00020-qwx` report `{reported: 0, failed: 0, empty: 0}` | ✅ |
| Logs | `severity>=WARNING` from 08:16, services and job | 0 ERROR; three warnings "stripe subscription for no known organization" (the trial above) | ✅ |
| Drift | `infra/deploy.sh --plan` at 08:26 | "No changes" | ✅ |

Left in live Stripe: the setup objects; the owner's test customer with its active subscription; the smoke-test organization's customer (no subscription, no open session); the old customer "Shoko ops webhook check (no organization)" (the owner deletes it). Secret Manager: 16 containers, 15 enabled versions (`smoke-test-github-pat` has none).

What differs from the brief: nothing in the outcome. The Checkout and portal check used a throwaway account, not the smoke-test account (the runbook forbids Upgrade there). The approval rule never fired, so no request is pending in Stripe.

Cost: back to 15 enabled secret versions, so the idle estimate is about $18.42 again; the empty container is $0 (kb/spend.md).

## Verified on 2026-11-23 UTC (first real payment, the new Stripe key, payment methods, the first `installation` webhooks)

2026-11-23 07:30 to 07:50 UTC. No deploy; production runs `a981d23` (`web-00019-dvm`, `mcp-00020-9hp`, `worker-00019-l6f`, `secret-generation` 3). **NOT COMPLETE**: ❌ the `secret_generation` 4 deploy has not run, so the worker still holds the old Stripe key; ❌ `subscriptions.cancel` with the new key is unproven (the approval rule cannot be read through the API); ❌ secret version 1 is still enabled; ❌ no usage has reached the meter for a paying customer; ❌ `installation_repositories` has never been delivered. Everything else below passed. Read-only in Stripe (GET only, with both keys) and in the database (every query inside `BEGIN TRANSACTION READ ONLY`); the one write was on GitHub: the `testshoko` smoke installation was suspended and unsuspended twice (the orchestrator at 07:35, `scripts/smoke-prod.sh --webhook` at 07:41). Customer and owner data as counts and statuses only.

**What the owner did, and how each was checked.**

| Owner's statement | How it was checked | Result | Status |
|---|---|---|---|
| Approved the pending approval request | `GET /v1/subscriptions?status=all`; `stripe_events` | the agent's trial subscription is `canceled`, ended 06:57:51, reason `cancellation_requested`; Stripe delivered `customer.subscription.deleted`, recorded at 06:57:51 with outcome `unknown_organization` (it never belonged to one). Its customer "Shoko ops webhook check (no organization)" still exists | ✅ (the customer is left to delete) |
| New restricted key in Secret Manager and `.env` | `gcloud secrets versions list`; SHA-256 of version 2 against `.env` `STRIPE_PROD_RK` and of version 1 against `STRIPE_SK_LIVE` | version 2 enabled, created 07:05:52, byte-identical to `STRIPE_PROD_RK` (107 characters, `rk_live_`, no trailing newline); version 1 enabled, identical to `STRIPE_SK_LIVE`. Nothing printed | ✅ |
| Real $5 payment, cancel, undo | below | | ✅ |
| Webhook Active on the GitHub App | below | | ✅ |
| PR #42 merged | `git log origin/main` | `d8e4d9b` "Merge pull request #42" is `main` | ✅ |

**Which key production uses (differs from what the runbook assumed).** The services mount `stripe-secret-key` as `latest`, resolved when an instance starts. Version 2 has existed since 07:05:52, so no deploy was needed for it to go live:

| Service | Instance (Cloud Run "Starting new instance" log) | Key it holds |
|---|---|---|
| web | started 07:16:18 (the two from 06:08 had scaled in; every request since, the webhooks included, was served by this one) | **version 2**, the new key |
| worker | started 06:08:02, kept warm by the 5-minute tick, still serving at 07:45 | version 1, the old key |

Inferred from the start times, not observed: Stripe's API does not say which key made a successful call. It is consistent with everything below working. The `secret_generation` 4 deploy makes it deterministic ("Rotate a secret" now says this).

**The payment (Stripe read with the new key unless noted; the database; web's log).**

| Fact | How | Result | Status |
|---|---|---|---|
| The organization | `organizations`, `members`, `subscriptions`, `libraries` | a third organization, created 07:18:27 by the smoke-test account (its only member, owner), **0 libraries**. Before that, at 07:16:42, Upgrade was pressed once in the smoke-test organization itself: a Stripe customer and an `open`, `unpaid` Checkout session (expires 2026-11-24 07:16:43), no subscription; its row is `free` | ✅ (the runbook's "no Upgrade in that organization" was broken once, without effect) |
| Checkout session | `GET /v1/checkout/sessions?customer=…` | `livemode` true, `mode` subscription, `status` complete, `payment_status` **paid**, `amount_total` 500, created 07:18:40; offered `card`, `klarna`, `link`, `cashapp`, `amazon_pay` | ✅ |
| Payment | `GET /v1/payment_intents`, `GET /v1/charges` (old key: the new one is refused charges, as intended) | PaymentIntent `succeeded`, 500 received; charge `succeeded`, paid, captured, **card**, outcome `authorized`, not refunded, not disputed; fee 45, net 455 | ✅ |
| Invoice | `GET /v1/invoices?customer=…` | one: `paid`, `billing_reason` `subscription_create`, due 500, paid 500, remaining 0, one line "1 × Shoko monthly minimum (at $5.00 / month)" on product `shoko_minimum`, paid 07:19:51. No open invoice on the account | ✅ |
| Subscription | `GET /v1/subscriptions/<id>` | `active`, two items (`shoko_minimum_monthly_v1` licensed ×1, `shoko_weighted_gb_days_v2` metered), period 2026-11-23 07:19:50 to 2026-12-23 07:19:50, `organization_id` in its metadata, **`billing_thresholds.amount_gte` 5000** (set by Shoko, see below), `cancel_at_period_end` false, `cancel_at` null, `canceled_at` null, no cancellation reason | ✅ |
| Webhook deliveries | `GET /v1/events` (old key); web's request log and "stripe event" lines; `stripe_events` | 7 handled events for the organization, each `pending_webhooks` 0, each answered **200**, each recorded `applied`: `customer.subscription.created`, `checkout.session.completed`, `invoice.paid` (07:19:53 to :54, answered within 2 s), `customer.subscription.updated` 07:19:55 (the threshold), then three `customer.subscription.updated` at 07:21:27, :28 and :49. `stripe_events` has 10 rows in all (3 older, of the agent's trial) | ✅ |
| Shoko set the billing threshold | the 07:19:55 event: `previous_attributes.billing_thresholds` null, caused by an API request | `subscriptions.update` worked with the key web holds: the first tier, $50 | ✅ |
| Cancel in the portal | the 07:21:27 and :28 events | `cancel_at` set to 2026-12-23 07:19:50 with reason `cancellation_requested`; on this API version the portal sets `cancel_at` and leaves `cancel_at_period_end` false. Shoko derives its own flag from `cancel_at` (`webhook.ts`), so it showed the end date. Shoko's row at that moment was not captured (only its outcome `applied`) | ✅ handled, intermediate row not observed |
| Undo | the 07:21:49 event | `cancel_at` and `canceled_at` back to null, reason cleared | ✅ |
| **Stripe and Shoko agree now** | `subscriptions` row | `plan` paid, `state` active, `stripe_status` active, the same customer and subscription ids, the same period, `paid_since` 07:19:50, **`cancel_at_period_end` false, `cancel_at` null**, `ended_at`, `past_due_since`, `payment_failed_at` null, `spend_ceiling_cents` 5000, updated 07:21:51 | ✅ |
| Paid-invoice history | `billing_paid_invoices` | 0 rows: the Checkout invoice does not count toward the spending-limit tier, by design | ✅ |
| Usage | `usage_days`; worker tick log | no row for the organization (no library); ticks report `{reported: 0, failed: 0, empty: 0}`. **Nothing will reach the meter from this organization as it is** | ✅ as designed; ❌ live metering for a paying customer still unseen |
| Errors | `severity>=ERROR` from 07:05, services and job | none. Warnings: three 404 for `/favicon.ico` and `/favicon.png` | ✅ |

**The new key's permissions (GET only, nothing created).**

| Call | Answer |
|---|---|
| `customers` retrieve and list, `subscriptions` retrieve and list, `invoices` list (by customer; by `status=open`), `checkout/sessions` list and retrieve, `prices` list, `products` list, `billing_portal/configurations` list, `payment_intents` list | 200 |
| `events`, `charges`, `refunds`, `billing/meters`, `webhook_endpoints`, `account` | 403 "does not have the required permissions" (none is called by the running app) |
| Writes the app makes | seen working through web on the day: `customers.create`, `checkout.sessions.create`, `billing_portal.sessions.create`, `subscriptions.update`; and the reads behind them (`prices.list`, `subscriptions.retrieve`, `invoices.retrieve`, `checkout.sessions.retrieve` on the success page). ❌ Not exercised with the new key: `subscriptions.cancel` (and whether the approval rule covers it), `billing.meter_events.create` (the worker's only call; the worker still holds the old key) |

**What Shoko does on cancel and on refund (from the code, `packages/billing/src/webhook.ts`).** Cancel at period end (the portal): the row keeps `plan` paid with the end date; at the end Stripe sends `customer.subscription.deleted`, Shoko re-reads the subscription, sets `plan` free, `state` canceled, `ended_at`; nothing is deleted and no non-payment step starts (the reason is not `payment_failed`). Cancel immediately (Dashboard): the same, at once. Deleting the organization in Shoko: Shoko reports unreported usage, calls `subscriptions.cancel` with `invoice_now` and no proration, then deletes; if Stripe refuses, nothing is deleted. A refund: nothing. The endpoint subscribes to eight events and `charge.refunded` is not one; a refund does not change the subscription, so the plan stays as it is. A dispute: nothing either, unless Stripe cancels the subscription for it (`payment_disputed`), which counts as an ending for non-payment.

**Payment methods (the owner's decision: Stripe collects, Shoko follows the result).**

| Question | Evidence | Answer |
|---|---|---|
| What is offered | `GET /v1/payment_method_configurations` (old key); the two live sessions | the default configuration has card, Klarna, Cash App Pay, Amazon Pay, Link and others on, **`us_bank_account` off**; the sessions offered `card`, `klarna`, `link`, `cashapp`, `amazon_pay`. Checkout's "Bank" tab is Link's Instant Bank Payments |
| Do they confirm at once | Stripe's pages, read 2026-11-23: Cash App Pay and Amazon Pay "Payment confirmation timing: Immediate"; Instant Bank Payments "Payment confirmation: Instant", "Stripe guarantees that authorized payments settle"; Klarna "Customer-initiated", the merchant is paid up front | yes for all five. Only a card has actually paid in live mode |
| `checkout.session.completed` with `payment_status` unpaid | `webhook.ts`: the handler ignores the session's payment status and re-reads the subscription | an `incomplete` subscription is the free plan (`mapStatus`); it becomes paid on the `customer.subscription.updated` or `invoice.paid` that follows. Nobody pays without getting the plan |
| `checkout.session.async_payment_succeeded` / `_failed` | the endpoint's `enabled_events` (old key): the eight in `HANDLED_EVENT_TYPES` | not subscribed, and not needed for the methods on offer: the subscription events carry the same change |
| `invoice.payment_failed` after access was granted | `webhook.ts`; `packages/billing/test/webhook.test.ts` "starts the grace period on a failed payment and ends it when paid" | a renewal that fails makes the subscription `past_due`: grace, then the non-payment steps. Tested with the fake Stripe; exercised in test mode with cards only |
| **The gap** | https://docs.stripe.com/billing/subscriptions/overview, "Payment methods with delayed payment confirmation": "a subscription can move directly to `active` after creation and bypass `incomplete`. If the payment fails later, Stripe voids the invoice but the subscription remains `active`." No test covers it | with ACH Direct Debit a customer would have the paid plan at once and keep it for the first period when the debit fails (up to 4 business days later), having paid nothing. Not reachable today (ACH is off). [#43](https://github.com/krmrn42/shoko/issues/43). **Safe to leave on: card, Klarna, Cash App Pay, Amazon Pay, Link. Keep off until #43: ACH Direct Debit and any other debit that confirms later** |

**GitHub App webhook (the orchestrator's writes at 07:35; this check read them and then repeated them with the script).**

| Fact | How | Result | Status |
|---|---|---|---|
| Deliveries | `GET /app/hook/deliveries` with an App JWT | 07:35:48 `installation` `suspend` 200; 07:35:56 `installation` `unsuspend` 200 (the first two events after the pings) | ✅ |
| What the handler did | web's log line "github webhook"; `github_installations`, `libraries` | suspend: `flagged`, 1 library; unsuspend: `resumed`, 1 library. At 07:38 the smoke library was `error` with the suspension message and `next_sync_at` 07:35:56 (the handler's "sync at the next tick"); `suspended_at` already null again (its set value was not captured: 8 seconds) | ✅ |
| Recovery | `sync_runs`; worker log | the 07:40 tick enqueued 1; run `scheduled`, `delta`, `succeeded`, 07:40:17.6 to 07:40:18.9 on `worker-00019-l6f`; library `ready`, no error. In between (4 min 22 s) the library showed as failed although the installation was fine: the handler waits for the tick by design | ✅ |
| Unrelated library | `libraries` | the owner's: `ready`, `updated_at` still 03:46:53, untouched both times | ✅ |
| The same loop by script | `scripts/smoke-prod.sh --webhook --foreign <id>`, 07:41:20 to 07:45:40 | every line `ok`, exit 0: suspend delivered 07:41:29 and answered 200; the library `error` and still found by keyword search; unsuspend delivered 07:41:36 and answered 200; `ready` again after the 07:45 tick (last synced 07:45:21); the repository part skipped (no `smoke-test-github-pat`); then the 12 MCP checks, the other organization's library refused like a missing one. GitHub reports the installation not suspended afterwards | ✅ |
| `installation_repositories` | — | never delivered: `gh`'s login gets 403 on `PUT /user/installations/{id}/repositories/{repo}` (the orchestrator's attempt); needs the owner's classic token or a click | ❌ |
| The rotated smoke-test password | `gcloud secrets versions list smoke-test-password` | one enabled version, created 06:50:01. ❌ Sign-in with it not run: "Sync now" was cooling down until 07:53 | 🚧 |

**Planned, not applied (this PR).** `infra/deploy.sh --plan` from the branch against the running tags: **1 to add, 3 to change, 0 to destroy**. The three services get `secret-generation` 4 (new revisions that read version 2), the worker loses `GITHUB_APP_OWN_INSTALLATION_ID`, and the empty secret container `smoke-test-github-pat` is created (no version, no reader). The real deploy adds the new image tags and the migrate job.

What differs from the brief: production does not "still mount the old key": web has been on the new one since 07:16 and the payment ran on it. The test organization was made under the smoke-test account, not the owner's. The owner's payment methods include no delayed one, so his decision needs no change today.

Cost: one more enabled secret version, $0.06 a month until version 1 is destroyed; Stripe's $0.45 fee on the test payment (kb/spend.md).

## Verified on 2026-11-23 UTC (the owner's GitHub walk, first syncs on `a981d23`, the smoke-test account)

2026-11-23 06:47 to 07:05 UTC. No deploy; production still runs `a981d23` (`web-00019-dvm`, `mcp-00020-9hp`, `worker-00019-l6f`). **NOT COMPLETE**: ❌ GitHub has still never delivered an `installation` or `installation_repositories` event to the webhook, although the owner installed the app on a new account at 06:37:35 (below). Everything else passed and closes the three ❌ of the 06:08 section except that one. The owner's account, organization and library were read as counts and statuses only (one refusal check named his library's id and printed nothing of the answer). Nothing in Stripe, nothing on GitHub, no customer data changed.

**The owner's run (read-only: database, logs, an App JWT).** At 06:34 he signed up `sh+test@stillshoko.com` and verified it (06:35:08), then walked the D25 path in the new organization "DevTest Account":

| Fact | How it was checked | Result | Status |
|---|---|---|---|
| Tile to GitHub and back | web request log | `GET /api/github/install` 307 at 06:36:17; `GET /api/github/setup` 307 at 06:37:36; the checklist page `/app/libraries/new/github` 200 at 06:37:42; its `POST` 200 at 06:39:39 | ✅ |
| Authorization callback | `github_link_flows` (Cloud Run's request entry for the callback is excluded on purpose, `infra/logging.tf`) | one flow of that organization: installation hint 184900422, created 06:37:36, used 06:37:40, holding a result | ✅ |
| Installation on GitHub | `GET /app/installations` with an App JWT | `testshoko` 184900422, Organization, created 06:37:35, selected repositories, contents read and metadata read; the app now has three installations (`streetrace-ai`, `stillshoko`, `testshoko`) | ✅ |
| Installation in Shoko | `github_installations` | 2 rows: the owner's `streetrace-ai` (unchanged) and `testshoko` 184900422 in the new organization, linked and verified 06:39:40, not suspended, not removed | ✅ |
| The library | `libraries`, `library_grants`, GitHub's public API | name `testshoko/testpublic`, source `github`, config has the repository id and installation id and no branch (the default branch, `main`), daily, `ready`, 1 document, 12 bytes, no error, no stored credential; granted to the organization's Everyone group; the repository is public | ✅ |
| **First sync on the new worker** | `sync_runs`; worker log | run `cbfa327c…`: `initial`, `full`, `succeeded`, 1 slice, 1 seen, 1 added, 0 skipped, 12 bytes, 06:39:40.79 to 06:39:43.64, no error. Log on **`worker-00019-l6f`**: `POST /sync` 200, "full sync" (reason `first`) 06:39:41.7, "sync succeeded" 06:39:43.7 | ✅ |
| Webhook deliveries | `GET /app/hook/deliveries` with an App JWT, at 06:48 and 06:58 | still only the two `ping` deliveries of 2026-11-22 and 02:52 UTC. **No `installation` event** for `testshoko` (nor ever for the other two), so the handler has answered nothing but pings. `GET /app/hook/config`: URL `https://stillshoko.com/api/github/webhook`, json, a secret set. GitHub sends `installation` events to every app without a subscription, so the likely cause is the webhook's **Active** box being off on the app's settings page; the API does not show that flag. Not verified | ❌ |
| Logs | `severity>=WARNING` from 06:14 UTC, services and the job | 0 ERROR; warnings only the three 401 on `/mcp` from this check's wrong-key probe | ✅ |

**The smoke-test account made usable (this check).**

| Check | How | Result | Status |
|---|---|---|---|
| Secret containers | `terraform plan` with the running tags, then the same with `-target` on the two resources, saved and applied | full plan: 2 to add (`smoke-test-password`, `smoke-test-agent-key`) and the worker's pending loss of `GITHUB_APP_OWN_INSTALLATION_ID`; **applied: only the two `google_secret_manager_secret.s[...]` resources** ("2 added, 0 changed, 0 destroyed"). No IAM binding on either (`get-iam-policy`: empty), mounted nowhere | ✅ |
| Password stored | `gcloud secrets versions add --data-file=-` from the owner's file; SHA-256 of file and version compared | version 1, identical, nothing printed | ✅ |
| Agent and key | `scripts/smoke-prod-browser.mjs new-key` (Chromium): sign in with the stored password, create agent `release-smoke` (Everyone ticked), create a key, move it from the page into the secret | agent `ea20d782…`, active, in Everyone; the key went from the page to `smoke-test-agent-key`; only its last four characters were printed, as the dashboard shows them | ✅ |
| Key rotation | the same command twice more | each time: new key stored, the previous one revoked (`agent_api_keys`: 3 rows, 1 not revoked), older secret versions destroyed (one enabled version: 3) | ✅ |
| **The loop**: Sync now | `scripts/smoke-prod.sh --sync --foreign <the other library's id>` at 06:53 | signed in; "Sync now" accepted 06:53:22; `sync_runs`: `manual`, `delta`, `succeeded`, 0 documents changed, 06:53:22.79 to 06:53:23.94; "sync succeeded" on `worker-00019-l6f`, the live revision; library `ready`, next sync 2026-11-24 06:53 | ✅ |
| MCP with the stored key | the same run | `list_libraries`: exactly `testshoko/testpublic`, ready, 1 document, 12 bytes; `glob **`: `README.md`; `read`: 1 line, "# testpublic", with its GitHub URL on `main`; `grep \S`: 1 line; `search "testpublic"`: 1 hit in each of hybrid, keyword and semantic | ✅ |
| Another library is refused | the same run | `read` of a library id that does not exist: "Library not found or not accessible"; `read`, `glob` and `grep` naming the other organization's library: the identical answers (compared in the script, not printed); a wrong key: 401 | ✅ |
| Cooldown | `--sync` again at 06:55 | "Next manual sync from 07:53 UTC"; no run started; the MCP checks pass; exit 3 | ✅ as designed (free plan: one manual sync an hour) |
| After | read-only counts | 2 users, 2 organizations, 2 libraries (the owner's: `ready`, 761 documents, `updated_at` still 03:46:53, untouched), 2 installation rows, 1 agent, 1 live key, 3 sync runs, 762 documents. 6 sessions: the owner's two (his account and his browser on the smoke account) and four of the smoke account from this check's first sign-ins, before the script signed out by itself (they expire; later runs leave none, checked) | ✅ |

Closed from the 06:08 section: ✅ the GitHub path past GitHub's pages (walked by the owner); ✅ a sync on the new worker (a full one with embedding and the index write, and a manual delta); ✅ the sync, search and MCP round trip on the new code, repeatable by an agent ("Production smoke test"). Still open: ❌ the `installation` webhook events; ❌ no search was run against the owner's library (by design); ❌ the owner's library has not synced on the new worker (due 2026-11-24 03:46 UTC); ❌ the password rotation procedure has never been run.

Security of the standing account: the password is 15 characters chosen and typed by a person and has been in a chat transcript; the organization is free-plan, holds one public repository and has no card, so a holder of the password gets the free allowance and invitation emails in Shoko's name, not data. Recommended: rotate it once to a generated value ("Rotate the password"); not done, it needs the owner's word.

Cost: two more secret versions at $0.06 a month each, $0.12 (kb/spend.md); the idle estimate goes from about $18.30 to about $18.42.

## Verified on 2026-11-23 UTC (single GitHub path, connector gallery, D25; deploy `a981d2356173`)

2026-11-23 06:03 to 06:14 UTC (the evening of 2026-11-22 for the owner). `main` at `a981d23` deployed at 06:08:00 UTC. **NOT COMPLETE**: ❌ the GitHub path past GitHub's own pages (install or change, authorize, the repository checklist, one library per ticked repository named `owner/repo`, default branch, readable by everyone in the organization) was not exercised, because it needs a person's GitHub login; ❌ no sync, and so no sync→search→MCP round trip, ran on the new code (see "What an agent can no longer smoke-test"); ❌ no search was run against the owner's library (no token was minted for it; its rows were read as counts and statuses only). Everything else below passed. Throwaway account `delivered+rel0623b@resend.dev`, verified with its real email link (fetched through Resend's API, filtered to that address), deleted afterwards through Settings; production is back to 1 user, 1 organization, 1 library, 1 installation row, all the owner's. Nothing was created, changed or deleted in Stripe (Upgrade was not clicked) and nothing on GitHub.

| Check | How | Result | Status |
|---|---|---|---|
| `main` holds both PRs | `git log origin/main`; `git diff ba6e67f a981d23 -- infra` | `a981d23` is the merge of PR #28 on top of `d7cceb5` (PR #36); `infra/` is byte-identical to what ran before (`ba6e67f`), so the Stripe secrets, ids and `secret_generation` 3 stay and the Voyage rate variables stay `null` | ✅ |
| CI | check runs on `a981d23` | four checks green (typecheck, lint, test, build; three Docker images) | ✅ |
| Before the deploy | read-only session | 1 user, 1 organization, 1 library (`github`, `ready`, 761 documents, installation 184848169, no error, next sync 2026-11-24 03:46:53 UTC), 1 installation row, 14 migrations; **0 libraries with `source_type = 'github_public'`** | ✅ |
| Drift before | `infra/deploy.sh <sha> --plan` (plans against the running tags) | "No changes" | ✅ |
| Plan | `terraform plan` with the new tags | 4 to change, 0 to add, 0 to destroy: the image of `web`, `mcp`, `worker` and of the `migrate` job. No environment variable, secret mount or IAM change; "stripe" and "voyage" appear only in unchanged lines | ✅ |
| Deploy | `infra/deploy.sh a981d2356173… --yes`, 06:04:39 to 06:08:17 UTC | migrate job `migrate-qnqcv` succeeded; "Apply complete! 0 added, 3 changed, 0 destroyed"; revisions `web-00019-dvm`, `mcp-00020-9hp`, `worker-00019-l6f` created 06:07:59 to 06:08:00, 100% traffic; health 200 on both public URLs | ✅ |
| Migration `0014_connectors_github_only` | `drizzle.__drizzle_migrations`; `pg_enum`; the library row | 15 rows, newest `created_at` equals 0014's journal `when` (later than 0013's); enum `source_type` is now `github`, `linear`, `notion`, `jira`, `confluence`. Its `UPDATE … WHERE source_type = 'github_public'` matched **0 rows** (none existed). The owner's library row is unchanged: `ready`, 761 documents, no error, same installation, same `next_sync_at`, `updated_at` still 03:46:53 | ✅ |
| Who holds what | `gcloud run services describe` env names | web: both Stripe secrets, price and portal ids, the two GitHub App secrets, slug, client id, no private key; worker: `STRIPE_SECRET_KEY`, `GITHUB_APP_PRIVATE_KEY`, app id, client id, `GITHUB_APP_OWN_INSTALLATION_ID` (read by nothing now); mcp: no Stripe or GitHub value. No `VOYAGE_REQUESTS_PER_MINUTE` or `VOYAGE_TOKENS_PER_MINUTE` anywhere | ✅ |
| Sign-up | Chromium, `/sign-up` | "Check your email … Open it in this browser to verify your address and sign in. The link works for 24 hours." **No "Note." label** on the notice (page text and the email body); email "Verify your email for Shoko" from `hello@stillshoko.com`, `delivered` at 06:09:48 | ✅ |
| Verification link | the link from that email, same browser | lands signed in on `/app`, "Get started": "Add a library: A GitHub repository, or your Notion, Linear, Jira or Confluence." | ✅ |
| Gallery | `/app/libraries/new`, 1280 px and 390 px, light and dark | "Add a library", five tiles in the order GitHub, Jira, Confluence, Notion, Linear, each one link with its mark, name and a plus; GitHub says "Connect on GitHub", the others "With an API token, for now"; under them the paragraph with "continue to your repositories". Five columns on desktop, two on the phone with 16 px margins and no horizontal scroll; black background in dark. **0 CSP violations, 0 console errors** | ✅ |
| The four other tiles | click each tile | `?source=jira`, `confluence`, `notion`, `linear` open "Add Jira" and so on with their fields (Jira and Confluence: site URL, email, keys, token; Notion: token; Linear: team keys, token), name, sync frequency, Everyone, "Add library"; no "Note." | ✅ opened, not submitted (no vendor account) |
| GitHub tile | `GET /api/github/install` with the throwaway's session, redirects not followed | 307 to `https://github.com/apps/stillshoko/installations/new` | ✅ |
| "continue to your repositories" | `GET /api/github/authorize`, same session | 307 to `https://github.com/login/oauth/authorize` with `client_id=Iv23liJVPa8iMiyEF4xc`, `redirect_uri=https://stillshoko.com/api/github/callback`, `state` (43 characters), `code_challenge` (43 characters), `code_challenge_method=S256`, `allow_signup=false` | ✅ |
| Setup URL | `GET /api/github/setup?installation_id=1&setup_action=install`, same session | the same authorization redirect (state and PKCE) | ✅ |
| Signed out | `curl` of `/api/github/install`, `/api/github/authorize`, `/app/libraries/new`, `/app/libraries/new/github` | 307 to `/sign-in` each | ✅ |
| Add-by-URL is gone | `/app/libraries/new?source=github` and `?source=github_public`; the docs | both show the gallery, not a form; no page has a repository-URL field. `/app/libraries/new/github` without an authorization: "That GitHub authorization is not valid any more. It lasts 30 minutes… Authorize on GitHub again" | ✅ |
| GitHub's pages, the callback, the checklist, a library through it | — | **not done**: needs a person signed in on GitHub | ❌ |
| Docs and marketing | `curl` of `/`, `/pricing`, `/security`, `/connect`, `/docs/quickstart`, `/docs/sources/github`, `/docs/tools`, `/docs/troubleshooting`, `/docs/sync-and-limits`, `/docs/teams-and-access`, `/docs/billing`, `/llms.txt` and four `.md` twins, searched for public-URL wording; seven of them in Chromium | all 200. Home: "Install the Shoko GitHub App, tick repositories. No token." `/docs/sources/github`: "Shoko reads GitHub only through its GitHub App … public repositories included. You never create, paste or store a token, and there is no way to add a repository by its URL." Quickstart: "through the Shoko GitHub App: install it on GitHub, then tick repositories". The only mention of adding by URL is troubleshooting's explanation of a library "added before GitHub repositories went through the Shoko GitHub App". 0 CSP violations | ✅ |
| Billing | `/app/billing`, the throwaway owner | plan Free, 0 MB, 0 libraries, **Upgrade** button present (not clicked); the free allowance block; Stripe still lists exactly one customer, the one from 03:57 (read-only `GET /v1/customers`) | ✅ |
| MCP challenge and metadata | `curl` | `POST /mcp` without a token: 401, `WWW-Authenticate: Bearer resource_metadata="https://mcp.stillshoko.com/.well-known/oauth-protected-resource/mcp", scope="libraries:read"`; PRM `resource` `https://mcp.stillshoko.com/mcp`, `authorization_servers` `["https://stillshoko.com"]`; AS metadata `issuer` `https://stillshoko.com` | ✅ |
| MCP with an agent key | agent `release-bot` created in the throwaway organization, its `shk_` key sent from the browser's request context (never printed) | `initialize` 200 (`2025-06-18`); `tools/list`: `list_libraries`, `search`, `grep`, `glob`, `read`, all `readOnlyHint`; `list_libraries`: `{"libraries": []}`; `search`: "You cannot read any library yet. Ask an admin of your Shoko organization to grant you one."; an invalid key: 401 | ✅ |
| Sign out, sign in | Chromium | Sign out lands on `/sign-in` and `/app` answers 307 to it; a wrong password: "Wrong email or password."; the right one lands on `/app` | ✅ |
| GitHub webhook | `curl`: unsigned; a wrong signature; a `ping` signed with the secret from Secret Manager (HMAC computed in the shell, nothing printed) | 401; 401; **200** `{"result":"ignored"}` | ✅ |
| Stripe webhook | `curl`: unsigned; a wrong signature | 400 `missing_signature`; 400 `invalid_signature` | ✅ |
| Worker | worker log | `worker-00019` listening 06:08:04; Scheduler `POST /internal/tick` 200 at 06:10:09; the old revision shut down 06:08:09 | ✅ |
| Cleanup | Settings, "Delete account"; read-only counts | "Your account is deleted"; 1 user, 1 organization, 1 member, 1 library, 761 documents, 1 installation row, 0 link flows (the throwaway's two unused ones went with it), 0 agents, 0 agent keys, 0 sign-up proofs, 1 session (the owner's), `stripe_events` still 2 | ✅ |
| The owner's library after everything | read-only | `ready`, 761 documents, no error, installation 184848169, not being deleted, `next_sync_at` 2026-11-24 03:46:53 UTC, `updated_at` unchanged | ✅ counts and status only; not searched |
| Logs | `gcloud logging read 'severity>=ERROR'` from 06:00 UTC, services and the job | **0 ERROR**. Warnings, all caused by the probes above: two 401 on `/mcp` (the challenge and the invalid key), two 401 on the GitHub webhook, two 400 on the Stripe webhook ("stripe webhook with an invalid signature"), one 401 "Invalid password" | ✅ |
| Drift after | `infra/deploy.sh --plan` at 06:14 | "No changes" with `a981d2356173` running | ✅ |
| The follow-up Terraform change (this PR, not applied) | `terraform plan` from the branch with the running tags | 1 to change: the worker loses `GITHUB_APP_OWN_INSTALLATION_ID`; nothing else. It applies with the next deploy | 🚧 planned, not applied |

### What an agent can no longer smoke-test

Until `ba6e67f` every release check added a public repository by URL with a throwaway account, watched it sync and searched it over MCP. D25 removed that path on purpose, and nothing replaces it for an agent:

- A GitHub library needs a person to authorize on GitHub; an agent cannot, and must not use the owner's session or mint a token for the owner's installation.
- Jira, Confluence, Notion and Linear need a token of a real vendor account; Shoko has none for testing.
- `e2e:live` still stops at its indexing step ("Verify a deploy").

So after this deploy the following ran on the new code only in CI and locally, **not in production**: the worker reading GitHub through an installation token, a sync (full or delta), embedding, the index write, and `search`, `grep`, `glob` and `read` returning content. What did run in production: everything up to the redirect to GitHub, and MCP up to an empty `list_libraries`. The first production sync on the new worker is the owner's library, due 2026-11-24 03:46:53 UTC; check then that its run ended `succeeded` and the library is still `ready` (`sync_runs`, read-only).

**✅ Built on 2026-11-23 06:53 UTC, with other names than proposed here: see "Production smoke test".** The proposal as written: a standing smoke-test organization. Once, a person: create a Shoko account on an address Shoko controls (for example `smoke@stillshoko.com`), and in it add one library through the GitHub tile from the installation on `stillshoko` (184861636, one small public repository, already there); create an agent with a key; put the account's password and the agent key in Secret Manager (`smoke-account-password`, `smoke-agent-key`, mounted nowhere). Each release, the release agent signs in as that account, presses "Sync now" on that library, waits for "sync succeeded" in the worker log, and runs `list_libraries`, `search`, `grep` and `read` with the stored key. It costs nothing (a free-plan organization, a few hundred KB). The owner's walk of the GitHub flow below can be done in that account, which creates it in the same sitting. It would not cover adding a library (the authorization on GitHub stays a person's step); if that must be automated too, it needs a GitHub test user and a decision.

What differs from the brief: `infra/deploy.sh <sha> --plan` ignores the commit and plans against the tags that are running (the drift check), so the plan for the new commit was read from `terraform plan` with the new tags before `--yes`, and again from the script's own plan output. Migration 0014 had nothing to convert. Nothing else differed.

## Verified on 2026-11-23 UTC (Voyage cap, Stripe live, first library through the GitHub App; deploys `36b76fca1a06` and `ba6e67f7dda3`)

2026-11-23 03:30 to 04:02 UTC (the evening of 2026-11-22 for the owner). **NOT COMPLETE**: ❌ no real payment was made (only the owner can), ❌ the live Stripe key cannot cancel a subscription without a person's approval, ❌ the worker refuses Shoko's own GitHub installation (a defect in the check), 🚧 one throwaway trial subscription is left in live Stripe and ends by itself on 2026-11-30. Everything else below passed. The owner's account, organization and library were only read (read-only database session, counts and statuses; no repository name, content or address was read or printed). Throwaway account `delivered+ops0623@resend.dev` (verified with its real email link, fetched through Resend's API), deleted afterwards through Settings; production is back to 1 user, 1 organization and 1 library, all the owner's.

### The owner's first library ("it says Syncing")

It was not stuck: it was embedding under the Voyage cap, and finished 45 seconds after the cap was removed.

| Check | How | Result | Status |
|---|---|---|---|
| Authorization and callback | `github_link_flows` (read-only) | flow created 03:16:49, used 03:16:54 with a result and a GitHub login, PKCE verifier cleared: the callback succeeded. A second flow (03:22:22) was never used and expired; a third (03:24:42, hint 184861636, used with a result) is the owner coming back from installing the app on `stillshoko`. The callback's request line is not in the logs by design (the exclusion drops URLs carrying a credential) | ✅ |
| Installation row | `github_installations` | one row: `streetrace-ai`, id 184848169, Organization, linked and verified 03:21:47, not suspended, not removed | ✅ |
| Library | `libraries` | one row, `github`, installation 184848169 with a repository id, no stored credential, `voyage-4-lite`, daily | ✅ |
| Installation token | inferred | a `github` library with an installation id is read only with a token the worker mints per slice, and 761 documents were fetched; the worker logs no line of its own for minting, and no token was minted by an agent for this installation | 🚧 inferred, not observed |
| Sync under the cap | `sync_runs`, `documents`, worker log (revision `worker-00016`) | run `initial`/`full` started 03:21:48; 7 slices of about 3 to 4 minutes, six handed off as `budget`, the seventh as `rate_limited`; by 03:45:08: **63 documents, 436,600 bytes in 23 min 20 s = 18.7 KB a minute**; 0 deferred, 0 failures, no error | ✅ slow, as expected under 10K tokens a minute |
| Sync without the cap | the same run, slice 8 on `worker-00017` (`36b76fc`) | started 03:46:08, "sync succeeded" 03:46:53: **698 documents, 7,342,713 bytes in 45 s = about 9.8 MB a minute (about 500 times faster)** | ✅ |
| Final state | `libraries`, `sync_runs` | `ready`; 770 seen, 761 added, 9 skipped; 7,779,313 bytes, 5,431 chunks; `last_error` empty; next sync 2026-11-24 03:46:53 UTC | ✅ |
| Rate-limit stalls, errors | worker log, `severity>=WARNING` from 03:10 | none for this run: no 429 from GitHub, no ERROR; the only stall was the Voyage pacing | ✅ |
| The deploy during the sync | worker log | slice 7 was in flight at the 03:42:27 rollout; it finished on the old revision at 03:45:08 and slice 8 ran on the new one | ✅ |

### Voyage cap removed (owner action 11)

| Check | How | Result | Status |
|---|---|---|---|
| The account's limits went up | the production key from Secret Manager (never printed), 03:31 UTC: 8 one-input requests in about a second, then three requests of 29,980 tokens each (Voyage's count) within the same minute | 11 of 11 answered 200, about 90,000 tokens in the minute; the free tier refuses past 3 requests and 10,000 tokens a minute. Voyage's rate-limit page (https://docs.voyageai.com/docs/rate-limits, read 2026-11-23): tier 1 "Payment method added", `voyage-4-lite` 16M tokens and 2,000 requests a minute | ✅ |
| Plan (`36b76fc`) | `infra/deploy.sh --plan` | the worker loses `VOYAGE_REQUESTS_PER_MINUTE` and `VOYAGE_TOKENS_PER_MINUTE`; nothing else | ✅ |
| CI, deploy | PR #28, four checks green on `36b76fc`; `infra/deploy.sh 36b76fca1a06 --yes` | revisions `web-00017`, `mcp-00018`, `worker-00017` at 03:42:26; health 200 on both public URLs; the worker's env has neither variable | ✅ |
| A mid-sized public repository | `sindresorhus/ky` (113 documents, 1,204,271 bytes) added by the throwaway account at 03:46:22 | queued behind the owner's run (the free queue runs one sync at a time); "full sync" 03:46:53, "sync succeeded" 03:47:01: **8.4 s, one slice, 940 chunks, about 8.6 MB a minute**. On 2026-11-22 the same repository indexed nothing in 7 minutes, and prose repositories managed about 13 KB a minute after the fixes: 1.2 MB would have taken about 90 minutes | ✅ |
| Search on it | the throwaway agent's `shk_` key over JSON-RPC | `list_libraries` ready, 113 documents; semantic `search` "how do I retry failed requests" top hit `test/retry-options.ts:235-279` (0.45 s, a query embedding with no 429); `grep retry` 3 lines in `readme.md` | ✅ |
| Price | https://docs.voyageai.com/docs/pricing, read 2026-11-23 | unchanged: `voyage-4-lite` "$0.02" per million tokens, "The first 200 million tokens" free; past them the card is charged (kb/spend.md, kb/unit-economics.md) | ✅ |

### Stripe live (owner actions 6 and 12)

| Check | How | Result | Status |
|---|---|---|---|
| Keys present | names in the repo `.env`, Secret Manager | `.env`: `STRIPE_SK_LIVE` (a restricted live key, `rk_live_`), `STRIPE_SK` and `STRIPE_PK` (test mode). No live publishable key and none is needed: Checkout and the portal are redirects, and no service declares `STRIPE_PUBLISHABLE_KEY`. Secret Manager had both Stripe containers empty before this check | ✅ |
| Account activated | `GET /v1/account` with the live key | `acct_1UeVfwDerdL0GpAc`, US, `charges_enabled`, `payouts_enabled` and `details_submitted` all true; no requirement due, past due or pending; `card_payments` and `transfers` active; statement descriptor set; business URL `https://stillshoko.com` | ✅ |
| Live objects before | `GET` products, prices, meters, webhook endpoints, portal configurations, customers | none of any kind: setup had never run in live mode | ✅ |
| Setup script | `STRIPE_SECRET_KEY=<live key from .env> pnpm stripe:setup --base-url https://stillshoko.com --secret-file <scratch, mode 600> --live`, 03:33 UTC | created products `shoko_index` and `shoko_minimum`, meter `mtr_61VoByJXmxz6Isvd841DerdL0GpAcO7M` (`shoko_gb_days`), minimum price `price_1Ueo0xDerdL0GpAc8v7fIjTR` (`shoko_minimum_monthly_v1`), usage price `price_1Ueo0xDerdL0GpAc7tvXXrvQ` (`shoko_weighted_gb_days_v2`), portal configuration `bpc_1Ueo0xDerdL0GpAcsrSuXi4d`, webhook endpoint `we_1Ueo0xDerdL0GpAcCN6rhpsQ` for `https://stillshoko.com/api/stripe/webhook` (API version `2026-10-28.endive`, the eight handled events, enabled). Only ids were printed | ✅ |
| Secrets | `gcloud secrets versions add … --data-file=-` from the `.env` line and the secret file; SHA-256 of the stored key against `.env`; prefix and length of the webhook secret | one enabled version each; the key is byte-identical to `.env`; the webhook secret starts `whsec_` (38 characters); nothing printed; the secret file deleted | ✅ |
| Plan (`ba6e67f`) | `infra/deploy.sh --plan` | three accessor bindings (key for `web-runtime` and `worker-runtime`, webhook secret for `web-runtime`), three services updated (`secret-generation` 2 to 3; web: two secret env and the two ids; worker: the key and `GITHUB_APP_OWN_INSTALLATION_ID`); nothing destroyed | ✅ |
| CI, deploy | four checks green on `ba6e67f`; `infra/deploy.sh ba6e67f7dda3 --yes` | revisions `web-00018`, `mcp-00019`, `worker-00018` at 03:56:03; health 200; env names as planned (mcp has no Stripe value); readers as planned; drift check "No changes" at 04:01 | ✅ |
| Pricing page | `curl https://stillshoko.com/pricing` before and after | before: "Paid plans cannot be purchased yet. Checkout is not available."; after: that note is gone, the rates and "Paid plans have a $5 monthly minimum" remain (the page has no Upgrade button of its own; upgrading is in Billing) | ✅ |
| Billing page | Chromium, the throwaway owner | before: "Paid plans are not available yet. Everyone is on the free plan for now."; after: plan Free and an **Upgrade** button; after the first Checkout attempt also **Manage billing** | ✅ |
| Checkout session | click Upgrade; `GET /v1/checkout/sessions` with its line items | redirect to `checkout.stripe.com/c/pay/cs_live_…`; the page: "Noor River Ventures", "Subscribe to Shoko monthly minimum and 1 more", "**$5.00 due today**", "Then starting at $5.00 per month", the minimum line $5.00, the usage line "Price varies", "Total due today $5.00", "Payment mode: Live mode". The session: `livemode` true, `mode` subscription, `amount_total` 500 usd, two lines (the minimum price ×1 = 500, the usage price = 0), a customer with `organization_id` in its metadata, `automatic_tax` off, success URL on `https://stillshoko.com/app/billing`. No card was entered; the session was then expired through the API (`expired`) | ✅ |
| Cancel return | `/app/billing?checkout=cancelled` | "Checkout cancelled. Nothing changed."; plan still Free | ✅ |
| Customer portal | click Manage billing | `billing.stripe.com`: "No payment method", the throwaway's name and address, "No invoice history" | ✅ |
| Webhook refuses unsigned | `curl -X POST` without a signature, with a wrong one; `GET` | 400 `missing_signature`; 400 `invalid_signature` (logged as a warning); 405 | ✅ |
| Webhook receives a real event | a live customer with no organization and a subscription to the minimum price on a 7-day trial (no payment method, $0, set to cancel at the trial's end if none is added), created through the API at 03:57:54 because none of the eight handled events can happen without a payment otherwise | Stripe delivered `customer.subscription.created` and `invoice.paid` (a $0 invoice) to the live endpoint; web verified both signatures and recorded them (`stripe_events`: two rows, outcome `unknown_organization`, no organization; log "stripe event" at 03:57:55 and :56); both events show `pending_webhooks` 0 in Stripe. Handling also read the subscription back from Stripe (`subscriptions.retrieve`) with the mounted key | ✅ |
| Key permissions seen working | the calls above, plus one meter event of value 0 for that throwaway customer | `customers.create`, `checkout.sessions.create`, `billing_portal.sessions.create`, `prices.list`, `subscriptions.retrieve`, `invoices.list`, `billing.meter_events.create` (the worker's daily call) all accepted | ✅ |
| Cancelling a subscription | `DELETE /v1/subscriptions/<the trial>` | **refused**: "This action requires human approval before it can be completed." Stripe created an approval request (rule "Subscription canceled", requested by the key named `local-lightview`, expires 2026-11-24 03:58 UTC). No way around the rule was tried. In Shoko this is the call behind deleting a paying organization and cancelling a duplicate subscription ("Known issues") | ❌ |
| Worker tick with Stripe | worker log | the 04:00 tick reports `usageReport: {reported: 0, failed: 0, empty: 0}` (it was `null` without the key); nothing to report yet | ✅ |
| Free plan still works | the throwaway account after the deploy | a public library added and synced to Ready (13 documents, 3 s), the five tools listed, `list_libraries`, `search` and `grep` answered, an invalid key got 401; Billing shows the free allowance (1.2 MB of 100 MB, 1 of 3) | ✅ |
| A real payment, "You are on the paid plan", the next day's usage on the meter, a renewal, a failed payment | — | **not done**: needs the owner's card (owner-actions.md, "Stripe go-live", step 6) | ❌ |
| Dashboard-only settings | — | **not verifiable through the API**: the failed-payment retry schedule (must end within 14 days, then cancel), Stripe's customer emails. Seen through the API: the default payment method configuration has card, Klarna, Cash App, Link, Amazon Pay and others on (the runbook recommends card only); Stripe Tax is `active` with no registration, and Shoko's `stripe_automatic_tax` stays `false` | 🚧 |
| Logs | `gcloud logging read 'severity>=ERROR'` from 03:40 UTC | **0 ERROR**. Warnings: the webhook probes (400, 400, 405), "stripe subscription for no known organization" twice (the trial above), one 401 on `/mcp` (the invalid key), the `github-own-installation` alert | ✅ |

**Left in live Stripe on purpose or by necessity:** the products, meter, prices, portal configuration and webhook endpoint (they are the setup). One customer named "Shoko ops webhook check (no organization)" with a `trialing` subscription, a paid $0 invoice and one meter event of 0: the subscription could not be cancelled (the approval rule); it has no payment method and `trial_settings.end_behavior.missing_payment_method = cancel`, so it ends by itself at 2026-11-30 03:57:54 UTC without charging anyone. The owner can end it sooner by approving the pending request or cancelling it in the Dashboard, and then delete the customer. The throwaway organization's customer was deleted and its Checkout session expired.

### Shoko's own GitHub installation (owner action 10)

| Check | How | Result | Status |
|---|---|---|---|
| The installation | App JWT: `GET /app/installations`; a token for 184861636 (revoked right after), `GET /installation/repositories` | `stillshoko`, id 184861636, created 03:24:41 UTC, Organization, selected repositories: 1, public; contents read, metadata read; 5,000 requests an hour | ✅ |
| The worker uses it | a public library after `ba6e67f` (`sindresorhus/escape-string-regexp`); worker log | synced (13 documents) **unauthenticated**: alert `github-own-installation`, "Shoko's own installation covers unlisted non-public repositories; select only public ones". Cause: the check expects `repositories` in GitHub's token response, which is absent for a token not narrowed to repositories (response keys: `token`, `expires_at`, `permissions`, `repository_selection`). A defect in `packages/connectors/src/github-app.ts`, not in the installation ("GitHub App" above) | ❌ |

Also seen: at 03:17:32 to 03:17:40 UTC one client requested about 60 public paths with a trailing backslash (`/pricing%5C`, `/docs/tools.md%5C` and so on), all 404; no effect. `/favicon.ico` answers 404.

## Verified on 2026-11-23 UTC (GitHub App, deploys `4f1ef561bc37` and `f18d2b5385a6`)

2026-11-23 02:36 to 03:00 UTC (the evening of 2026-11-22 in the owner's time zone). **NOT COMPLETE**: everything an agent can do without a GitHub login passed; the person's authorization on GitHub, a linked installation, a private-repository sync and the worker minting an installation token were not exercised, and Shoko's own installation does not exist. Throwaway account `delivered+ghapp-…@resend.dev` (marked verified in the database, as `e2e:live` does), deleted afterwards through Settings; production is back to 0 users, 0 organizations, 0 libraries, 0 link flows.

| Check | How | Result | Status |
|---|---|---|---|
| Plan 1 (`4f1ef56`) | `infra/deploy.sh <sha> --plan` | 3 secret containers to add, `github-token` to destroy (no versions: listed first), web and worker env, the logging exclusion's filter; nothing else | ✅ |
| Migration | migrate job `migrate-mtk65` (02:42); `select count(*) from drizzle.__drizzle_migrations` | 14 rows; newest `created_at` equals `0013`'s journal `when` (later than `0012`'s); tables `github_installations`, `github_link_flows` exist | ✅ |
| Secrets | `gcloud secrets versions add … --data-file=<file>`; SHA-256 of each stored version against its file | one enabled version each, identical to the files; nothing printed | ✅ |
| Plan 2 (`f18d2b5`) | `--plan` | 3 accessor bindings to add (client secret and webhook secret for `web-runtime`, private key for `worker-runtime`), 3 services updated (two secret env on web, one on worker, `secret-generation` 1 to 2); nothing destroyed | ✅ |
| Who holds what | `gcloud run services describe` env names | web: `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_WEBHOOK_SECRET`, slug, client id, **no private key**; worker: `GITHUB_APP_PRIVATE_KEY`, app id, client id, no `GITHUB_APP_OWN_INSTALLATION_ID`; mcp: none | ✅ |
| Drift | `infra/deploy.sh --plan` at 02:58 | "No changes" | ✅ |
| Legal pages | `curl` of `/privacy`, `/terms`, `/security`, `/data-processing`, `/subprocessors` and their `.md` | each says Shoko has opted out of Voyage's training (and, except terms, that opted-out content is deleted after processing); no "unless the customer opts out", no "not yet completed", no `TODO`; terms still name the State of Washington | ✅ |
| The owner's 404 | route file on the branch; `curl` before and after | `apps/web/app/api/github/setup/route.ts` serves exactly `/api/github/setup` and treats `setup_action=install` as the start of a link; production had no such route at `e108d22`, so the missing deploy was the only cause found | ✅ |
| Setup URL, signed out | `curl` `/api/github/setup?installation_id=184848169&setup_action=install` | 307 to `/sign-in?next=/app/libraries/new?source=github` (after signing in the person lands on "Add library", GitHub source, and clicks "Choose from installed"; the setup URL itself is not resumed) | ✅ |
| Setup URL, signed in | the same URL with the test account's session, redirects not followed | 307 to `https://github.com/login/oauth/authorize` with `client_id=Iv23liJVPa8iMiyEF4xc`, `redirect_uri=https://stillshoko.com/api/github/callback`, `state` (43 characters), `code_challenge` (43 characters), `code_challenge_method=S256`, `allow_signup=false` | ✅ |
| Other entry points | same session | `/api/github/authorize`: the same authorization redirect; `/api/github/install`: 307 to `https://github.com/apps/stillshoko/installations/new`; `setup_action=request`: back to "Add library" with `github_error=requested` | ✅ |
| Add-library page | Chromium | "GitHub through the Shoko app" shows "Install the Shoko GitHub App" and "Choose from installed" (not "not set up") | ✅ |
| GitHub's authorization, callback, picker, a library through the app | — | **not done**: needs the owner's GitHub login | ❌ |
| Webhook configuration | `GET /app/hook/config` with an App JWT | URL `https://stillshoko.com/api/github/webhook`, JSON, SSL verification on, a secret set | ✅ |
| Webhook signature | `curl` unsigned and with a wrong signature; redelivery of GitHub's ping | 401 and 401 (404 before the secret was mounted); the ping of 2026-11-22 22:37 UTC had failed against the old URL `https://stillshoko.com/` ("EOF"); redelivered (`POST /app/hook/deliveries/{id}/attempts`, 202) it reached `/api/github/webhook` and answered **200** `{"result":"ignored"}`, so GitHub's secret and ours match | ✅ |
| Installation delivery | `GET /app/hook/deliveries` | **no `installation` delivery exists** for the `streetrace-ai` installation (created 02:18 UTC): the ping is the only delivery GitHub lists, so there was nothing to redeliver. Cause unknown. Nothing is lost by it (Shoko ignores `created`; links come from the person's proof), but the `deleted`, `suspend` and `installation_repositories` events are unproven until one arrives | 🚧 |
| Worker mints an installation token | — | **not verified**: the worker mints only for a linked library or the own installation, and neither exists. Shown instead: the stored key is the file's, and GitHub accepts App JWTs signed with that file (`GET /app` 200) | ❌ |
| Public library | Libraries, Add, public GitHub `sindresorhus/escape-string-regexp` | "Library added"; worker "full sync" 02:55:28, "sync succeeded" 02:55:31; `ready`, 13 documents (read unauthenticated) | ✅ |
| Five tools, API key | agent `release-bot`, its `shk_` key over JSON-RPC | `initialize` 200; `tools/list` 5 tools, all `readOnlyHint`; `list_libraries` (ready, 13 documents); `glob **` 13 paths; `grep replace\(` `index.js:9`, `:10`; `search` top hit `index.d.ts:1-16`; `read index.js` 11 lines; 0.17 to 0.55 s; an invalid key 401 | ✅ |
| Scripted connect flow | `e2e:live` | 401 challenge, PRM, AS metadata, DCR, sign-up, authorize with PKCE, consent, token (`aud` `https://mcp.stillshoko.com/mcp`), refresh rotation, `list_libraries` (two protocol versions) passed; the script's own indexing steps failed for a local reason ("Verify a deploy") | 🚧 |
| Cleanup | Settings, Delete account; database counts; worker log | signed out, "Your account is deleted"; worker "library deletion … deleted" 02:56:45; 0 users, organizations, libraries, sessions, link flows, OAuth clients | ✅ |
| Logs | `gcloud logging read 'severity>=WARNING'` from 02:35 UTC | **0 ERROR**; warnings only: the three webhook probes (404, 401, 401), two 401 on `/mcp` (the challenge and the invalid key), one 400 on the authorize endpoint from the scripted flow, and scanners' 404s on mcp (`.git/config` and the like) | ✅ |

What differs from what the owner reported: the webhook secret file holds 128 hex characters, not 64 (harmless, it matches GitHub's); both secret files are mode 644, not 600; the app is installed on `streetrace-ai`, not on `stillshoko`, so it is a customer-style installation and not Shoko's own.

## Verified on 2026-11-22 (custom domain, deploy `e108d2275068`)

On `https://stillshoko.com` and `https://mcp.stillshoko.com`, 23:00 to 23:36 UTC, by doing it: `curl` and `openssl` for the raw answers, headless Chromium (Chrome for Testing 1234 build, `playwright-core`, a fresh profile per person) wherever a browser matters, `fetch` from Node for MCP JSON-RPC, the Resend API for the email, SQL on Neon for state, Claude Code 2.1.330 as the real OAuth client. One account, `delivered+dom-…@resend.dev`, plus the e2e script's own throwaway account.

| Step | How | Observed | Status |
|---|---|---|---|
| Domain verified | `gcloud domains list-user-verified --project stillshoko` | lists `stillshoko.com` (with slipstreamai.dev, streetrace.ai) | ✅ |
| Mappings | `domain_mappings_enabled = true` (`ea5d111`); `infra/deploy.sh --plan`: 3 to add, 0 to change, 0 to destroy; `infra/deploy.sh 872f2cd --yes` (the running images; migrate job no-op) | 3 `google_cloud_run_domain_mapping` created 23:03 UTC; nothing else changed | ✅ |
| Records vs Route 53 | `terraform output domain_mapping_records` against the zone | the mappings ask for apex A `216.239.32.21`, `.34.21`, `.36.21`, `.38.21`; apex AAAA `2001:4860:4802:32::15`, `:34::15`, `:36::15`, `:38::15`; CNAME `www` and `mcp` → `ghs.googlehosted.com.` **Identical** to what the zone serves (read through Google and Cloudflare DNS-over-HTTPS; the AWS CLI session had expired, so no AWS API call was made, and port-53 answers on this network were unreliable, REFUSED or NXDOMAIN from the Route 53 servers while public resolvers answered correctly). No CAA record. **No Route 53 change made** | ✅ |
| Certificates | mapping conditions through the Cloud Run v1 domains API every 2 minutes; `openssl s_client` | `CertificateProvisioned` True for all three at 23:17 (14 minutes after creation); TLS failed with "unexpected eof" until about 23:23, then each host served its own certificate: `CN=stillshoko.com`, `CN=www.stillshoko.com`, `CN=mcp.stillshoko.com`, issuer Google Trust Services WR3, valid to 2027-02-20 23:03 UTC | ✅ |
| Production empty before the switch | SQL row counts over the 35 tables, twice (23:13, 23:23) | only `jwkss` (1) and `oauth_resources` (1, the run.app resource): no users, sessions, tokens, clients, keys or libraries, so the switch invalidated nobody | ✅ |
| Local gate | `pnpm install --frozen-lockfile`, typecheck, lint, format:check, test, build | all green: 808 tests passed, 14 skipped | ✅ |
| Switch plan and deploy | `infra/deploy.sh --plan` with the new variables: 0 to add, 2 to change (only `WEB_PUBLIC_URL` / `MCP_PUBLIC_URL` on web and mcp); `infra/deploy.sh e108d22 --yes` | web rebuilt as `e108d2275068-60f3be`; migrate job (no new migration); apply 0 added, 3 changed, 0 destroyed; health 200 on the public URLs; drift check afterwards "No changes" | ✅ |
| http → https | `curl http://<host>/x?y=1` for the apex, `www`, `mcp` | 302 to `https://` + same host, path and query, from Google's front end (domain mappings answer 302, not 301; not configurable) | ✅ |
| www → apex | `curl https://www.stillshoko.com/docs/tools?x=1`, `POST …/api/auth/oauth2/token` | 308 to `https://stillshoko.com/docs/tools?x=1`, 308 for the POST | ✅ |
| Health | `/api/health`, `/health` | 200 `{"status":"ok"}` on both public hosts | ✅ |
| OAuth documents | AS metadata, OIDC configuration, PRM (both paths), the mcp AS mirror, JWKS, `security.txt` | `issuer` `https://stillshoko.com`; every endpoint on `https://stillshoko.com/api/auth/…`; S256; PRM `resource` `https://mcp.stillshoko.com/mcp`, `authorization_servers` `["https://stillshoko.com"]`, `resource_documentation` `https://stillshoko.com/connect.md`; mirror byte-identical; one Ed25519 key; `security.txt` Canonical and Policy on the apex | ✅ |
| 401 challenge | `POST /mcp` without a token | 401 `Bearer resource_metadata="https://mcp.stillshoko.com/.well-known/oauth-protected-resource/mcp", scope="libraries:read"` | ✅ |
| Live e2e | `E2E_CLEANUP=1 pnpm --filter @shoko/mcp e2e:live` with the new URLs | all checks passed: DCR (`resources` the new URL), sign-up, authorize → consent → code, token `aud` `https://mcp.stillshoko.com/mcp`, refresh rotation, `list_libraries` over OAuth (2026-07-28 and 2025-06-18 clients), wrong-audience token 401 `invalid_token`; cleaned up | ✅ |
| Sign-up and email | browser sign-up; Resend API for the email | `POST /api/auth/sign-up/email` 200; "Verify your email for Shoko" from `Shoko <hello@stillshoko.com>`, `last_event` delivered; the link is `https://stillshoko.com/api/auth/verify-email?token=…&callbackURL=…` | ✅ |
| Verification link | opened in the sign-up's browser | landed on `https://stillshoko.com/app` signed in; cookies `__Host-shoko-sign-up` and `__Secure-better-auth.session_token`, both host-only on `stillshoko.com`, Secure, HttpOnly, SameSite=Lax | ✅ |
| CSP | Chromium, 16 public and auth pages (home, pricing, three docs pages, terms, privacy, data processing, security, subprocessors, changelog, connect, a 404, sign-in, sign-up, forgot-password) and 9 dashboard pages, plus every step above and below | **0 CSP violations**, 0 console errors; 302 scripts on the 25 pages | ✅ |
| Library | Libraries → Add, public GitHub `sindresorhus/escape-string-regexp` | "Done. Library added. The first sync is queued"; Cloud Tasks `POST /sync` 200 at 23:29:59; `ready`, 13 documents at 23:30:03 | ✅ |
| Five tools, API key | agent `domain-bot` created on Agents (the snippets show `https://mcp.stillshoko.com/mcp`), its `shk_` key over JSON-RPC | `tools/list` 5 tools, all `readOnlyHint`; `list_libraries` (ready, 13 documents); `glob **` 13 paths; `grep replace\(` `index.js:9`, `:10`; `search` top hit `index.d.ts:1-16`; `read index.js` 11 lines; 0.21 to 0.45 s warm (`tools/list` 1.2 s first) | ✅ |
| Same key on the old MCP URL | the key against `https://mcp-671821410117.us-central1.run.app/mcp` | 308 to `https://mcp.stillshoko.com/mcp`, no token check | ✅ |
| Claude Code OAuth | `claude mcp add --transport http shoko-dom https://mcp.stillshoko.com/mcp`, `claude mcp login --no-browser` in a pty, consent in Chromium | the authorize URL on `stillshoko.com` with `resource=https://mcp.stillshoko.com/mcp`, PKCE S256, `libraries:read offline_access`, CIMD client `https://claude.ai/oauth/claude-code-client-metadata`; consent page "Allow Claude Code from claude.ai to search your libraries?"; the redirect carried `iss=https://stillshoko.com`; "Authenticated with shoko-dom"; `claude mcp get` ✔ Connected | ✅ |
| `claude -p` search | one run, only `mcp__shoko-dom`, `--max-budget-usd 1` | correct: the hyphen is escaped at `escape-string-regexp:index.js:10`, citing `:9` and `:7` too; 4 turns, 8 s | ✅ |
| Disconnect | Connect page, Disconnect | `claude mcp get` "Needs authentication"; no consent and no refresh token left in the database; the server entry removed afterwards | ✅ |
| Canonical, sitemap, robots, llms.txt | `curl` | canonical and `og:url` on `https://stillshoko.com/…` (home, pricing, docs, terms, connect); robots `Sitemap: https://stillshoko.com/sitemap.xml`; sitemap 26 URLs, all on the apex; llms.txt 24 apex links and the MCP URL; `connect.md` only the two public hosts; no `run.app` or `localhost` in any of nine pages and documents | ✅ |
| Legal pages | `/terms`, `/privacy`, `/data-processing` and their `.md` | the entity, its address and (terms) the governing-law paragraph; no draft notice, no footer marker, no placeholder. `/subprocessors` still carries its `[TODO owner]` note (Voyage and Resend regions, owner action 8) | ✅ |
| IPv6 | this machine has no IPv6 route; external probe ready.chair6.net | AAAA records for the apex pass; "The site accepted a connection on port 80 over IPv6". **HTTPS over IPv6 was not tested end to end** | 🚧 Partial |
| Old run.app URLs | `curl` | web (both run.app hosts): `/`, `/sign-in?next=/app`, `/.well-known/oauth-authorization-server` 308 to the apex, `/api/health` 200; mcp (both hosts): `/`, `POST /mcp` with a Bearer token, the PRM 308 to `mcp.stillshoko.com`, `/health` 200; worker 404 | ✅ |
| Worker reachable | Cloud Logging, worker request lines after the switch | Scheduler `POST /internal/tick` 200 at 23:25:09 and 23:30:16; Tasks `POST /sync` 200 at 23:29:59 | ✅ |
| Logs | `gcloud logging read` over every log of the project from 23:23 UTC, 1,039 entries, scanned by pattern | 0 ERROR, 0 5xx; warnings only 404 (29: run.app and 404 probes), 401 (5), 400 (2); no email address outside Cloud Audit Logs, no `token=`, JWT, `shk_` key, bearer value, `code=` or connection string | ✅ |
| Stale resource row | `delete from oauth_resources where identifier = 'https://mcp-671821410117.us-central1.run.app/mcp'` | 1 row deleted; the only row left is `https://mcp.stillshoko.com/mcp` | ✅ |
| Cleanup | the account deleted itself in Settings ("Domain Check is deleted, with its libraries…" → `/sign-in?deleted=1` "Your account is deleted"; its key 401 at once); then SQL for 9 counters, 7 rate-limit rows and the Claude Code client row | remaining in production at 23:35: `jwkss` (1) and `oauth_resources` (1, the new resource); the other 33 tables empty; turbopuffer lists no `lib_` namespace; both queues empty; Claude Code's local server entry removed | ✅ |

## Verified on 2026-11-22 (third security review, deploy `81859e5e311f`)

On the run.app URLs, by doing it, 18:24 to 19:30 UTC, on `81859e5` and then on the two fixes it led to (`2a38e83` at 19:06, `872f2cd` at 19:27): headless Chromium (Chrome for Testing 1234 build, a fresh profile per person) driven by `playwright-core` wherever a browser matters, `fetch` from Node for the raw auth answers and MCP JSON-RPC, the Resend API for the emails, SQL on Neon for state and counters, the turbopuffer API for namespaces, Claude Code 2.1.330 as the real client. Every account used a `delivered+v3-…@resend.dev` address. Traffic stayed modest: about 35 sign-ups in all, never more than three within 10 s from this machine.

**Test interventions, so the numbers read right.** Shoko allows 5 sign-ups an hour per network, and every check ran from one machine, so the harness deleted the `signup-ip:<network>` counter row between groups of sign-ups (logged each time; never during the per-network check itself). Better Auth's own per-IP limiter on `/sign-up/email` and `/sign-in/email` answers 429 `{message}` to a fourth request within 10 s of the previous one, and every request restarts the window. Checks spaced 4 s apart therefore hit it twice (one squatter sign-in and the fresh-address sign-up probe); both were re-run with 11 s spacing and passed. Both 429s were address-independent.

| Step | How | Observed | Timing |
|---|---|---|---|
| Local gate | `git merge --no-ff origin/build/security-fixes-5` (PR #22) into `build/launch` → `81859e5`; `pnpm install --frozen-lockfile`, typecheck, lint, format:check, test, build, the three Docker images from `git archive`; `E2E_PASS=fake scripts/e2e-local.sh` on a new database `shoko_e2e_launch` (not the shared `shoko`) | all green: 802 tests passed, 14 skipped; three images built; e2e 26 of 26 steps, the fresh database at 13 migrations; CI on PR #16 green (typecheck/lint/test/build and the three image jobs); PR #22 shows merged | tests 145 s |
| Pre-launch SQL | the read-only query in launch-checklist.md, plus counts | 0 rows; 0 users; only `jwkss` (1) and `oauth_resources` (1) held rows; 10 migration rows | |
| Plan | `infra/deploy.sh --plan` (running tags: "No changes"), then `terraform plan` with the new tags | 0 to add, 4 to change, 0 to destroy: the three service images `cb96f5d3ac0a` → `81859e5e311f` (web `-d28833`, the run.app URLs) and the migrate job's worker image. Nothing else (the only `infra/` change since `cb96f5d` is a comment in `logging.tf`) | |
| Deploy | `infra/deploy.sh 81859e5e311f --yes` | images built (cache) and pushed; migrate job `migrate-ltdfz` succeeded; apply 0 added, 3 changed, 0 destroyed; health 200; drift check afterwards "No changes" | 118 s |
| Migrations | `drizzle.__drizzle_migrations`; `to_regclass` and `information_schema` | 13 rows; the three new rows carry the journal `when` of 0010 (1795363328273), 0011 (1795366675924) and 0012 (1795366676924), later than 0009's (1795354343116), so none was skipped; `mcp_tool_days`, `sign_up_proofs`, `users.signup_source`, `subscriptions.credit_history_since` all exist; 35 tables in `public` | migrate job about 45 s |
| 3a standing checks | `curl` | web `/api/health`, mcp `/health` 200; AS metadata, OIDC configuration, `security.txt`, JWKS (one Ed25519 key), PRM (both paths) 200 JSON, mcp AS mirror byte-identical, issuer the web run.app URL, S256, revocation accepts `none`; `POST /mcp` without token 401 with `resource_metadata` and `scope`; `GET` and `DELETE /mcp` 405 `Allow: POST`; worker 404 from Google's front end; home, pricing, docs, terms, privacy, security, subprocessors, changelog, connect, sign-up, sign-in, forgot-password 200; `/docs` 308; `/connect.md`, `/docs/tools.md` markdown, `/llms.txt` text; unknown path 404; canonical and `og:url` on the run.app host, no `localhost`; llms.txt, sitemap and connect.md link only the two run.app hosts | warm 0.11 to 0.56 s |
| 3a headers and CSP | `curl -D -`; Chromium on 20 public and auth pages (including `/?ref=…`, reset-password, choose-password, accept-invitation, a 404) and 10 dashboard pages (plus pricing again) | nonce CSP with `strict-dynamic`, fresh nonce per request, HSTS, nosniff, DENY, referrer and permissions policies; mcp `default-src 'none'` also on 401; HTML `no-store`, static assets `immutable`. **0 CSP violations** over every browser step of the evening (each script logged its count: 0). 362 scripts on the 31 pages; the only two without a nonce are chunks a nonced script inserts on the 404 page, which `strict-dynamic` allows | |
| 3b sign-up cookie | browser sign-up | 200, "Check your email … Open it in this browser"; cookie `__Host-shoko-sign-up`: HttpOnly, Secure, SameSite=Lax, Path=/, host-only (no Domain), 7 days; no session cookie | |
| 3b same browser | the emailed link opened in the sign-up's browser | "Verify your email for Shoko" from Resend; landed on `/app` signed in; `email_verified` true; 1 session | 2 s |
| 3b other browser | the link opened in a fresh browser | `/api/auth/verify-email?token=…` 302 → `/choose-password?token=…&next=/app` 200, both `Referrer-Policy: no-referrer`; "One more step on this device"; after the GET: still unverified, 0 sessions, `verifications` rows 0 → 0, password hash unchanged (the GET created nothing). Saving a new password: "Your address is verified. Your password is set and you are signed in on this device. Continue" → `/app`; verified, 1 session; the sign-up's password then 401, the chosen one 200 | |
| 3b unverified sign-in | the right password of an unverified account, then a wrong one | both 401 `INVALID_EMAIL_OR_PASSWORD`; the page "Wrong email or password. Just created your account? Open the link in the verification email first. Send it again"; "Send it again" showed "If an account for this address is waiting for verification, we sent a new link" and Resend delivered a new verification email | |
| 3b reset | `/forgot-password`, the emailed link, a new password | "If an account exists for that address …"; "Reset your Shoko password"; `/reset-password?token=…` with `no-referrer`; "Password changed. You are signed out everywhere. Connected agents stay connected"; old password 401, new 200; the link again "This link is not valid or was already used" | |
| 3c attacker first, owner after | per scenario a new address: the attacker signs up in browser A, the owner in browser O (same user id: re-claimed in place, new password hash); the owner clicks inbox email 1 (the attacker's) in one run and email 2 (their own) in the other, then the other email | both runs: the click landed on `/app` signed in, the second click too; verified; the attacker's password 401, the owner's 200 | |
| 3c attacker re-signs up after the owner | attacker, owner, attacker again (4 s apart); the owner clicks every email in the inbox in their browser | the third sign-up 200 (re-claim; its email not sent, the address's per-network share of 2 was used); two emails in the inbox; each click led to `/choose-password` (the proof now belonged to the attacker's browser); the owner chose a password and was signed in; verified; the attacker's first and latest passwords 401, the owner's sign-up password 401, the chosen one 200 | |
| 3c identical answers | `fetch` without cookies, a fresh, a pending and a verified address, 11 s apart | sign-up: all three 200, keys `token,user`, Set-Cookie `__Host-shoko-sign-up` only, 1,114 to 1,171 ms (floor 1 s); sign-in (wrong password): all 401 `code,message` `INVALID_EMAIL_OR_PASSWORD`, no cookie, 349 to 361 ms; resend: all 200 `status`, no cookie, 722 to 894 ms; reset: all 200 `message,status`, no cookie, 313 to 399 ms. The 1 s floor is a sign-up rule; the other three have none and showed no state-dependent gap | |
| 3d foreign Origin | sign-up for a pending address with `Origin: https://evil.example`, no cookie | 403 `INVALID_ORIGIN`; counters unchanged (diff of every row); the pending account's name and hash unchanged (no re-claim); no email | |
| 3d resend with another session | signed in as a verified account, resend for a pending address carrying that session | 400 `EMAIL_MISMATCH`; counters unchanged; no email | |
| 3d KELVIN SIGN | the pending address with U+212A in place of `k`, on sign-up, resend and reset | 400 `VALIDATION_ERROR`, 400 `INVALID_EMAIL`, 400 `INVALID_EMAIL`; counters unchanged; users 9 → 9; no email | |
| 3d 300-character address | sign-up, resend, reset, sign-in | all 400 `INVALID_EMAIL`; counters unchanged; no account longer than 254 characters; no email to it in Resend | |
| 3d per-network limit | counter reset, then 6 sign-ups 11 s apart | 200 × 5, then 429 `TOO_MANY_SIGNUPS`; `signup-ip:<network>` = 5 | |
| 3e sign-up source | `/?ref=test_source`, then `/sign-up` in the same browser | `users.signup_source` = `test_source` (the outsider, without `ref`: null) | |
| 3e activation, API key | `tools/list` and 8 tool calls with the `prod-bot` key (one more `list_libraries` earlier), one call to an unknown library | `mcp_tool_days` for the organization: `glob/agent=1`, `grep/agent=2`, `list_libraries/agent=2`, `read/agent=1`, `search/agent=3`, exactly the successful calls; the unknown-library error not counted (the harness's first assertion forgot the earlier `list_libraries`; the counts are right) | read 5 s after |
| 3e activation, OAuth | DCR client, PKCE, `resource`; `list_libraries`, `search` with the query `unique-query-text-zebra-quokka`, `grep x2d` | `grep/user=1`, `list_libraries/user=1`, `search/user=1`; columns `organization_id, day, tool, principal_type, calls, first_call_at, last_call_at`; neither query string anywhere in the rows | |
| 3f shared free identity | owner (`delivered+v3-owner-…`) adds esr, outsider (`delivered+v3-outsider-…`) adds ydkjs | one counter row `library-creates:2026-11-22:id:<HMAC>` for both, 0 → 1 → 2: plus-addresses of one inbox share the daily creation count | |
| 3f remove member | member made admin; created agent `member-bot` and 2 keys; the owner removes them | dialog: "Remove Member Three? … They created 2 active API keys for this organization's agents. Keys keep working after they leave unless you revoke them. Also revoke these keys" (checked by default); after Remove: the key 200 → 401 "The API key is invalid, revoked or expired", 0 active `member-bot` keys, membership gone, audit `api_key.revoke` × 2 | at once |
| 3g every tool with the key | JSON-RPC | `tools/list` 5 tools, all `readOnlyHint`; `list_libraries` esr; `glob **` 13 paths; `grep replace\(` `index.js:9`, `:10`; keyword, semantic and hybrid search with the expected top hits (`test.js`, `index.js:1-11`, `readme.md`); `read index.js` 11 lines; `grep ^(a\|aa)+$` no match; unknown library "Library not found or not accessible"; answers fenced in `<document-text id="…">` | 0.18 to 0.47 s |
| 3g member without a grant | invited (Members page), accepted ("Join Owner Three … Accept"), OAuth token for the owner's organization | token `org` = the owner's; `list_libraries` empty; esr by name and by id "Library not found or not accessible"; search "You cannot read any library yet" | |
| 3g other organization | the outsider, OAuth in its own organization | `list_libraries` shows only ydkjs; esr by name and by id "Library not found or not accessible" | |
| 3g Claude Code | `claude mcp add --transport http shoko-prod <mcp>/mcp`, `claude mcp login --no-browser` under `script`, consent in Chromium as the owner, one `claude -p` with only `mcp__shoko-prod`, `--max-budget-usd 1` | CIMD client `https://claude.ai/oauth/claude-code-client-metadata` ("Claude Code"), PKCE S256, `resource`, `libraries:read offline_access`, `prompt=consent`; Connected; the answer was correct and cited `esr:index.js:9`, `:10` and `:6-7` | 15 s, 3 turns, $0.57 |
| 3g disconnect | Connect page, Disconnect on Claude Code | Claude Code's consent gone, no live refresh token; the other three consents untouched; `claude mcp get` "Needs authentication"; entry removed afterwards | immediate |
| 3i billing off | Billing (owner) and pricing (anonymous) | Billing "Paid plans are not available yet." and the per-person allowance sentence; no Upgrade button; pricing "Paid plans cannot be purchased yet" | |
| 3e activation under CPU throttling | the `prod-bot` key, `list_libraries` 8 times 45 s apart on the warm instance; then 3 times 60 s apart starting on the first request to a new revision (`2a38e83`, a new instance whose pool had not connected); the row read 1 s and 10 s after each call, 2 minutes after the last, and once more after a `/health` request | 8 of 8 and 3 of 3: each call was in the row 1 s after its answer (the first call on the new instance took 1.6 s); 2 minutes later still 8 and 3; no undercount. The write is started before the response is sent and finishes within the request in practice; not proved for an instance that is shut down right after a response | |
| 3f grep fairness | the outsider's organization (OAuth) sends two greps `[^\x01\x02]{1,1000}[\x01\x02]$\|\.$` with `limit` 500 over ydkjs (19 documents, 164 KB indexed then) at once; 150 ms later the owner's organization (API key) greps `replace\(` in esr; three rounds | the normal grep answered every time, correct (`index.js:9`, `:10`), in 0.50, 0.50 and 0.53 s (alone, warm: 0.22 to 0.25 s; first 0.63 s); the slow ones 3.2 to 3.6 s each, 416 to 462 matching lines, no error. Before F3 the same kind of normal grep waited for the whole slow job (1.6 s on `0863cc6`) | |
| 3g delete an organization | the outsider deletes its organization (ydkjs still syncing) from Settings | lands on `/app`; its OAuth token 401 "The user is no longer a member of the organization" at once; ydkjs row and namespace gone at +74.8 s (the slice held its lease; `/internal/delete-library` 409 until it stopped, as before) | access at once; index 75 s |
| 3g delete accounts | the outsider (no organization left: `/no-organization` offers "Delete your account"), the member (removed from the owner's organization: "Choose an organization", Open, Settings), the owner (organization with esr and the agent) | each to `/sign-in?deleted=1` with "Your account is deleted…"; sign-in 401; user rows gone; the owner's Settings said "Owner Three is deleted, with its libraries and their search indexes (within minutes), because you are its only member"; the `prod-bot` key 401 at +1.1 s; esr's row and namespace gone at +4.8 s; organization row gone | |
| 3h logs | `gcloud logging read` over every log of the project, 18:24 to 19:29 UTC, 3,558 entries, scanned by pattern | 0 5xx. Better Auth's "Sign-up attempt for existing email" appears 8 times, always as `[email]`, never with an address; 0 entries contain `token=` (the exclusion covered `/api/auth/verify-email?token=`, `/choose-password?token=` and `/reset-password?token=`); no JWT, `shk_` key, bearer value, connection string, vendor key, invitation URL, test password or query text; email addresses only in Cloud Audit Logs (the owner's account). **15 ERROR entries, all on the old revisions, all from two defects found here and fixed** (next rows); 0 on `web-00013` (`872f2cd`). Warnings: the expected 400, 401, 403, 404, 405, 409, 429, "Invalid password", "User not found", "document deferred by embedding rate limit" | |
| Found: Origin refusal at ERROR | 3d's foreign-Origin sign-up | Better Auth's origin check logged "Invalid origin: https://evil.example" at ERROR (`web-00011`), so anyone could write error-level lines. **Fixed in `2a38e83`**: the logger bridge sends Better Auth's origin, callback and redirect URL refusals as warnings (`betterAuthLogLevel`, `packages/auth/src/server.ts`; test in `apps/web/test/log-redaction.test.ts`, fails on the old code). Re-checked on `web-00012`: the same request 403 `INVALID_ORIGIN`, no counter changed, the line at WARNING | |
| Found: uncaught error for a stale organization | a person removed from the organization their session had active (or who deleted it) opens a dashboard page | the layout redirected to `/no-organization`, but the page, rendered in parallel, threw "You are not a member of this organization." and Next logged an uncaught server error, one pair of ERROR lines per page (reproduced on `web-00012` for Settings, Libraries, Agents and Connect). **Fixed in `872f2cd`**: the dashboard context checks the membership of the active organization and redirects first (`apps/web/lib/dashboard/server.ts`; test `apps/web/test/stale-active-organization.test.ts`, fails on the old code). Re-checked on `web-00013`: the removed member's four pages and the owner's two after deleting the organization all land on `/no-organization`, 0 ERROR entries; both accounts then deleted themselves | |
| Fix deploys | `infra/deploy.sh 2a38e83 --yes`, `infra/deploy.sh 872f2cd --yes`; standing checks again; `infra/deploy.sh --plan` | each: migrate job (no new migration), 0 added, 3 changed, health 200; the standing checks on `872f2cd` identical to the first run; 0 CSP violations; drift check "No changes" with `872f2cdb4d17` running. The second deploy first failed in `terraform init`: the gcloud application-default credentials' quota project `krmrn-source` was deleted (`DELETE_REQUESTED`) between 19:03 and 19:20 UTC, outside this work, and the state bucket answered "project not found". It ran with `GOOGLE_CLOUD_QUOTA_PROJECT=stillshoko` in the deploy's environment only; no gcloud configuration was changed (owner action below) | 182 s, 193 s |
| Cleanup | accounts deleted through the app as above; then SQL for the 14 test accounts that never signed in (pending, squatter and probe addresses with empty personal organizations), 4 OAuth clients, counters, rate-limit and verification rows; again after the fix re-check | remaining in production at 19:29: the `jwkss` signing key and the `oauth_resources` row for the run.app resource; the other 33 of 35 tables empty (`mcp_tool_days` rows went with their organizations); turbopuffer lists no `lib_` namespace; both queues empty; Claude Code's local server entry removed | |
| Custom domain (step 6) | `gcloud domains list-user-verified --project stillshoko` | still only slipstreamai.dev and streetrace.ai: skipped, no AWS call made | |

## Verified on 2026-11-22 (security review 2, deploys `0863cc6c95c8` to `cb96f5d3ac0a`)

On the run.app URLs, by doing it, 13:50 to 15:30 UTC: headless Chromium (Chrome for Testing 1234 build, own profile per person) driven by `playwright-core` for the dashboard and consent, `curl` and a JSON-RPC script for MCP, the Resend API for the emails, SQL on Neon and the turbopuffer API for state, Voyage's own token count for the embedding finding, and Claude Code 2.1.330 as the real client. Every account used a `delivered+s2-…@resend.dev` address.

| Step | How | Observed | Timing |
|---|---|---|---|
| Local gate | after merging `build/security-fixes-2` (`0863cc6`): `pnpm install`, typecheck, lint, format:check, test, build, three Docker images | all green: 74 test files, 732 tests passed (3 files, 14 tests skipped: the live GitHub and turbopuffer tests that need keys); the three images built | |
| Plan | `infra/deploy.sh --plan` (running tags), then the deploy's own plan with the new tags | exactly the expected diff: worker ingress `INGRESS_TRAFFIC_ALL` to `INGRESS_TRAFFIC_INTERNAL_ONLY`; WIF provider condition gains `assertion.repository_id == "1467317431"` and the mapping `attribute.repository_id` (the id was checked with `gh api repos/krmrn42/shoko`); `vertex_user` bindings for mcp and worker destroyed; new images for the three services; no env, secret, queue or other IAM change | |
| Migrations | row counts before and after on Neon | before: 7 migration rows, 0 users, 0 unverified users, 0 sessions, consents, refresh tokens, API keys, libraries, `deleting` libraries; after: 10 rows (`0007` to `0009` added), every other count unchanged (both data migrations were no-ops) | migrate job inside the 2 min 24 s deploy |
| Deploy `0863cc6` | `infra/deploy.sh 0863cc6c95c8 --yes` | migrate job succeeded; apply 0 added, 4 changed, 2 destroyed; health 200 | 2 min 24 s |
| Worker ingress `internal` | curl from the internet; Scheduler forced run and the next scheduled ticks; a real sync through Cloud Tasks | worker `/health`, `POST /sync`, `POST /internal/tick` on both run.app hostnames: 404 from Google's front end (before: 403); `worker-tick` forced at 13:54:54 and scheduled at 13:55:07 and 14:00:37: `POST /internal/tick` 200 from Google-Cloud-Scheduler; library `esr` added at 13:57:10, `POST /sync` from Google-Cloud-Tasks at 13:57:11, 200, 13 documents, Ready. Kept `internal` | tick 1 min after apply; sync 1 s after the click |
| Later deploys | `infra/deploy.sh bcc6f02 --yes` (first attempt: Terraform's refresh failed on an unreachable IPv6 route from this machine after the migrate job had run; the re-run reused the images and applied), `e08bca3`, `7ad9bb2`, `cb96f5d`; `infra/deploy.sh --plan` after each | each: migrate job (no new migration), 3 changed, health 200; drift check "No changes" with `cb96f5d3ac0a` running | about 3 min each |
| IAM after the apply | `gcloud iam workload-identity-pools providers describe`, `get-iam-policy` on the project and the worker | the provider condition reads repository, `repository_id == "1467317431"`, `refs/heads/main`, environment `production`, the deploy workflow; no `roles/aiplatform.user` binding left; runtime and deployer roles as before; only `tasks-invoker` may invoke the worker | |
| Standing checks | `curl` | web `/api/health`, mcp `/health` 200; AS metadata, OIDC configuration, `security.txt`, JWKS, PRM (both paths) 200 JSON, mcp AS mirror byte-identical, issuer the web run.app URL, S256 only, revocation accepts `none`; `POST /mcp` without token 401 with `resource_metadata` and `scope`; `GET` and `DELETE /mcp` 405 `Allow: POST`; home, pricing, three docs pages, terms, privacy, security, subprocessors, changelog, connect, sign-up, sign-in, forgot-password 200; `/docs` 308; `/connect.md` and `/docs/tools.md` markdown, `/llms.txt` text; unknown path 404; canonical and `og:url` on the run.app host, no `localhost`; llms.txt, sitemap and connect.md link only the two run.app hosts | warm 0.10 to 0.33 s |
| Security headers and CSP | `curl -D -`; Chromium console on 31 pages (17 public and auth pages including reset-password, the contended-sign-up page and accept-invitation, 13 dashboard pages including billing and settings, a consent page) | headers as on the launch check (nonce CSP with `strict-dynamic`, fresh nonce per request, HSTS, nosniff, DENY, referrer and permissions policies; mcp `default-src 'none'` also on 401; HTML `no-store`, static assets `immutable`); 379 scripts, every one with a nonce; **0 CSP violations** | |
| N1 sign-up, no session | browser, `delivered+s2-owner@…` | sign-up 200 `{token: null, user}` without a cookie; "Check your email … You cannot sign in until the address is verified"; `get-session` null; sign-in before verifying 403 `EMAIL_NOT_VERIFIED` and the page "Verify your email first" with "Send the link again"; the emailed link landed on `/app` signed in, `emailVerified` true, 1 session | link to dashboard 2.6 s |
| N1 squatter | `delivered+s2-squat@…`: sign-up with P1, not verified; sign-up again with P2; compared with a fresh address and an already verified one | the three answers identical: 200, keys `token,user`, same user fields, `token` null, `emailVerified` false, no cookie, same "Check your email" page; the second sign-up replaced the user row (new id) and marked the address contended; emails: one "Verify your email for Shoko" per sign-up, same text; the verified owner got "Someone tried to create a Shoko account with your email". Sign-in: P1 401 `INVALID_EMAIL_OR_PASSWORD`, P2 403 `EMAIL_NOT_VERIFIED`. P1's link: dead (to sign-in, nothing verified); P2's link: to `/forgot-password?reason=repeated-sign-up`, "This address was signed up more than once … we cannot tell whose password was chosen last", still unverified, 0 sessions. Reset link from the inbox → "Password changed … Disconnect all agents and revoke keys"; address verified; then P1 401, P2 401, the new password 200 | |
| N1 verifying revokes | — | under the new rules no session, grant or key can exist before verification (checked: 0 sessions before the owner's link, 1 after); the revocation itself is covered by `apps/web/test/email-verification.test.ts` and migration 0009 (no rows to revoke in production) | |
| N6 junk sign-ups | 12 invalid attempts from the browser's origin (short, empty and 200-character passwords, an invalid address), then a real sign-up | junk answered 400 (`PASSWORD_TOO_SHORT`, validation) and, from the fourth on, 429 from Better Auth's own 3-per-10-seconds limit on `/sign-up/email`; Shoko's counters unchanged (`signup-ip` 1, `signup-global` 1), no user created; the real sign-up 2 s later was also refused by that 10-second limit, 90 s later it went through (counters 2 and 2) and its link verified | |
| I-9 renamed repository | add `sindresorhus/ansi-regex` (now `chalk/ansi-regex`) | Full, 16 documents, 59.7 KB, then deleted | 2 min 10 s |
| Group, agent, key | dashboard | group `readers`, agent `prod-bot` (not in Everyone), key shown once, `esr` granted | |
| Every tool with the key | JSON-RPC | `tools/list` 5 tools, all `readOnlyHint`; `list_libraries` esr, 13 documents; `glob **` the 13 paths; `grep replace\(` `index.js:9`, `:10`; keyword, semantic and hybrid search with the expected top hits; `read index.js` the 11 lines; `grep ^(a\|aa)+$` no match; unknown library "Library not found or not accessible"; every answer fenced in `<document-text id="…">` | 0.18 to 0.51 s |
| N3 library creations | the owner (esr, ansi-regex and ky made 3 that day) created and deleted `octocat/Hello-World` 7 times while ky's sync held the free queue, then tried an 8th | counter `library-creates:<day>:<person>` 4 … 10; the 11th: "The free plan adds up to 10 libraries a day, and you have added that many today (deleted ones count too). Try again after 00:00 UTC." The 7 queued syncs later found their libraries gone (45 ms each, no GitHub call) | 6.6 s per create-and-delete |
| N3 Billing | Billing page | **found**: the per-person daily allowance (150 MB, 10 libraries) was on pricing and docs but not on Billing; added in `e08bca3`, now "Each person may also index up to 150 MB of text and add up to 10 libraries a day (UTC) …" | |
| Sync under Voyage's limit | `sindresorhus/ky` (1.3 MB) | **failed** on `0863cc6`: the first batch (small files plus `media/logo.svg`, 42.9 KB) was rate limited in every slice and nothing was ever indexed (4 slices, 7 minutes, 0 documents). Voyage counts that SVG at 5,417 tokens per 6,000 characters against the estimate's 2,000. Fixed in `bcc6f02` (a rate-limited batch of several documents halves the batch size for the rest of the run, regression test in `apps/worker/test/seams.test.ts`); on `bcc6f02` the same repository wrote its first documents in the second slice. **Found next**: GitHub lists a repository as one page, so the halved size stayed at one document per batch for the whole repository; `getify/You-Dont-Know-JS` indexed about 6.5 KB a minute. Fixed in `7ad9bb2` (the size doubles again after each batch that goes in); on `7ad9bb2` the same run's batch size went back from 1 to 8 within minutes and it indexed about 13 KB a minute, between documents too large for the limit (deferred after their 2-minute wait) | |
| N2 delete while syncing | `ky` (owner, 14:06, before the fix) and `ky3` (member, 14:30, after the fix: namespace written, 5 documents) deleted from the dashboard while a slice ran | at once: MCP `list_libraries` without it (0.5 s after the click), `grep` on it "Library not found or not accessible", the dashboard list shows it Deleting and the free allowance no longer counts it. `/internal/delete-library` answered 409 `locked` while the slice held its lease (3 tries for ky3), the slice ended at its next checkpoint (ky3: 40 s later, a rate-limit hand-off), then the deletion ran: namespace and row gone (ky: +9 s, it had no namespace; ky3: +71 s). The slices enqueued afterwards answered in 50 to 70 ms (gone). Ticks at 14:35 and 14:40: neither came back. Orphan dry run: 2 namespaces scanned (the live libraries), 0 orphaned | access at once; index 9 to 71 s |
| N4 grep | the member's agent key over `slick` and `getify/You-Dont-Know-JS` (about 330 KB indexed, long prose lines); the reviewer's pattern and variants; a normal regex; `[^\x01\x02]{1,1000}[\x01\x02]$\|\.$` with `limit` 500 (remote regex matches nearly every chunk, local matching is slow per long line) alone and two at once, with `list_libraries` and a simple grep sent 150 to 200 ms later | refused: "The pattern is too complex (it compiles to about 90,089 steps; the limit is 2,500)…" in 89 to 253 ms; normal regex answered; the slow pattern: "Matching stopped at the 1.5 s time limit before every candidate passage was checked; some matches may be missing", server latency 1.56 to 1.88 s (2.26 s for the second of two at once: one grep worker on a 1-vCPU instance); `list_libraries` at the same moment 0.15 to 0.77 s; the simple grep waited for the grep worker (1.6 s). With less text indexed (about 150 KB) the same pattern finished in 1.13 to 1.28 s without stopping | |
| N11 consent | a DCR client registered as "Claude" with redirect `https://evil.example/callback`; Claude Code's own login | DCR: "Allow an application at evil.example to search your libraries? Published by Not verified. It calls itself "Claude". Any application can choose that name. Will return to evil.example"; Claude Code (CIMD): "Allow Claude Code from claude.ai … Published by claude.ai. Returns to localhost:51468. Not claude.ai. A program on this computer. Allow only if you just started it." | |
| I-1 | `POST /mcp` with `Authorization: Bearer bnVsbA.e30.x` | 401 `invalid_token`, no ERROR line | 0.14 s |
| Claude Code | `claude mcp add --transport http shoko-prod <mcp>/mcp`, `claude mcp login --no-browser` under `script`, consent in Chromium, one `claude -p` with only `mcp__shoko-prod` | CIMD client, PKCE S256, `resource`, `libraries:read offline_access`; "Authenticated", Connected; the answer was correct and cited `esr:index.js:9`, `:10`, `:7`, `:6`, `:2-3` and `esr:test.js` lines; tool calls 0.16 to 0.27 s on the server | 14.1 s, 7 turns, $0.60 |
| Disconnect | Connect page, Disconnect | consent and refresh token gone in the same request; Claude's health check 3 s later: `POST /mcp` 401, refresh 400, "Needs authentication" | immediate |
| Logout | log in again (Connected), `claude mcp logout` | two `POST /api/auth/oauth2/revoke`, both 200; no refresh-token row, consent gone, the access token's `jti` listed; server entry removed | |
| Password reset and I-8 | the owner, with an OAuth token and the `prod-bot` key both answering 200 | neutral "If an account exists…"; email delivered; "Password changed. You are signed out everywhere. Connected agents stay connected; you can disconnect them below"; right after, key and token still 200 (as the page says); "Disconnect all agents and revoke keys": key 401, token 401, refresh 400, 0 sessions; the link again "not valid or was already used"; old password 401, new 200 | |
| N5 invitations | the organization renamed to `Acme "Billing" https://evil.example/login`; one invitation to the member, then four to `delivered+s2-invitee@…` (each cancelled before the next) | subject "You are invited to an organization on Shoko"; body `Organization name: "Acme 'Billing' https[:][/][/]evil[.]example[/]login"`, `Invited by: "Owner Two"`, "Both names were typed by the person who sent the invitation; Shoko does not check them"; invitations 1 to 3 emailed ("We emailed them this link"), the 4th not ("We did not email it: too many invitations went out recently… Send them this link yourself") with the link shown; Resend: 3 to the invitee, 1 to the member; a sign-up right after the burst got its verification email 3 s later and it verified | |
| Member without a grant | the member accepted (invitation page "Join Owner Two … Accept"), took an OAuth token for Owner Two (DCR, PKCE, `resource`, organization picker) | `list_libraries` empty; esr by name and by id "Library not found or not accessible"; search "You cannot read any library yet"; no library name on the dashboard, libraries, groups, members, agents, billing, connect or settings pages with Owner Two active; the library page 404 | |
| Grant | the owner added the member to `readers` | `list_libraries` shows esr; `grep x2d` `index.js:10`, `test.js:14` | immediate |
| Other organization | a verified user in their own organization, OAuth | `list_libraries` empty; esr by name and by id not accessible; search "You cannot read any library yet" | |
| Delete an organization (H1) | the owner deleted Owner Two (esr, the agent, the member) from Settings; the member's OAuth token for it taken first | submitted 15:17:12.9; the owner landed on "Create an organization" (no organization left); `/internal/delete-library` 200 at 15:17:13.8; the member's token at 15:17:14.4: 401 "The user is no longer a member of the organization"; organization, library rows and namespace gone by then | about 1.5 s |
| Delete an account (H1) | the member, sole owner of Member Two (slick, You-Dont-Know-JS while it synced, an agent key) | to `/sign-in?deleted=1`: "Your account is deleted. You are signed out. Organizations you were the only member of are being deleted with their search indexes."; the agent key 401 "The API key is invalid, revoked or expired" at +2.6 s; sign-in 401; user row gone at once; slick's namespace at +2 s; You-Dont-Know-JS's slice held its lease (409), stopped itself as "gone" 13 s later, deletion done at +33 s | 33 s |
| Other accounts | the other organization's user, the squatter's address (signed in with the password set by reset) and the owner, each from Settings | each to `/sign-in?deleted=1` with the notice. The owner had no organization left and was sent to "Create an organization" instead of Settings: an account without an organization could not reach "Delete your account" until it created one (it did, and deleting the account deleted it). Fixed in `cb96f5d`: that page now offers "Delete your account"; checked in production with a fresh account (signed up, verified, deleted its organization, deleted the account from that page, `/sign-in?deleted=1`, user row gone, 0 CSP violations) | |
| Cleanup | accounts as above; SQL for what is not anyone's: 6 OAuth clients (Claude Code's CIMD row, the DCR clients of the checks) and their resource links, 1 revoked-token row, 1 rate-limit row, 15 counters | remaining in production (re-checked 15:27 after the last check): the `jwkss` signing key and the `oauth_resources` row for the run.app resource; the other 31 of 33 tables empty; turbopuffer lists no namespace; the orphan dry run scans 0; both queues empty | |
| Logs | `gcloud logging read` over all services and the migrate job, 13:50 to 15:30, 5,611 entries, scanned by pattern | 0 ERROR, 0 5xx; warnings are the expected 400, 401, 403, 404, 405, 409 (deletion while a slice held the lease), 429 (Better Auth's sign-up limit), Better Auth's "Invalid password", "Password is too short", "User not found", and the worker's "document deferred by embedding rate limit" and "sync failed" (the deferrals); no JWT, `shk_` key, bearer value, connection string, Resend, Voyage, turbopuffer or Stripe key, token or code parameter, invitation URL, test password or search query text; email addresses only in Cloud Audit Logs (the owner's account, `EMAIL_FROM` in the service configuration), none of the test addresses | |

### Cold start (2026-11-22 15:15 UTC, `7ad9bb2`)

After 17 minutes without traffic to web (last request 14:58:58) and 15 to mcp (15:00:19); the worker kept syncing, so Neon was awake. Four requests at once; the logs show one new instance each for web and mcp. Time to first byte from this machine:

| Request | Cold | Right after | Server latency, cold | Launch (cold) |
|---|---|---|---|---|
| mcp `POST /mcp` without token (401) | 1.89 s | 0.11 s | 1.60 s | 2.64 s |
| mcp `search` with an API key (keyword) | 2.80 s | 0.28 s | 0.92 s (queued behind the instance start) | 2.53 s |
| web `GET /` | 3.13 s | 0.17 s | 1.78 s | 4.01 s |
| web `POST /api/auth/oauth2/token` (bogus code, 400) | 3.48 s | 0.22 s | 3.15 s | 4.32 s |

All within Claude's roughly 10 s allowance and a little faster than at launch; nothing changed.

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

## Verified in Stripe test mode (2026-11-22, local, `build/stripe-e2e`)

The paid path end to end against Stripe **test mode** (account `acct_1UeTgzD6tyGJigzU`, API version `2026-10-28.endive` pinned by the SDK; the account default is `2026-11-18.endive`), with the app running locally: web as a production build (`next build` + `next start`, `STRIPE_ALLOW_TEST_KEYS_IN_PRODUCTION=1`), the worker from source, Postgres database `shoko_stripe_e2e`, fake embedder, in-memory index (nothing reached turbopuffer or Voyage). Production was not touched.

How it was driven (the harness lives outside the repo; nothing of it is committed):

- **Time.** One Stripe test clock per scenario. The web and worker processes ran with a small `--import` shim that shifts `Date` to the test clock's frozen time, so webhook handling (`past_due_since`, `payment_failed_at`) and the worker's tick (usage days, grace, hide, delete) ran on Stripe's clock. Next renders pages **and runs server actions** with its own `Date`, so dashboard pages and actions (Upgrade, the limit form, organization deletion) ran at the real date, 22 November 2026; time-dependent results were read from the database and from the app's own functions (`loadBillingState`, `loadOrgLimits`, `@shoko/access`) called with the clock's time.
- **Webhooks.** No Stripe CLI is installed. Events were read back with `events.list` and posted to `POST /api/stripe/webhook` signed with the configured secret (`stripe.webhooks.generateTestHeaderString`), only the eight handled types, oldest first. Events read this way are rendered in the account's default version (`2026-11-18.endive`); a production endpoint gets `2026-10-28.endive`. Both are `endive`, and the handler reads only ids and re-reads objects from the API.
- **Customers** were created with `test_clock` and the organization's id in metadata and written to `subscriptions.stripe_customer_id` before clicking Upgrade (a clock can only be attached at creation; this is what `startCheckout` does otherwise). Checkout, the customer portal, the spending-limit form and organization deletion were clicked in headless Chromium.
- Accounts were verified in the database (the production build prints emails but verification was not under test).

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | `pnpm stripe:setup` creates or reuses product, meter, prices | ✅ | Two runs against `http://localhost:3200`: `product shoko_index: found`, `shoko_minimum: found`, meter `mtr_test_61VnvuUSle2i5SwgM41D6tyGJigzU6bo: found`, `price_1UeatqD6tyGJigzU0cpTdXXm (shoko_minimum_monthly_v1): found`, `price_1UeatqD6tyGJigzUkqJbX7LV (shoko_weighted_gb_days_v2): found`, portal `bpc_1UeXx9D6tyGJigzUtgQciGx8: updated`; nothing created. With a public placeholder URL: run 1 `webhook endpoint we_1Ued5lD6tyGJigzUbE6C04k2: created` (API version `2026-10-28.endive`, the eight events, secret written to the `--secret-file` with mode 600), run 2 `updated`; the endpoint was deleted afterwards |
| 2 | Upgrade through Checkout: $5 now, state by webhook, limits change | ✅ | Checkout showed "$5.00 due today" (minimum line $5.00, usage line "Price varies"). Invoice `in_1UedScD6tyGJigzUArTqNPpR` `subscription_create`, paid 500, one line (the minimum, 22 Nov to 22 Dec). The success redirect was held back, so the row stayed `free` until the replayed `invoice.paid`, `customer.subscription.created`, `checkout.session.completed` (all 200 `applied`): then `paid/active`, `sub_1UedSeD6tyGJigzURzgC4d1G`, period 22 Nov 16:17:44 to 22 Dec, spending limit 5000. Stripe accepted `billing_thresholds.amount_gte: 5000` on the metered subscription. Billing then showed "Paid", "Projected $7.82", "Spending limit $50.00", the 5-minute library "billed as 20 MB" |
| 3 | Usage to the meter, first GB not billed twice, renewal amount | ✅ | See the worked example below. Meter summary 45.858073 = the 30 days reported; preview and the renewal invoice `in_1UedULD6tyGJigzUaXaKiynA` ($7.64) agree to the cent |
| 4 | Spending-limit tiers $50 → $500 → owner's own | ✅ (and F5 confirmed) | Before the first renewal: limit $50.00, Billing "at most $50.00 until the first monthly invoice is paid", threshold `amount_gte` 5000. After the paid renewal `in_1UedULD6tyGJigzUaXaKiynA` (one `billing_paid_invoices` row): threshold set to 50000 by the webhook; the form refused $600 (limit stayed $50.00) and saved $500. **F5, on the old code:** the next two renewals had usage under the 30 included GB-days (`in_1UedWgD6tyGJigzUkANyHdLU`: `18.484 GB-day × Tier 1 at $0.00`, total $5.00; `in_1UedXhD6tyGJigzUvOMXHHA3`: 14.1 GB-days, $5.00), both counted, and the form then accepted $1,000 (`spend_ceiling_cents` 100000): $20 in all bought the top tier. The new rule applied to the same four real invoices counts only `in_1UedULD6tyGJigzUaXaKiynA` (usage line 264 ¢); the line's product is read from `pricing.price_details.product` = `shoko_index` |
| 5 | Failed renewal: grace, hidden at 14, deleted at 30, recovery | ✅ (and F5 confirmed) | Three organizations (B, C, E) on clock `clock_1UedYDD6tyGJigzU6zSWN33v`, upgraded with 4242, then default card `pm_card_chargeCustomerFail` (…0341). Renewal 22 Dec 16:23: `invoice.payment_failed` → `paid/past_due`, `payment_failed_at` 22 Dec 18:23:41 (the clock's time). `loadBillingState` at day 6: syncs allowed; at day 8: `syncSuspended`, every library blocked "Payment failed more than 7 days ago". Stripe retried 8 times (attempt 8 at day 14) and then cancelled each subscription with `cancellation_details.reason` `payment_failed` (B at 5 Jan 18:23:26, the account's current "Manage failed payments" setting). Webhook: `free/canceled`, `ended_for_nonpayment_at` set, owners emailed once ("These libraries are over the free plan: b-30mb-third, b-50mb-fourth. They stop being searchable on 5 January 2027 and are deleted on 21 January 2027."). Libraries 60, 30, 30, 50 MB: the first two fit, the third (total 120 MB) and the fourth (4th library) are over. Day 13 tick: nothing hidden (still `past_due`). Day 15 tick, the first after the hide date (max(failed + 14 days, ending) = 5 Jan 18:23:41): those two `withheld_for_nonpayment_at` set, `readableLibraryIds` for the owner leaves them out (`b-30mb-third=false b-50mb-fourth=false`). Day 29: still there; day 31 (delete date 21 Jan 18:23): the tick requested 4 deletions (B's and E's two) and the worker removed the rows; B keeps `b-60mb`, `b-30mb`. **Recovery:** C upgraded again through Checkout at day 18 → `paid/active`, both libraries searchable at once, nothing deleted at day 31. **F5, on the old code:** C's renewal invoice `in_1UedZoD6tyGJigzUUUzET2B2` ($5.00) was still `open` when that Checkout went through. **On the new code (E):** Upgrade answered "This organization has an unpaid invoice of $5.00 from its last paid plan. Pay it in Manage billing first, then upgrade."; the portal listed it under OUTSTANDING with "Pay invoice"; once paid (`in_1UedZpD6tyGJigzU8jdGzskH`), Checkout opened, the new subscription `sub_1UedolD6tyGJigzUEFwWyFJn` started at the $50 tier (`credit_history_since` = the ending, 5 Jan 18:13:20; threshold 5000) |
| 6 | Voluntary cancel, re-subscribe, portal, organization deletion | ✅ (final usage on deletion: reported, then missed by the final invoice, as D18 accepts) | See "Voluntary cancel" below. Re-subscribe: Upgrade → Checkout → `sub_1UeeD9D6tyGJigzUCLuR7Gw8`, `paid/active`, `paid_since` the new start, nothing unpaid so the F5 check let it through. Organization deletion from Settings: the subscription was cancelled at once (`cancellation_details.comment` "Organization deleted in Shoko", `invoice_now` final invoice `in_1UeeDQD6tyGJigzUO8SXV6wb`), then the organization and its rows were gone and the browser landed on `/no-organization`. In that run the app ran at the real date and the clock months ahead, so the final-usage step found no days to send. Repeated with clocks that agree (G, clock at the real time, a 1,000 GB library, deleted 3 min 46 s after upgrading, the clock moved just past real time first so that Stripe cancels after the event as in production): Settings answered in 1.0 s, `sub_1UeeJQD6tyGJigzU22LRnIZF` cancelled at 17:16:01 with `invoice_now`, the meter showed 1.640069 GB-days for the customer (accepted, about 40 s later), but the final invoice `in_1UeeLZD6tyGJigzUGs0fdvSW` billed `0 GB-day`: the asynchronous race D18 accepts happens every time |
| 7 | Webhook robustness | ✅ | Against the running route with real events (A on the old code, B on the new): an already processed event → 200 `duplicate_event`; the same new event twice at once → one `applied`, one `duplicate_event`, one `stripe_events` row; the oldest `customer.subscription.created` payload (status `active`, period ending 22 Dec) delivered last as a new event → `applied` but the row kept the current state (A: period end 22 Mar; B: still `free/canceled` after its ending), because the handler re-reads the subscription; wrong secret → 400 `invalid_signature`; body changed after signing → 400; no `Stripe-Signature` → 400 `missing_signature`; signed an hour earlier → 400 (5-minute tolerance); a correctly signed `livemode: true` event → 400 `livemode_mismatch`; none of the refused ones was recorded |

**Voluntary cancel (A, new code).** In the customer portal (Manage billing → Cancel subscription → the reason dialog, "I no longer need it" → Cancel subscription) Stripe set `cancel_at` = the period end, 22 May 2027 16:17:44, with `cancel_at_period_end: false` (how the current API records a portal cancellation at period end) and `cancellation_details.feedback` `unused`. Webhook: `cancel_at_period_end: true`, `cancel_at` stored; Billing showed "The paid plan ends on 22 May." The tick 10 minutes before the end reported the partial last day: 16:17:44 of 24 h = 0.678981 × 0.564 = 0.382946 GB-days. At the end: `customer.subscription.deleted` → `free/canceled`, `ended_at` 22 May 16:17:44, no non-payment marker, libraries untouched. Final invoice `in_1UeeCsD6tyGJigzUp2b3Oc7T`: one line, `17.302946 GB-day × Tier 1 at $0.00` (30 × 0.564 + 0.382946), **no new $5**.

**Recovery while past due (A, new code).** Renewal 4 (22 Mar 2027) failed on …0341: `paid/past_due`, `payment_failed_at` 22 Mar 18:17:49, grace to 29 Mar, warned hide/delete dates 5 and 21 April. The form refused $1,000 with "The limit can be at most $50.00 while a payment is failing" (F5; the owner's stored $1,000 stays, $50 is in force) and the threshold stayed at 50000. On day 3 the card was replaced with 4242 and the open invoice `in_1UedwzD6tyGJigzUG3f0Yp0G` paid: `active`, `past_due_since` and `payment_failed_at` cleared, the $500 tier back (one counted invoice).

**Billing threshold (open question in D18, now answered).** E's new subscription (tier $50, `amount_gte` 5000): one day reported at 312 GB put the period's usage at 312.051024 GB-days = $47.01 (with the licensed $5: $52.01). A day of clock time later there was no threshold invoice. One more day at 30 GB took usage to 342.261024 GB-days = $52.04, and Stripe created `in_1UeduXD6tyGJigzU7FG7hvZg` (`subscription_threshold`, `30 GB-day × $0` + `312.261024 GB-day × Tier 2` = $52.04, no minimum line), paid at once. So `amount_gte` compares metered usage only. The new rule counted it (usage line > $0) and the webhook raised the threshold to 50000. The 312 GB was written to the library row directly; through the sync engine the $50 limit would have stopped the growth first. Not checked: what the next renewal bills for usage already invoiced by a threshold invoice.

**Worked example (check 3).** Libraries: `docs-daily` 1.5 GB daily (×1), `tiny-hourly` 5 MB hourly (×1.6, billed at its 10 MB floor), `tiny-live` 10 MB every 5 minutes (×2.4, billed at its 20 MB floor). One full day = 1.5 × 1 + 0.010 × 1.6 + 0.020 × 2.4 = 1.5 + 0.016 + 0.048 = **1.564** weighted GB-days (`library_usage_days` held exactly 1.500000, 0.016000, 0.048000). The subscription started at 16:17:44 UTC, so 22 November counts 27,736 s / 86,400 s = 0.321019 of the day: 0.502073. Days 23 November to 21 December are 29 full days (21 December closes at 22 December 00:00, inside the period; 22 December closes after the renewal and goes to the next period): 29 × 1.564 = 45.356. Period total **45.858073**, the meter's summary for the customer. Invoice at renewal: next period's minimum $5.00 (in advance, 22 Dec to 22 Jan) + `30 GB-day × Tier 1 at $0.00` + `15.858073 GB-day × Tier 2 at $0.16666666666667` = 15.858073 × 16.666666666667 ¢ = 264.30 ¢ → **$2.64**; total **$7.64**, paid. The 30 GB-days the minimum pays for appear once, at $0, and the Checkout invoice had no usage line, so the first GB is not billed twice.

**Found, not fixed.**

- Final usage on organization deletion is reported but always misses the `invoice_now` invoice (check 6; D18 accepts it and now says so).
- The Checkout success page shows the stale "Over the free plan's 100 MB" banner above "You are on the paid plan." when the page itself applied the subscription (`confirmCheckout`): the layout's banner is computed in parallel with the page. Cosmetic; gone on the next load.

**Not verified, and why.**

- Stripe delivering to a webhook endpoint (no Stripe CLI here, no public URL): events were replayed, correctly signed, from `events.list`.
- A restricted key's permissions: the test key is a standard secret key, and restricted keys cannot be created through the API (owner-actions.md lists the permissions the calls need).
- Dashboard text that depends on time (grace and hide dates as of a clock day): pages render at the real date in this harness; the same values were checked through `loadBillingState` at the clock's time.
- Sync-engine enforcement with real syncs: libraries were rows with a size, so the spending limit was checked as `loadOrgLimits` output and the form, not as a sync leaving documents out.
- What a renewal bills for usage a threshold invoice already billed.
- While the app clock ran on A's timeline, the tick's reports for C and E (on another test clock, months behind) were refused with "The event timestamp cannot be in future" and stayed pending for retry: a harness artifact (two clocks, one app clock), and the retry behaved as designed.
- Live mode.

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

D19: `stillshoko.com` and `www` to web, `mcp.stillshoko.com` to mcp, through Cloud Run domain mappings (`infra/domains.tf`, gated by `domain_mappings_enabled`, default false). The owner's steps and the exact Route 53 records are in [owner-actions.md](owner-actions.md#custom-domain-dns-records-d19). Mapping the domain changes nothing the apps advertise; "Switch to the custom domain" above is the second, separate step.

State on 2026-11-22 23:36 UTC: **live**.

| Part | Status | Detail |
|---|---|---|
| DNS records | ✅ Done 2026-11-22 17:09 UTC (Route 53 change `C03897281WL3LGMH0X289`, CREATE only) | apex A `216.239.32.21`, `.34.21`, `.36.21`, `.38.21`; apex AAAA `2001:4860:4802:32::15`, `:34::15`, `:36::15`, `:38::15`; CNAME `www` and `mcp` to `ghs.googlehosted.com.`; all TTL 300. Identical to the mappings' `resourceRecords` (compared 23:04), so nothing was changed. The 9 other record sets (NS, SOA, Workspace MX, apex TXT, `_dmarc`, DKIM and Resend records) untouched |
| Verification for `shavkat.aynurin@gmail.com` | ✅ Done 2026-11-22 (owner) | `gcloud domains list-user-verified` lists `stillshoko.com` |
| Domain mappings | ✅ Done 2026-11-22 23:03 UTC | `ea5d111`, Terraform |
| Certificates | ✅ Done 2026-11-22 (provisioned 23:17, served 23:23 UTC) | Google-managed, one per host, renewed by Google |
| URL switch | ✅ Done 2026-11-22 23:25 UTC | `e108d22`; verified above |

No load balancer exists or is needed: the Compute Engine API is not enabled in `stillshoko`.

## Tear down

```sh
terraform -chdir=infra destroy -var web_image_tag=x -var mcp_image_tag=x -var worker_image_tag=x
gcloud projects delete stillshoko      # removes everything, including the state bucket, after 30 days
```

`terraform destroy` leaves the state bucket and APIs (`disable_on_destroy = false`). Deleting the project is the clean exit. The Neon project is separate (delete it in the Neon console).

## Known issues and loose ends

- **MCP listen streams**: fixed and verified in production on 2026-11-22. The server advertises `tools.listChanged: false`; Claude Code 2.1.330 opened no listen stream, no request was held, and no "Truncated response body" line appeared. `GET` and `DELETE /mcp` answer `405 Allow: POST`.
- **Stale organization name after deleting one**: fixed in `a7fa778` (second review branch); not re-checked with a second organization left, because the owner deleted their only one.
- **`/sign-in?deleted=1`** now shows "Your account is deleted…" (fixed in `a7fa778`, seen in production on 2026-11-22).
- **An account without an organization** could not reach "Delete your account" (seen 2026-11-22); fixed in `cb96f5d`, the "Create an organization" page offers it.
- **Better Auth clears the active organization** when someone asks to switch to an organization they are not in (`set-active` answers 403 and sets it to none); the dashboard then shows "Choose an organization". Harmless, seen when probing a deleted organization.
- **GitHub calls are not counted per run.** The worker logs "sync succeeded" with the kind, not how many GitHub requests a run made; a no-change delta is one conditional branch-head request by the code (ETag, 304). Since D25 every GitHub call uses an installation token (5,000 requests an hour per installation); a renamed repository costs two requests per call (the 301, then the target).
- **Worker deletion has no result line**: `/internal/delete-library` logs only its request line; the order (namespace, library rows, organization) was confirmed from the database.
- **Turbopack warnings in the web build**: `instrumentation.ts` uses `process.exit` (not Edge-compatible; the proxy runs on Node, so harmless) and `packages/config/src/env-files.ts` reads files with dynamic paths, which makes Next trace the whole project into the server bundle. The web image is 98 MB either way.
- **Database region.** Neon is in AWS us-east-2, Cloud Run in GCP us-central1, so every query crosses providers and roughly 1,000 km. Fine for the foundation; measure again when search traffic exists.
- **GitHub deploy workflow never run.** The file is on `main` since PR #16 merged; `main` is protected and the `production` environment exists (owner action 13, no required reviewer).
- **Domain mappings are a Cloud Run preview feature (D19).** They redirect http to https with 302 (not 301) and add the run.app hosts' redirect hop for anyone still using an old URL. HTTPS over IPv6 was not tested end to end from this machine (no IPv6 route).
- **Embedding under Voyage's free limit: gone since 2026-11-23** (`36b76fc`; the account has a payment method and the worker's cap is removed). What it was: 3 requests and 10K tokens a minute; documents needing more than about two minutes of that budget were deferred and their library ended in error. Still true without the cap: the token estimate is characters / 3, about right for prose and code (1,441 to 1,978 real tokens per 6,000 characters, measured 2026-11-22) and 2.2 to 2.7 times too low for dense text (SVG path data, base64, CSV); it now only sizes requests (100,000 estimated tokens each, against Voyage's 1M per request), and a 429 from Voyage is retried and, for a batch of several documents, halves the batch size for the rest of the run (`bcc6f02`, `7ad9bb2`).
- **Shoko's own GitHub installation: closed by removal** (D25, `a981d23`, 2026-11-23). The worker no longer has that path, so the defect in its check is gone with it. `GITHUB_APP_OWN_INSTALLATION_ID` left the worker with `51d5833` (2026-11-23 08:20 UTC).
- **An agent cannot add a library in production** (since `a981d23`): every GitHub library needs a person's authorization on GitHub, and the other four sources need a real vendor account. Sync, search and MCP are covered by the standing smoke-test account since 2026-11-23 ("Production smoke test"); adding a library stays a person's check.
- **No `installation` webhook event has ever arrived** (2026-11-23): three installations exist and GitHub's delivery list holds two pings only, so removal, suspension and repository changes on GitHub reach Shoko only when a sync fails. Probably the webhook's Active box on the app (owner-actions.md, "Check the GitHub App's webhook"); the handler is proven with signed pings only. ✅ Closed for `installation` 2026-11-23 07:35 UTC: the owner ticked Active, and `suspend` and `unsuspend` of the `testshoko` installation were delivered and answered 200 ("Verified on 2026-11-23 UTC (first real payment…)"; repeatable with `scripts/smoke-prod.sh --webhook`). ❌ Still never delivered: `installation_repositories` (needs a person or a personal access token) and `installation` `deleted` (never tested in production).
- **The smoke-test password was chosen and typed by a person and has been in a chat** (2026-11-23). Low value (free plan, a public repository, no card); rotation recommended, not done ("Production smoke test").
- **The live Stripe key needs a person's approval to cancel a subscription** (2026-11-23): the key in `stripe-secret-key` is the one named `local-lightview` in Stripe, and the account has an approval rule "Subscription canceled" for it. `subscriptions.cancel` answers "This action requires human approval before it can be completed" and creates an approval request (Stripe Dashboard, Settings, Approvals; a request expires after 24 hours). In Shoko that call runs when a paying organization (or the account of its only member) is deleted, and when a second Checkout completes for an organization that already pays. Deletion then answers "Stripe could not cancel the paid plan of …, so nothing was deleted. Try again in a few minutes." until the owner approves the request (fail-safe: nothing is deleted and nothing keeps being billed unnoticed); the duplicate-subscription webhook answers 500 and Stripe retries. Cancelling in the customer portal is Stripe's own and is not affected. Fix: a restricted key made for Shoko without that rule (owner-actions.md, "Replace the live Stripe key"). ✅ **Closed 2026-11-23 08:21 UTC**: the owner made that key (`shoko-production`, secret version 2), every service runs on it since `51d5833`, and a $0 trial subscription was cancelled with it at once: no approval rule covers it. The old version is destroyed. ❌ Shoko's own path (deleting a paying organization) has still not run in live mode; the owner's test organization is the first.
- **Checkout offers more than cards, on purpose** (owner's decision 2026-11-23: collecting the payment is Stripe's job, Shoko follows the result). Live Checkout offers Card, Klarna, Cash App Pay, Amazon Pay and Link, whose "Bank" tab is Instant Bank Payments (the session's `payment_method_types`: card, klarna, link, cashapp, amazon_pay). All of them confirm the payment at once, so the subscription is `active` only after the money is authorized, and Shoko, which follows the subscription's status, is right for them. **Not safe to turn on: ACH Direct Debit** (`us_bank_account`, off in the live configuration) and any other method that confirms days later: Stripe makes the subscription `active` at once and leaves it `active` when the first debit fails, so the organization would keep the paid plan for a period without the $5 ([#43](https://github.com/krmrn42/shoko/issues/43)). Only a card has actually paid in live mode; the grace and non-payment steps were exercised with cards in test mode only. Refunds and disputes change nothing in Shoko for any method (the endpoint does not subscribe to them).
- **A deploy while a sync runs** is safe (seen 2026-11-23): the slice in flight finished on the old revision (its instance stayed up 2 min 41 s after the rollout), and the next slice ran on the new one.
- **A slice is not interrupted by a deletion while it waits on the embedding rate limit.** The deletion marker is checked before each batch's embedding and write, not during the wait; the slice ends at its next checkpoint (40 s later in production), `/internal/delete-library` answers 409 while the lease is held and Cloud Tasks retries it. Access goes at once either way; the namespace went 71 s after the click.
- **Revocation is Shoko's code** (`packages/auth/src/revocation.ts`) in front of Better Auth's endpoint: re-check it, and whether Better Auth fixed its own, when upgrading Better Auth.

## Deliberately not created

- Monitoring alerts and dashboards (no paid monitoring, D23).
- Anything with a standing cost: load balancer, NAT, VPC connector, Cloud SQL, min instances above zero.
