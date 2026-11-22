# Infrastructure

Google Cloud project **`stillshoko`** (display name "Shoko"), project number **671821410117**, billing account `019291-2CC1C9-145786`, region `us-central1`. Terraform in `infra/`, state in `gs://stillshoko-tfstate` (versioned, uniform access, public access prevented). Production database on Neon. Decisions: D8, D9, D11, D13, D14, D15, D19, D23.

## What is live (since 2026-11-22)

| Service | URL | Access |
|---|---|---|
| web | https://web-671821410117.us-central1.run.app | public. OAuth issuer, sign-up, dashboard |
| mcp | https://mcp-671821410117.us-central1.run.app/mcp | public. MCP endpoint (protected resource) |
| worker | https://worker-671821410117.us-central1.run.app | private: only `tasks-invoker` may invoke (anyone else gets 403 from Google's front end) |

Cloud Run also answers on the older `*-<hash>-uc.a.run.app` hostnames; the apps advertise only the deterministic URLs above. The custom domain is not live yet (see "Custom domain").

```mermaid
C4Container
  title Shoko production on 2026-11-22
  Person(user, "User", "Browser")
  System_Ext(client, "MCP client", "Claude, Cursor, headless agent")
  System_Ext(neon, "Neon Postgres", "free plan, aws-us-east-2, pooled endpoint, TLS")
  System_Ext(resend, "Resend", "email from stillshoko.com")
  System_Ext(tpuf, "turbopuffer", "gcp-us-central1")
  System_Ext(voyage, "Voyage AI", "embeddings")

  System_Boundary(gcp, "GCP project stillshoko, us-central1") {
    Container(web, "web", "Next.js, Cloud Run", "OAuth authorization server, sign-up, dashboard")
    Container(mcp, "mcp", "Hono, Cloud Run", "POST /mcp, protected-resource metadata")
    Container(worker, "worker", "Hono, Cloud Run, private", "sync stub")
    Container(migrate, "migrate", "Cloud Run job", "worker image, node db/migrate.mjs")
    Container(sched, "worker-tick", "Cloud Scheduler", "every 5 min, PAUSED")
    Container(tasks, "sync-jobs", "Cloud Tasks queue", "not used yet")
    Container(sm, "Secret Manager", "10 secrets", "mounted as env vars")
  }

  Rel(user, web, "HTTPS")
  Rel(client, web, "OAuth 2.1: DCR, authorize, token")
  Rel(client, mcp, "MCP over HTTPS, Bearer JWT or shk_ key")
  Rel(web, neon, "pg pool, TLS")
  Rel(mcp, neon, "pg pool, TLS: signing keys, access")
  Rel(worker, neon, "pg pool, TLS")
  Rel(migrate, neon, "migrations")
  Rel(web, resend, "password reset, invitations")
  Rel(sched, worker, "OIDC as tasks-invoker")
  Rel(tasks, worker, "OIDC as tasks-invoker")
  Rel(mcp, tpuf, "later: queries")
  Rel(worker, voyage, "later: embeddings")
```

## What exists in GCP

