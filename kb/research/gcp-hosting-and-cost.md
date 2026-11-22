# Shoko: GCP hosting and cost research

Date: 2026-11-21. Scope: host the Next.js app, MCP server and ingestion workers on Google Cloud, managed by Terraform, with one operator, within a hard cap of $30 one-time and $20/month at zero traffic.

## How to read the confidence labels

- **[verified]**: read on an official or vendor page during this research (URL given).
- **[search]**: seen in a search snippet of an official page, because the full page text was truncated by the fetch tool.
- **[memory]**: not confirmed on a current page. Re-check before relying on it. Each is listed again under "Open risks".

Several `cloud.google.com/*/pricing` pages returned only a title to the fetch tool (Cloud SQL, Load Balancing, Secret Manager, Artifact Registry, Scheduler, Tasks, DNS). Figures from those pages are labelled [search] or [memory].

---

## 0. The headline

**The $20 cap is dominated by turbopuffer, not GCP.**

- turbopuffer's Launch plan has a **$16/month minimum spend** [verified, https://turbopuffer.com/pricing]. The page lists no free tier.
- The domain costs about $15/yr, or $1.25/month.
- That leaves about **$2.75/month** for everything else, if GCP, Neon and email all sit at $0. Route 53 hosted-zone DNS would take $0.50 of it, so avoid it.
- Embedding API cost (not in the brief) is also unfunded. It is $0 at idle but scales with ingestion.

The GCP stack below idles at about **$0.00 to $0.30/month**. It fits, but with roughly $2.50 of headroom.

The $30 one-time cap is also tight. Domain $15 plus the first turbopuffer month at $16 is **$31**, unless turbopuffer bills in arrears or prorates.

---

## 1. Compute: Cloud Run

### Pricing and free tier