| Thing | Name |
|---|---|
| Cloud Run services | `web` (512 MiB), `mcp` (256 MiB), `worker` (512 MiB, 1200 s timeout, concurrency 4). All: 1 vCPU, min 0, max 3 instances, request-based billing, startup CPU boost, no VPC connector |
| Cloud Run job | `migrate`: worker image, `node db/migrate.mjs`, runs as `worker-runtime`, no retries, 300 s timeout |
| Cloud Scheduler | `worker-tick`, `*/5 * * * *` UTC, POST `worker` + `/internal/tick` with OIDC as `tasks-invoker`. **PAUSED**: the stub worker has no `/internal/tick` yet (phase 3a adds it; then set `worker_tick_paused = false`) |
| Service accounts | `web-runtime`, `mcp-runtime`, `worker-runtime`, `tasks-invoker`, `deployer` (all `@stillshoko.iam.gserviceaccount.com`). Names are `*-runtime` because account ids need 6+ characters |
| Artifact Registry | Docker repo `us-central1-docker.pkg.dev/stillshoko/shoko`; keeps the 5 most recent versions, deletes untagged after 3 days. One release is about 210 MB compressed (web 96, mcp 57, worker 57) |
| Cloud Tasks queue | `sync-jobs` (not `sync`: that name was reserved by an earlier deleted queue for a week). 2 dispatches/s, 3 concurrent, 5 attempts, backoff 10s to 300s |
| Workload Identity Federation | pool `github`, provider `github`, condition `assertion.repository == "krmrn42/shoko"`, bound to `deployer` |
| Budget | "Shoko monthly", $5, alerts at 50%, 90%, 100% of actual spend, emails billing admins |
| APIs | run, artifactregistry, secretmanager, cloudtasks, cloudscheduler, iam, iamcredentials, sts, cloudresourcemanager, aiplatform, billingbudgets, monitoring, logging (plus serviceusage, cloudbilling) |
| Domain mappings | none yet (`domain_mappings_enabled = false`, see "Custom domain") |

IAM besides secrets: `web` and `worker` are Cloud Tasks enqueuers on `sync-jobs` and may act as `tasks-invoker`; `mcp` and `worker` have `roles/aiplatform.user` (Vertex fallback); `allUsers` may invoke `web` and `mcp`; only `tasks-invoker` may invoke `worker`. `deployer` has `artifactregistry.writer` on the repo, `run.developer` and `serviceusage.serviceUsageConsumer` on the project, `serviceAccountUser` on the three runtime accounts, and `storage.objectAdmin` on the state bucket only.

## Database (Neon)

| | |
|---|---|
| Project | `damp-shape-40885855`, region `aws-us-east-2`, Postgres 18, org `org-empty-truth-18795370`, plan **free** (`subscription_type: free_v3`) |
| Branch | `production` (`br-raspy-wildflower-be47vfsq`), default and primary |
| Database / role | `neondb` / `neondb_owner` (the defaults; the project is dedicated to Shoko, so no separate database or role) |
| Endpoint | `ep-aged-hat-be0sezjo`, read-write, 0.25 to 2 CU autoscaling. The app connects to the **pooled** host `ep-aged-hat-be0sezjo-pooler.c-9.us-east-2.aws.neon.tech` (PgBouncer, transaction mode) |
| Scale to zero | on: `suspend_timeout_seconds: 0` means the plan default (5 minutes idle); the free plan cannot turn it off. Measured resume: first query on an idle endpoint about 1.2 s from this machine, 0.45 s warm |
| Free-plan limits seen through the API | 1 GiB logical size per branch (`branch_logical_size_limit_bytes: 1073741824`), 10 branches, 6 h history (point-in-time restore window), max 2 CU. Neon's published free allowance also caps compute hours per month; the API does not report it |
| Schema | 27 tables in `public` plus `drizzle.__drizzle_migrations`; migration `0000_init` applied 2026-11-22 |

`database-url` holds the pooled connection string with `sslmode=verify-full&channel_binding=require`. `verify-full` is what `pg` 8.x already does for `require` (it warns about it on every start otherwise) and is also what libpq calls certificate plus hostname checking. Neon refuses non-TLS connections (checked: "connection is insecure").