- Request-based billing free tier: **2M requests, 180,000 vCPU-seconds, 360,000 GiB-seconds** per month, plus 1 GB North America egress [verified, https://docs.cloud.google.com/free/docs/free-cloud-features]. The Cloud Run pricing page restates this, with $0.40 per million requests beyond free, $0.000024 per vCPU-second and $0.0000025 per GiB-second (Tier 1) [search, https://cloud.google.com/run/pricing].
- The free tier is a **spend-based discount computed at us-central1 (Tier 1) prices, aggregated per billing account** [search]. A Tier 2 region gets a smaller effective free allowance (a snippet shows 128,571 vCPU-s for Tier 2).
- Instance-based billing (CPU always on, used by Jobs and `--no-cpu-throttling`) has a separate free tier of 240,000 vCPU-s at $0.000018 [search].
- Minimum instances are billed for idle time at a reduced rate. This is not free, and not needed here (see cold starts below).
- Tier 1 regions are listed at https://docs.cloud.google.com/run/docs/locations [verified]. They include us-central1, us-east1, us-east4, us-west1, europe-west1, europe-west4, europe-north1, asia-east1 and asia-northeast1.

### Region: us-central1

- It is Tier 1, so the free tier applies at full strength.
- Cloud Storage's always-free tier only applies in us-east1, us-west1 and us-central1 [verified, free-features page]. This matters for the Terraform state bucket.
- It is on the supported list for Cloud Run domain mappings and Firebase Hosting co-location [verified].
- Co-locating with turbopuffer: check whether turbopuffer offers `gcp-us-central1` (not verified). If so, ingestion upserts stay in-region.
- Pick the Neon region closest to Iowa (see section 2).

### Services: three, each scales to zero

An idle service costs nothing, so splitting is free. It gives independent timeouts, scaling and caps.

| Service | Visibility | Why separate |
|---|---|---|
| `web` (Next.js standalone) | Public, via Cloudflare | Heavy start, HTML and API for the dashboard, webhook receiver |
| `mcp` (small Node server, not Next.js) | Public, via Cloudflare | MCP clients dislike slow first responses. A lean image starts much faster than Next. Long streamable-HTTP or SSE responses and per-client OAuth need different timeout and cap settings. |
| `worker` (ingestion HTTP handlers) | Private (IAM invoker only) | Called by Cloud Tasks and Scheduler through OIDC. Long request timeout, low max-instances, higher memory. |

One service for web plus MCP is possible and saves one deploy pipeline. It is not recommended. A Next.js cold start would then sit in front of every MCP call, and web traffic spikes would share the cap with MCP.

### Cold starts: Next.js standalone, keeping them tolerable at $0

Google publishes no Next.js numbers. The levers below come from the Cloud Run tips page [verified, https://docs.cloud.google.com/run/docs/tips/general]: startup CPU boost, minimum instances, lean dependencies, lazy initialisation, and the fact that image size does not affect startup because images are streamed.

My estimate of a cold start for Next.js standalone on 1 vCPU with boost is **roughly 1 to 3 seconds** [memory/estimate, measure it]. Cheap mitigations:

1. **Cloudflare caches the marketing pages** at the edge (Cache Rules on static or ISR HTML). Most visitors then never hit a cold container. This is the main lever.
2. Enable `startup_cpu_boost = true` (a Terraform field on the Cloud Run v2 service template). It is free.
3. Use `output: 'standalone'`, a multi-stage build and a distroless or alpine runtime. Keep the dashboard routes dynamic and the marketing routes static.
4. Use 1 vCPU and 512 MiB to 1 GiB, and do heavy initialisation lazily. Do not open DB pools or load SDKs at module top level.
5. Do not use `min-instances = 1`. A warm instance costs about $7/month at Tier 1 idle rates [memory: roughly $0.0000025/vCPU-s plus memory, over 2.6M s/month]. That is about a third of the whole cap. Revisit only if cold starts measurably hurt signups.
6. Set the `mcp` service to a small image (Hono or Fastify). Its cold start should be well under a second [estimate].

Concurrency: leave the default of 80 for web and mcp. Use 1 to 4 for worker.

---

## 2. Relational database

The decision driver is **idle cost at $0** with **plain Postgres**, which the auth library (Auth.js, Better Auth, Lucia-style) works with and which gives a clean path back to Cloud SQL.

| Option | Idle $/month | Notes |
|---|---|---|
| **Neon Free** | **$0** | Postgres. 100 CU-hours per project per month, 1 GB storage per project (20 GB across projects), 5 GB egress, scale-to-zero after 5 min (cannot be disabled), 100 projects, 10 branches. At the limit: **compute is suspended until the next billing period** (CU-hours or egress exceeded), or **writes are blocked** (storage). Data is not deleted and upgrading lifts it immediately [verified, https://neon.com/pricing]. |
| Neon Launch | $0 minimum, usage-only | $0.106 per CU-hour, $0.35 per GB-month, invoices under $0.50 not collected [verified, https://neon.com/pricing]. A 0.25 CU compute running 24/7 is 182 CU-h, about $19. With autosuspend the real figure at low traffic is single digits. |
| Supabase Free | $0 | 500 MB, 2 active projects. **Paused after 1 week of inactivity** [verified, https://supabase.com/pricing]. Bad fit for a product with no visitors. Pro is $25/month per organisation, which is over budget. |
| Turso (libSQL/SQLite) | $0 | Free: 100 databases, 5 GB, 500M rows read, 10M rows written. Developer plan $4.99/month [verified, https://turso.tech/pricing]. The limit behaviour is not stated on the page. SQLite, not Postgres: auth-library adapters and migration back to Cloud SQL both become ports. Not recommended. |
| CockroachDB | Not $0 | The pricing page now shows Standard and Mission Critical, billed per vCPU-hour (from $0.057 to $0.092 per vCPU-hour), a 30-day $400 trial and billing for idle clusters [verified, https://www.cockroachlabs.com/pricing/]. I found no always-free serverless tier. Eliminated. |
| PlanetScale | $5 | No free tier. Postgres from **$5/month** (PS-5, single node, non-HA), always on. **$15** for HA [verified, https://planetscale.com/pricing]. A reasonable paid fallback with a fixed price. |
| Cloud SQL for Postgres | about $10 | db-f1-micro (shared-core, no SLA) is about **$8/month** compute in us-central1, updated 2026-11-16 [search/third-party, https://www.bytebase.com/dbcost/cloudsql/instance/db-f1-micro/]. The older $0.015/hour gives about $11. Add roughly $1.70 for 10 GB SSD at about $0.17/GB [memory]. Backups, and a public IPv4 at about $0.005/hour (about $3.65) if used [memory]. Realistic total **about $10 to $14**, which does not fit next to turbopuffer. |
| Firestore | $0 | Free: 1 GiB, 50k reads and 20k writes per day [verified, free-features page]. Not SQL. Most auth libraries have no maintained adapter. No migration path to Cloud SQL without a rewrite. Not recommended. |
| Spanner | far over | About $65/month minimum at 100 processing units [memory]. Out. |
| AlloyDB | far over | Hundreds of dollars per month minimum [memory]. Out. |

### Recommendation

**Primary: Neon Free**, Postgres 17 or 18.

- Region: the AWS region nearest Iowa (likely `aws-us-east-2`, Ohio). Confirm the region list. Expect 15 to 30 ms per round trip from Cloud Run, so batch queries and avoid chatty ORMs.
- Connection handling [verified, https://neon.com/docs/connect/choose-connection]: use the **pooled (`-pooler`) hostname** with a standard `pg` pool of small size (max 5 per instance) from Cloud Run. The serverless HTTP driver (`@neondatabase/serverless`) is for edge runtimes and adds little on Cloud Run, though HTTP needs about 3 round trips against about 8 for TCP for single queries. Use the direct connection only for migrations. Create and release clients per request in the worker.
- Cold wake: a suspended compute adds latency on the first query. Neon does not document the figure on the page I read. I assume a few hundred ms to about a second [estimate]. Hide it behind the Next.js cold start.
- Free-limit failure mode is the real risk. The 100 CU-hours per month cap on 0.25 to 2 CU means a heavy sync month can **suspend the whole product**. Add an alert at 70% of CU-hours (the Neon console shows it) and treat "move to Launch" as a pre-approved response.
- Migration back to Cloud SQL: plain `pg_dump` and `pg_restore`, or logical replication. Avoid Neon-only features (branching in app code, Neon Auth, Neon Data API) so the schema stays portable.

**Fallback 1: Neon Launch** (no minimum, usage-based). **Fallback 2: PlanetScale PS-5 at $5/month** if you want a fixed bill. **Later: Cloud SQL** when the Postgres bill would exceed about $10.

---

## 3. Background ingestion

### Primitives and limits

| Option | Limits and cost |
|---|---|
| Cloud Run **Jobs** | Task timeout default 10 min, **max 168 h (7 days)**. `--max-retries` 0 to 10, default 3. Up to 10,000 tasks, `--parallelism` cap [verified, https://docs.cloud.google.com/run/docs/configuring/task-timeout and https://docs.cloud.google.com/run/docs/create-jobs]. Billed instance-based (free 240k vCPU-s [search]). |
| Cloud Run **service** request | Default 300 s, **max 3,600 s** [verified, https://docs.cloud.google.com/run/docs/configuring/request-timeout]. |
| **Cloud Tasks** → Cloud Run service | HTTP target dispatch deadline default 10 min, **max 30 min** [verified, https://docs.cloud.google.com/tasks/docs/creating-http-target-tasks]. Gives per-queue rate and concurrency caps, retries with backoff, deduplication by task name. Pricing about 1M operations free then about $0.40 per million [memory, page truncated]. |
| **Pub/Sub** push | 10 GiB/month free [verified]. Push ack deadline tops out around 10 min [memory]. No per-queue concurrency control other than subscriber flow control. Weaker for this. |
| **Cloud Scheduler** | Targets: HTTP/S, Pub/Sub, App Engine [verified, https://docs.cloud.google.com/scheduler/docs/overview]. **3 jobs free per billing account, then $0.10 per job per month**, executions are not billed [search, https://cloud.google.com/scheduler/pricing]. |
| **Workflows** | 5,000 internal steps and 2,000 external HTTP calls per month free [verified, free-features page]. Adds a moving part with nothing this design needs. Skip. |

### Recommended design

```mermaid
flowchart LR
  U[Dashboard / MCP tool call] -->|sync now| W[web service]
  SRC[GitHub / Notion / Linear / Jira / Confluence webhooks] -->|signed POST| W
  CS[Cloud Scheduler: 1 job, every 5 min] -->|OIDC| WK
  W -->|insert sync_run + enqueue named task| Q[Cloud Tasks queue]
  Q -->|OIDC POST, deadline up to 30 min| WK[worker service, private]
  WK --> DB[(Neon Postgres)]
  WK --> SRC2[Source APIs]
  WK --> TP[turbopuffer]
  WK -->|if slice incomplete| Q
```

Rules:

1. **"Sync library X now"**: the web service inserts a `sync_runs` row (status `queued`) and enqueues a Cloud Task. The task name is deterministic, for example `sync-{libraryId}-{yyyymmddhhmm-bucket}`, which dedupes double-clicks. Names cannot be reused for a period after a task completes [memory, from Cloud Tasks docs], so also keep a database uniqueness guard: a partial unique index on `(library_id) WHERE status IN ('queued','running')`.
2. **"Re-sync every library on its schedule"**: keep the schedule in the database (`next_sync_at`). Use **one** Cloud Scheduler job, every 5 minutes, which calls `POST /internal/tick` on the worker. The tick selects due libraries, advances `next_sync_at`, and enqueues tasks. Using one tick job instead of one job per library keeps the Scheduler cost at $0 (3 free jobs) and puts the logic in code. A second job is available for a daily reaper that fails stale `running` rows.
3. **Webhooks**: the web service verifies the signature, writes a deduped `source_events` row keyed by the delivery id, enqueues a targeted incremental sync (affected object ids only), and returns 2xx immediately. Never do the work inside the webhook request.
4. **Long syncs**: design every task as a **resumable slice**. Work for about 20 to 25 minutes (under the 30 min dispatch deadline), checkpoint a cursor to the database, and re-enqueue a continuation if not finished. This keeps everything on Cloud Tasks and Cloud Run services with no second runtime. If a single initial backfill genuinely needs hours, escalate that one case to a **Cloud Run Job** started with the Run API and per-execution overrides. Do not build the Jobs path first.
5. **Concurrency control**: queue `max_concurrent_dispatches` of 3 to 5, worker `max_instances` of 3, worker concurrency of 2 to 4. Add a per-source rate limiter (token bucket in the database) so one customer or one provider API cannot starve others. A database lease (`locked_until`) per library blocks overlapping syncs even after queue retries.
6. **Retries**: the queue retries with exponential backoff (max_attempts 5, min 10 s, max 10 min). Handlers must be idempotent: upsert chunks by content hash. Cloud Tasks has no dead-letter queue, so after the final attempt the handler or the reaper marks the run `failed` and surfaces it in the dashboard.
7. **Idle cost**: zero requests, so $0. The tick job adds about 8,640 tiny requests per month, inside the free 2M.

---

## 4. Domain, TLS and DNS

### Options for TLS on a custom domain at $0

| Option | Verdict |
|---|---|
| **Cloud Run domain mappings** | **Preview, "not production-ready", and the docs recommend against production use** because of latency problems. Only certain regions (including us-central1), root path only, no wildcard certs, TLS 1.0/1.1 cannot be disabled, certificate provisioning 15 min to 24 h [verified, https://docs.cloud.google.com/run/docs/mapping-custom-domains]. Skip. |
| **Firebase Hosting rewrite to Cloud Run** | Works. Requires a billing account and upgrades the project to Blaze. 60-second request timeout (504 beyond that). Hosting free quota 10 GB storage and 360 MB/day transfer then $0.15/GB [verified, https://firebase.google.com/docs/hosting/cloud-run and https://firebase.google.com/pricing]. The 60 s limit and Firebase-specific terms make it a poor front for MCP. App Hosting is Blaze-only and pricier. |
| **Cloudflare proxy (free plan)** | Free TLS, free DNS, caching, basic WAF and rate limiting. Cloud Run rejects an unknown Host header with 404 or 400, so add an **Origin Rule** that rewrites the Host header (and so SNI) to the `*.run.app` hostname and a DNS-record override [search, https://developers.cloudflare.com/rules/origin-rules/features/ and https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/advanced-settings/custom-origin/]. Origin Rules are available on all plans [search]. |
| **Global external Application Load Balancer** | About **$0.025/hour for up to 5 forwarding rules, which is about $18.25/month**, plus $0.008/GiB processed, on top of Cloud Run [search, https://cloud.google.com/load-balancing/pricing]. **Over budget on its own.** It is what Google recommends for production, and the later upgrade path if the Cloudflare setup becomes a problem. |

### DNS

- **Route 53 hosted zone**: $0.50/month per zone plus $0.40 per million queries [verified, https://aws.amazon.com/route53/pricing/]. Note that registering a domain in Route 53 normally creates a hosted zone automatically [memory]. Delete it after switching nameservers or it bills $0.50/month.
- **Cloud DNS**: per-zone monthly fee (about $0.20) plus queries [memory, page truncated]. Small but not zero.
- **Cloudflare free DNS**: $0. Cloudflare Free uses a "full setup" where Cloudflare is the authoritative DNS [verified, https://developers.cloudflare.com/dns/zone-setups/full-setup/]. The domain stays registered at Route 53 (about $15/yr). Only the nameserver delegation changes in the Route 53 registered-domain settings.

### Recommendation

1. Keep registration at Route 53. Use **Cloudflare Free for DNS and proxy**. No Route 53 hosted zone, no Cloud DNS zone.
2. Apex `stillshoko.com` and `www`: proxied records to the `web` run.app hostname, with an Origin Rule per hostname that sets Host to that run.app host. Redirect `www` to apex (or the reverse) with a Cloudflare redirect rule.
3. **MCP on a subdomain, `mcp.stillshoko.com`**, not a path. Reasons: independent Cloud Run service and caps, separate cookie and CORS scope, a clean OAuth resource and issuer identity, no Next.js in the request path, and a separate Cloudflare WAF and rate-limit rule. Path routing at the edge would need a Worker. A subdomain is just another proxied record plus one Origin Rule.
4. Lock the origin: the `*.run.app` URL stays publicly reachable and bypasses Cloudflare's WAF. Have a Cloudflare Transform Rule add a secret header (for example `X-Edge-Secret`) and reject requests without it in middleware. This is not equal to Cloud Armor, but it is free.
5. Terraform manages Cloudflare records through the Cloudflare provider (a scoped API token).
6. Caveats to test before launch [memory]: Cloudflare's proxy idle timeout is about 100 s on Free, so keep MCP streams alive with heartbeats or events. Confirm that Origin Rules are not limited in count in a way that matters (a handful are needed).

---

## 5. Secrets, registry, CI, observability

- **Secret Manager**: free tier is 6 active secret versions, 10,000 access operations and 3 rotation notifications per month [verified, free-features page]. Paid is roughly $0.06 per active version per month [memory]. Shoko will likely have 10 to 15 secrets (DB URL, auth secret, turbopuffer key, embedding key, Resend key, one OAuth client secret per source, webhook secrets, GitHub App private key). Expect **about $0.30 to $0.60/month**. Mount them as Cloud Run secret env vars. Create only the secret containers in Terraform and add versions out of band so values stay out of state. Keep one active version per secret and disable old versions.
- **Artifact Registry**: 0.5 GB free [verified, free-features page], about $0.10/GB-month after [memory, page truncated]. Use one Docker repo in us-central1 with **cleanup policies**: keep the 3 most recent tagged versions per image and delete untagged images after 1 day. Three images at roughly 150 MB each, 3 versions kept, is about 1.3 GB, or about $0.10/month. Tighten to keep 2 to stay near free.
- **Build and deploy**: use **GitHub Actions with Workload Identity Federation**, building with Buildx and layer cache, pushing to Artifact Registry, and deploying with `gcloud run deploy`. GitHub Free private repos get $12/month of included compute, roughly 2,000 Linux minutes at $0.006/minute (my arithmetic); public repos run standard runners free [verified, https://docs.github.com/en/billing/managing-billing-for-your-products/about-billing-for-github-actions]. Cloud Build also has 2,500 free minutes a month [verified, free-features page], but needs a staging bucket and adds nothing a GitHub runner lacks. Skip it.
- **Logging**: first 50 GiB per project per month free, default retention at no cost [verified, free-features page]. Paid ingestion is $0.50/GiB [search, https://cloud.google.com/products/observability/pricing]. A Next.js app at this scale emits a few hundred MB per month. Do not log request bodies or chunk text.
- **Monitoring**: all non-chargeable GCP metrics are free [verified]. Alert policies on Cloud Run 5xx rate and billing.
- **Uptime checks**: 1M executions per project per month were free as of the table I could read, but a row dated 2025-10-02 may have changed it and I could not see the new price [search, https://cloud.google.com/monitoring/pricing]. At $0.30 per 1,000 executions, a 1-minute check from several regions could cost real money. **Use 5-minute checks from the USA region only** and check the billing report after a week. Fallback: a free external monitor (UptimeRobot or Better Stack free tiers [memory]).
- **Error Reporting**: Cloud Run stack traces logged in the right format are grouped automatically. I could not confirm the pricing page; it was historically free [memory]. Optional: Sentry free tier.

---

## 6. Transactional email

| Provider | Free tier | Notes |
|---|---|---|
| **Resend** | **3,000/month, 100/day**, 3 domains. Pro $20/month for 50k [verified, https://resend.com/pricing] | Simple API. Best default. |
| Brevo | **300/day** SMTP relay and API, forced "Sent with Brevo" sticker on the free plan [search, https://help.brevo.com/hc/en-us/articles/208580669] | Most generous daily cap. Branding on free is a negative for verification emails. |
| Mailgun | 100/day, 1 domain, 1-day logs. Basic $15/month for 10k [verified, https://www.mailgun.com/pricing/] | |
| Postmark | **100/month** only. Basic $15/month for 10k [verified, https://postmarkapp.com/pricing] | Excellent deliverability, free tier too small. |
| AWS SES | Pricing page shows $0.10 per 1,000 (à la carte) and $0.16/1,000 Essentials, and a free plan with credits that lasts 6 months [verified, https://aws.amazon.com/ses/pricing/]. | Cheapest at scale. Needs a production-access request and more setup. Good later target. |

**Recommendation: Resend free.** The 100/day cap is the thing to watch. A burst of 100 signups plus invitations in one day exceeds it. At 100 customers it is fine.

DNS records to add (in Cloudflare, via Terraform) for a dedicated sending subdomain such as `send.stillshoko.com` (use a subdomain to keep marketing and transactional reputation separate):
- SPF: a TXT record on the sending subdomain.
- DKIM: a TXT or CNAME at `resend._domainkey.<subdomain>` (the exact values come from Resend's domain page).
- MX on the sending subdomain for bounce handling.
- DMARC: TXT at `_dmarc.stillshoko.com`, start with `p=none` and a report address.
Resend's setup values are generated per domain. I did not fetch their docs page, so treat the record list as the standard pattern [memory].
Cloudflare DNS records for email must be **DNS only (grey cloud)**, not proxied.

Fallback: Brevo (daily cap 3x higher, sticker), then SES.

---

## 7. Cost guardrails

- **Budgets and alerts**: Terraform `google_billing_budget` with threshold rules at 50%, 90%, 100% of actual spend and a 100% forecasted rule, and email or Pub/Sub notifications. Because GCP idles at about $0, set the budget to **$5/month**, not $20. Any breach is then an incident. Budgets only see GCP spend, not turbopuffer, Neon or domain. Create it as a billing-account-level resource, which needs billing permissions held by hand (see section 8).
- **Hard stop**: Google's documented pattern is budget → Pub/Sub → a Cloud Run function that removes the project's billing account [verified, https://docs.cloud.google.com/billing/docs/how-to/disable-billing-with-notifications]. Caveats from that page: notifications are delayed so it "doesn't guarantee that you won't spend more than your budget", and disabling billing stops **all** services including free-tier ones, and "resources might be irretrievably deleted", with recovery not guaranteed.
  - **Verdict**: not worth it as a full kill switch for a product with customer data in other stores. A softer variant is worth building later: the budget message triggers a function that sets `max_instances = 0` on `web`, `mcp` and `worker`, and pauses the Cloud Tasks queue. It is reversible. Until then, rely on the caps below, Cloudflare rate limiting and alerts.
- **Max-instances caps** (set in Terraform): `web` 3, `mcp` 3, `worker` 3. A cap does **not** bound the bill to $20. Under sustained abuse one 1 vCPU instance busy for a month is about 2.6M vCPU-s, about $62 at $0.000024, so a cap of 3 allows a theoretical ceiling in the low hundreds of dollars [my arithmetic from the verified price]. Real mitigations: Cloudflare proxy with a rate-limiting rule and Bot Fight Mode (free), the origin-secret header (section 4), small instance sizes, and an alert on request count.
- **Quotas**: set per-user Cloud Run API quotas lower where the console allows it, and keep Cloud Tasks queue `max_dispatches_per_second` low (for example 5). Quota requests are manual.
- **Free-tier traps**: the Cloud Run free tier is per billing account. Do not run other projects on this billing account.

---

## 8. Terraform layout for one environment

### State

- One GCS bucket `stillshoko-tfstate-<suffix>` in **us-central1** (inside the Cloud Storage always-free regions [verified]), with object versioning on and uniform access. State is KBs, so the cost is $0. Create it by hand once (chicken-and-egg).

### Hand-bootstrap before the first `terraform apply`

1. Create the Google Cloud account, billing account and payment method. (Needed anyway for Cloud Run.)
2. Create the project and link billing: `gcloud projects create`, `gcloud billing projects link`.
3. Enable the APIs Terraform itself needs: `serviceusage`, `cloudresourcemanager`, `iam`, `cloudbilling`.
4. Create the state bucket.
5. Run the first applies **locally** with your own user credentials (ADC). You own the project, so no Terraform service account is needed initially.
6. Grant yourself billing permissions on the billing account if budgets are to be managed by Terraform (`roles/billing.costsManager` or `billing.admin`).
7. Create the accounts and tokens Terraform will use: Cloudflare (zone added, nameservers changed at Route 53, API token), Neon (project plus API key; a community Terraform provider exists [memory]) or create the Neon project by hand, Resend (account, API key, domain), turbopuffer (API key), and the OAuth apps and GitHub App for each data source.
8. Put secret **values** in with `gcloud secrets versions add`. Terraform creates only the containers and IAM.
9. Delete the auto-created Route 53 hosted zone after the nameserver switch.

### Layout

```
infra/
  versions.tf  backend.tf  providers.tf  variables.tf
  apis.tf          # google_project_service
  iam.tf           # service accounts + bindings
  wif.tf           # workload identity pool + GitHub provider
  artifact.tf      # repo + cleanup policies
  secrets.tf       # secret containers + accessor bindings
  run_web.tf  run_mcp.tf  run_worker.tf
  tasks.tf         # queue
  scheduler.tf     # the single tick job
  budget.tf  monitoring.tf
  cloudflare.tf    # DNS, origin rules, transform rule, cache rules
  email_dns.tf     # Resend SPF/DKIM/DMARC records
```

Flat, no modules. Single environment, no workspaces.

### APIs to enable

`run`, `artifactregistry`, `secretmanager`, `cloudtasks`, `cloudscheduler`, `iam`, `iamcredentials`, `sts`, `cloudresourcemanager`, `serviceusage`, `cloudbilling`, `billingbudgets`, `monitoring`, `logging`, `clouderrorreporting`. Add `pubsub` and `cloudfunctions` only if the softer kill switch is built.

### Service accounts and least privilege

| SA | Roles |
|---|---|
| `web-runtime` | `secretmanager.secretAccessor` on its own secrets only, `cloudtasks.enqueuer` on the queue, `iam.serviceAccountUser` on `tasks-invoker` |
| `mcp-runtime` | `secretAccessor` on its own secrets only, `cloudtasks.enqueuer` |
| `worker-runtime` | `secretAccessor` on its own secrets only, `cloudtasks.enqueuer` (continuations) |
| `tasks-invoker`, `scheduler-invoker` | `run.invoker` on the `worker` service only (OIDC identity for Tasks and Scheduler) |
| `github-deployer` | `artifactregistry.writer` on the one repo, `run.developer` on the three services, `iam.serviceAccountUser` on the three runtime SAs only |
| (optional) `terraform-ci` | Separate, broader SA used only if CI runs Terraform. Prefer applying locally and keeping CI to image deploys. |

### Workload Identity Federation for GitHub Actions

- A pool and an OIDC provider with issuer `https://token.actions.githubusercontent.com`.
- Attribute mapping on `assertion.repository`, `assertion.ref` and `assertion.repository_owner`.
- An **attribute condition** that pins `assertion.repository == "<org>/<repo>"` and the `main` ref. Without a condition any GitHub repo could attempt impersonation.
- `roles/iam.workloadIdentityUser` on `github-deployer` for the `principalSet` matching the repo.
- The workflow uses `google-github-actions/auth` with `workload_identity_provider` and `service_account`, and `permissions: id-token: write`. No JSON keys anywhere.
- Terraform ordering: the WIF pool and provider are created by Terraform on the first local apply, so the workflow only exists after that.

Deploy flow: Terraform defines the Cloud Run services with `lifecycle { ignore_changes = [template[0].containers[0].image] }`, so GitHub Actions owns image rollout and Terraform owns shape.

---

## 9. Cost table

Assumptions for the "~100 active customers" column: about 1.5M web and MCP requests/month; each customer has about 5 libraries with incremental syncs a few times a day; worker time about 200k to 600k vCPU-seconds/month; under 1 GB Postgres; emails under 3,000/month. Rough, to a factor of about 2. Neon at 100 customers assumes the compute stays inside or close to the free 100 CU-hours with autosuspend.

| Component | Idle $/month | At ~100 customers | Basis |
|---|---|---|---|
| Cloud Run `web`, `mcp`, `worker` | **0.00** | 2 to 12 | Free tier 2M requests, 180k vCPU-s, 360k GiB-s; overage $0.000024/vCPU-s, $0.0000025/GiB-s |
| Cloud Tasks | 0.00 | 0.00 | About 1M operations free [memory] |
| Cloud Scheduler (1 to 2 jobs) | 0.00 | 0.00 | 3 free jobs per billing account |
| Neon Postgres | 0.00 | 0 to 10 | Free plan, then Launch $0.106/CU-h and $0.35/GB-month |
| Secret Manager (about 12 secrets) | 0.30 | 0.40 | 6 free versions, then about $0.06 each [memory] |
| Artifact Registry (cleanup on) | 0.05 | 0.10 | 0.5 GB free, then about $0.10/GB [memory] |
| Cloud Logging and Monitoring | 0.00 | 0.00 to 1 | 50 GiB free |
| Uptime check (5 min, USA) | 0.00 | 0.00 | 1M executions free if still true [search] |
| Cloud DNS or Route 53 zone | **0.00** (Cloudflare) | 0.00 | Cloudflare Free DNS and proxy |
| Cloudflare Free (proxy, TLS, WAF) | 0.00 | 0.00 | |
| GitHub Actions deploys | 0.00 | 0.00 | Included $12 or public repo |
| Resend | 0.00 | 0.00 | 3,000/month, 100/day |
| Domain stillshoko.com (Route 53) | **1.25** | 1.25 | About $15/yr |
| **Subtotal: everything except turbopuffer** | **about 1.60** | **about 4 to 24** | |
| turbopuffer Launch minimum | **16.00** | 16 to 30+ | $16 minimum, usage above that [verified, https://turbopuffer.com/pricing] |
| Embedding API | 0.00 | 2 to 15+ | Not priced here. Depends on the model and token volume |
| **Total** | **about 17.60** | **about 22 to 70** | Cap is $20 |

### How much of the $20 is left

- At idle, with the domain ($1.25) and turbopuffer ($16) taken out, about **$2.75 remains**, of which this stack uses about $0.35. That leaves roughly **$2.40 of true headroom**.
- Strictly, GCP gets about $0.35, Neon and email get $0, and **turbopuffer gets $16 of the $20 (80%)**.
- At about 100 active customers the budget is not met on these assumptions. That is revenue-funded territory and expected. The point is that nothing in the GCP stack forces a re-architecture. Each piece moves along a metered price curve.

---

## Decisions recommended

1. **Region us-central1**, Tier 1, so the free tiers apply fully.
2. **Three Cloud Run services** (`web`, `mcp`, private `worker`), all scale-to-zero, `startup_cpu_boost` on, no min-instances, max-instances 3.
3. **Neon Free Postgres** as the database, pooled connection from Cloud Run, portable schema. **Fallbacks**: Neon Launch, then PlanetScale PS-5 at $5, then Cloud SQL (about $10+).
4. **Ingestion**: Cloud Tasks → private worker service with resumable 20 to 25 minute slices; one Cloud Scheduler "tick" job every 5 minutes with schedules stored in the database; webhook handler only verifies, dedupes and enqueues. Cloud Run Jobs only for rare multi-hour backfills.
5. **Cloudflare Free for DNS and proxy**, domain stays registered at Route 53, no hosted zone. Per-host Origin Rule to the run.app hostname. Origin-secret header. **MCP at `mcp.stillshoko.com`.**
6. **Do not use** Cloud Run domain mappings (Preview), Firebase Hosting in front (60 s timeout, Blaze) or the global ALB ($18.25/month).
7. **GitHub Actions with Workload Identity Federation** for build and deploy, not Cloud Build. Artifact Registry cleanup policy keeping 2 to 3 versions.
8. **Resend free** with a `send.` subdomain, SPF, DKIM, DMARC.
9. **Budget alert at $5 on GCP** via Terraform. **No billing-disable kill switch**. Optionally build the reversible scale-to-zero-max-instances variant later.
10. Terraform: flat layout, GCS state bucket in us-central1, local first apply, secrets values added by hand.

## Open risks

1. **turbopuffer's $16 minimum** consumes 80% of the cap and about $15 of the $30 one-time budget with the domain. Confirm how it is billed in the first month and whether any lower tier or credit exists. This is the single biggest threat.
2. **Neon Free hard stop**: exceeding 100 CU-hours suspends compute until next month. A sync-heavy month could take the product down. Alert early and be ready to move to Launch.
3. **Embedding costs** are unbudgeted and scale with every sync. Cap tokens per customer per day, and use content hashing to avoid re-embedding.
4. **Abuse cost**: max-instances does not bound the bill. Cloudflare rate limits plus the origin-secret header are the real defence. A direct hit on the `*.run.app` URL is possible if the header check is wrong.
5. **Cloudflare front on Cloud Run is not a Google-supported pattern.** Host and SNI behaviour, the proxy's roughly 100-second timeout for MCP streams and Origin Rule limits should be tested before launch. The escape hatch costs $18.25/month, which does not fit the budget today.
6. **Unverified GCP prices** (official pages truncated): Cloud SQL ($8 compute is third-party), Secret Manager, Artifact Registry, Cloud Tasks free quota, Cloud DNS, Spanner and AlloyDB minimums. None changes the recommendation, but re-check the ones on the final bill.
7. **Uptime check pricing** changed or may have changed on 2025-10-02. Check the first week's bill.
8. **Resend 100 emails/day** cap can block a burst of verifications and invitations.
9. **Cold start numbers** are estimates. Measure Next.js standalone on 1 vCPU with boost before committing to no min-instances.
10. **Cross-cloud latency** to Neon on AWS adds 15 to 30 ms per query. Batch queries on hot paths.
11. A Route 53 domain registration can leave an unnoticed $0.50/month hosted zone.

## Sources

- https://docs.cloud.google.com/free/docs/free-cloud-features
- https://cloud.google.com/run/pricing
- https://docs.cloud.google.com/run/docs/locations
- https://docs.cloud.google.com/run/docs/tips/general
- https://docs.cloud.google.com/run/docs/configuring/request-timeout
- https://docs.cloud.google.com/run/docs/configuring/task-timeout
- https://docs.cloud.google.com/run/docs/create-jobs
- https://docs.cloud.google.com/run/docs/mapping-custom-domains
- https://docs.cloud.google.com/tasks/docs/creating-http-target-tasks
- https://docs.cloud.google.com/scheduler/docs/overview
- https://cloud.google.com/scheduler/pricing
- https://cloud.google.com/load-balancing/pricing
- https://firebase.google.com/pricing
- https://firebase.google.com/docs/hosting/cloud-run
- https://docs.cloud.google.com/billing/docs/how-to/disable-billing-with-notifications
- https://cloud.google.com/products/observability/pricing
- https://docs.cloud.google.com/monitoring/uptime-checks
- https://www.bytebase.com/dbcost/cloudsql/instance/db-f1-micro/
- https://neon.com/pricing and https://neon.com/docs/connect/choose-connection
- https://supabase.com/pricing
- https://turso.tech/pricing
- https://www.cockroachlabs.com/pricing/
- https://planetscale.com/pricing
- https://turbopuffer.com/pricing
- https://resend.com/pricing, https://postmarkapp.com/pricing, https://www.mailgun.com/pricing/, https://aws.amazon.com/ses/pricing/, https://help.brevo.com/hc/en-us/articles/208580669
- https://aws.amazon.com/route53/pricing/
- https://developers.cloudflare.com/dns/zone-setups/full-setup/
- https://developers.cloudflare.com/rules/origin-rules/features/
- https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/advanced-settings/custom-origin/
- https://docs.github.com/en/billing/managing-billing-for-your-products/about-billing-for-github-actions