**Driver and the pooler, verified 2026-11-22** with `pg` 8.23.1 (the app's driver, through Drizzle and Better Auth) against the pooled host: 20 concurrent parameterized queries, 20 named prepared statements reused across pooled clients, and a transaction with a temp table all succeed. Neon's PgBouncer supports protocol-level prepared statements, and Drizzle's node-postgres driver sends unnamed statements anyway, so no driver change is needed. Migrations also run through the pooler (Drizzle's migrator uses one transaction, no session state). Pool size stays at `DATABASE_POOL_MAX=5` per instance (3 instances x 3 services x 5 = 45, well under the pooler's limit).

## Secrets

Values never pass through Terraform or its state. Each has exactly one enabled version. Readers are derived from the per-service env map in `infra/services.tf`.

| Secret | Env var | Mounted in | Value |
|---|---|---|---|
| `database-url` | DATABASE_URL | web, mcp, worker, migrate job | Neon pooled URL (v1) |
| `better-auth-secret` | BETTER_AUTH_SECRET | web, mcp, worker | generated (v1) |
| `api-key-pepper` | API_KEY_PEPPER | web, mcp | generated 32 bytes (v1). Separate so rotating `better-auth-secret` cannot invalidate `shk_` keys |
| `token-encryption-key` | TOKEN_ENCRYPTION_KEY | web, mcp, worker | generated 32 bytes (v1) |
| `turbopuffer-api-key` | TURBOPUFFER_API_KEY | mcp, worker | owner's key (v1) |
| `voyage-api-key` | VOYAGE_API_KEY | web, mcp, worker | owner's key (v1) |
| `resend-api-key` | RESEND_API_KEY | web | owner's key (v1) |
| `stripe-secret-key` | STRIPE_SECRET_KEY | (web, worker once ready) | none, not mounted |
| `stripe-webhook-secret` | STRIPE_WEBHOOK_SECRET | (web once ready) | none, not mounted |
| `worker-shared-secret` | WORKER_SHARED_SECRET | not mounted | generated (v1). Local dev and CI only: in production Cloud Run IAM consumes the Authorization header before the worker sees it, so the worker is reached only through Cloud Tasks or Scheduler OIDC |

Not created: `EDGE_SECRET` (only for the Cloudflare fallback in D19; when set, mcp answers 404 to anything without the header).

Plain env on every service: `EMBEDDING_PROVIDER=voyage`, `TURBOPUFFER_REGION=gcp-us-central1`, `WEB_PUBLIC_URL`, `MCP_PUBLIC_URL`, `WORKER_URL` (the run.app URL), `GCP_PROJECT_ID`, `TASKS_QUEUE=sync-jobs`, `TASKS_LOCATION`, `TASKS_INVOKER_SA`, `EMAIL_FROM="Shoko <hello@stillshoko.com>"`. The images set `NODE_ENV=production` and `PORT=8080`.

### Config reconciliation (why some services hold secrets they do not use)

All three apps parse the same schema (`packages/config`, `getConfig()` at start-up), and it refuses to start without:

- `BETTER_AUTH_SECRET` — always required. Used by web (sessions, encrypting JWKS private keys). mcp uses it only to derive the API-key pepper when `API_KEY_PEPPER` is unset (it is set). worker does not use it.
- `TOKEN_ENCRYPTION_KEY` — required when `NODE_ENV=production`. Used by web (encrypt pasted source tokens) and worker (decrypt). mcp does not use it.
- `VOYAGE_API_KEY` — required when `EMBEDDING_PROVIDER=voyage`. Used by mcp (query embeddings) and worker. web needs `EMBEDDING_PROVIDER` (it records the provider per library) but not the key.
- `WORKER_SHARED_SECRET` — required only when Cloud Tasks is not configured. Production sets `GCP_PROJECT_ID`, `TASKS_QUEUE` and `TASKS_INVOKER_SA`, so it is not needed.

So mcp holds the token-encryption key and web and worker hold keys they never call. Loose end: make these requirements per service in `packages/config` (for example a `service` argument to `getConfig`) and then drop the extra mounts in `services.tf`.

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
- `www.stillshoko.com` serves the same web app, but `trustedOrigins` holds only the apex, so sign-in on www fails. Loose end: redirect www to the apex in the web app (or drop the www mapping).

With no real users before launch, do the switch before announcing anything.

## Deploy

Everything goes through `infra/deploy.sh` (needs git, docker, gcloud logged in as an owner, ADC, terraform):

```sh
infra/deploy.sh                 # deploy HEAD; asks before migrating and before applying
infra/deploy.sh <ref> --yes     # any commit, branch or tag, no prompts
infra/deploy.sh --plan          # drift check: plan against the tags running now (exit 0 = no changes)
```

`<ref>` selects the images; the Terraform configuration always comes from the current checkout, so `infra/deploy.sh <older-sha>` with today's `infra/` redeploys old code on today's infrastructure. It builds the three images from `git archive <ref>` (the committed tree only), tags them with the 12-character SHA, skips tags already in Artifact Registry, points the `migrate` job at the new worker image and runs it, then plans and applies all of Terraform with the new tags, and finally curls the health endpoints. A redeploy of the same ref is a no-op.

Terraform refuses a plan without image tags (`deploy_services` defaults to `true` and the tags have no default), so a bare `terraform apply` can neither deploy a missing image nor destroy the services. For a manual plan use the tags that are running: `infra/deploy.sh --plan`.

`.github/workflows/deploy.yml` does the same as the `deployer` service account (WIF, no keys): build, push, targeted apply of the migrate job, run it, targeted apply of the services (`-refresh=false`; the deployer cannot read secrets or change IAM). **Unproven**: never run, and it cannot be dispatched until the file is on the default branch. Changes to IAM, Scheduler, secrets mounts or domain mappings still need `infra/deploy.sh` run by the owner.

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

The apps log one JSON line per request (`httpRequest` with method, path without query, status, latency, user agent). They never log tokens, keys or Authorization headers.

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

It signs up a throwaway `flow-…@example.test` user, registers a client, runs authorization code + PKCE with `resource`, token, refresh rotation, `list_libraries` over OAuth (2026-07-28 and 2025-06-18 clients) and with an API key, checks a wrong-audience token is rejected, then deletes the user, its organization and the client.

## Verified on 2026-11-22 (deploy `f51fed2f0f39`)

| Check | How | Result |
|---|---|---|
| Health | `curl <web>/api/health`, `curl <mcp>/health` | 200 `{"status":"ok"}` both |
| Worker is private | `curl <worker>/health`, `curl -X POST <worker>/sync` | 403 from Google's front end, request never reaches the app |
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

## Custom domain

D19: `stillshoko.com` and `www` to web, `mcp.stillshoko.com` to mcp, through Cloud Run domain mappings (`infra/domains.tf`, gated by `domain_mappings_enabled`, default false). Not created: the domain is not verified for the account that runs Terraform. The owner's steps and the exact Route 53 records are in [owner-actions.md](owner-actions.md#custom-domain-dns-records-d19). Mapping the domain changes nothing the apps advertise; "Switch to the custom domain" above is the second, separate step.

## Tear down

```sh
terraform -chdir=infra destroy -var web_image_tag=x -var mcp_image_tag=x -var worker_image_tag=x
gcloud projects delete stillshoko      # removes everything, including the state bucket, after 30 days
```

`terraform destroy` leaves the state bucket and APIs (`disable_on_destroy = false`). Deleting the project is the clean exit. The Neon project is separate (delete it in the Neon console).

## Known issues and loose ends

- **Token revocation from public clients fails.** `POST /api/auth/oauth2/revoke` answered 400 when `claude mcp logout` revoked its token, and the refresh-token row was still in the database afterwards (removed by hand). An unknown token also gets 400 `token not found`, where RFC 7009 says 200. The AS metadata lists no `none` method for revocation. Phase 3b/auth should decide whether public clients may revoke.
- **Extra secret mounts** because every service parses one config schema (see "Config reconciliation").
- **`www` cannot sign in** after the switch until www redirects to the apex.
- **`resource_documentation` points at `/connect.md`**, which is 404 until phase 3d.
- **Database region.** Neon is in AWS us-east-2, Cloud Run in GCP us-central1, so every query crosses providers and roughly 1,000 km. Fine for the foundation; measure again when search traffic exists.
- **GitHub deploy workflow never run** (needs the file on the default branch).
- **Scheduler tick paused**, Cloud Tasks queue unused, until phase 3a.

## Deliberately not created

- Custom domain mappings (verification pending, above).
- Monitoring alerts and dashboards (no paid monitoring, D23).
- Anything with a standing cost: load balancer, NAT, VPC connector, Cloud SQL, min instances above zero.
