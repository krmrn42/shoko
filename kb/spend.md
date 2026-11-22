# Spend

Caps: $30 to launch, $20 a month while there are no visitors.

## One-time

| Date | Item | Amount | Status |
|---|---|---|---|
| 2026-11-22 | Domain `stillshoko.com` (Route 53), bought by the owner | about $15 (exact figure to confirm) | ✅ Done |

Total spent so far: **about $15** (the domain; every Google Cloud, Voyage, turbopuffer and Resend use so far is inside free tiers or the turbopuffer minimum, which has not been billed or confirmed yet). Against the $30 launch cap: about $15 left.

## Monthly run rate (expected at idle)

| Item | $/month | Basis |
|---|---|---|
| turbopuffer Launch plan minimum | 16.00 | From research; plan not yet confirmed on the dashboard |
| Domain, spread over the year | 1.25 | |
| Route 53 hosted zone | 0.50 | Created with the registration |
| Google Cloud (Cloud Run, Secret Manager, Artifact Registry, Scheduler) | about 0.25 | Estimate with arithmetic in the 2026-11-22 log entries; no billing data in the CLI yet, and the $5 budget has sent no alert |
| Neon, Cloudflare, Resend free tiers | 0.00 | |
| **Total** | **about 18.00** | Against the $20 a month cap: about $2 of headroom, most of it depending on turbopuffer's plan (owner action 2) |

Not in the idle figure: embedding cost (about $5.50 per GB indexed with Voyage) and research usage on the existing turbopuffer account (a few test writes and queries on 2026-11-21, well under a cent).

## Log

- 2026-11-21 — Created private GitHub repo `krmrn42/shoko` ($0). turbopuffer research ran a few small test writes; all test namespaces deleted.
- 2026-11-21 — Created Google Cloud project `stillshoko` (number 671821410117), billing linked, $5/month budget with alerts. Created via Terraform: state bucket, Artifact Registry repo, Cloud Tasks queue, 5 service accounts, Workload Identity Federation, 9 Secret Manager containers (3 with one generated version each), 15 enabled APIs. No Cloud Run service, load balancer, NAT, connector or database. Expected Google Cloud idle cost, with arithmetic:
  - Secret Manager: 3 active versions now, free tier covers 6, so $0.00. With all 9 filled: 3 x $0.06 = $0.18.
  - Artifact Registry: free to 0.5 GB; three images of about 0.2 GB each = 0.6 GB, 0.1 GB x $0.10 = $0.01.
  - Cloud Scheduler: first 3 jobs per billing account free; if the other projects already use them, 1 job = $0.10 (not created yet).
  - State bucket (KBs, us-central1), Cloud Tasks, budgets, WIF, service accounts, APIs: $0.00. Cloud Run at zero traffic and min 0: $0.00.
  - Total: $0.00 now; about $0.30 once everything is filled and deployed. Matches the $0.35 line above.
- 2026-11-22 — First production deploy (phase 5). Created: Cloud Run services `web`, `mcp`, `worker` (min 0, max 3, request-based billing), Cloud Run job `migrate`, Scheduler job `worker-tick` (paused), secret `api-key-pepper`, 5 new secret versions (database-url, turbopuffer, Voyage, Resend, pepper), first images (about 210 MB compressed per release). Neon project `damp-shape-40885855` used on the free plan ($0, scale to zero after 5 minutes). One Resend test email ($0, free tier). No load balancer, NAT, VPC connector or min instances. Expected Google Cloud cost per month at idle:
  - Cloud Run services and job: $0.00. Request-based billing, min 0; test traffic and a few migration runs are far inside the free tier (180,000 vCPU-s, 360,000 GiB-s, 2 million requests per month).
  - Secret Manager: 8 enabled versions (database-url, better-auth-secret, api-key-pepper, token-encryption-key, turbopuffer, Voyage, Resend, worker-shared-secret); 6 are free, so 2 x $0.06 = $0.12. Access calls (about 7 per instance start) stay under the 10,000 free.
  - Artifact Registry: 0.21 GB now (free to 0.5 GB). The cleanup policy keeps 5 versions, so at most about 1.05 GB: (1.05 - 0.5) x $0.10 = $0.06.
  - Cloud Scheduler: 1 job (paused); the first 3 jobs per billing account are free, and this account has other projects, so count $0.10 at most.
  - Egress from Cloud Run to Neon in AWS us-east-2 and to vendors: kilobytes per request, under the 1 GB free.
  - Logging: well under the 50 GB free.
  - Total: about $0.12 now, at most about $0.28 later. Rounded to $0.25 in the table.
  - Actual billing: none visible from the CLI yet (no billing export; the "Shoko monthly" $5 budget exists and has sent no alert). Check the console's Billing reports after a few days.
- 2026-11-22 — Release deploy of the full product (`build/release`) and the production test. Created: secret container `github-token` (no version, $0), Cloud Tasks queue `sync-jobs-free` ($0 idle), two queue IAM bindings; the Scheduler tick is now enabled (one job, as counted before: at most $0.10 a month); removed 7 secret reader bindings ($0). No load balancer, NAT, VPC connector or min instances; Neon stays on the free plan. Artifact Registry holds 0.18 GB after the release (layers are shared between releases; free to 0.5 GB). What the production test cost, measured or bounded:
  - Voyage: one 13-file repository (5.4 KB of text, a few thousand tokens) plus about ten query embeddings, and the same again for the local Voyage pass: inside Voyage's free token allowance, $0.00.
  - turbopuffer: two small namespaces written, queried a few dozen times and deleted: well under $0.01, inside the plan minimum.
  - Resend: three emails to `@resend.dev` test addresses (invitation, password reset): free tier, $0.00.
  - Cloud Run, Cloud Tasks, Scheduler, logging: a few hundred requests and a few CPU-minutes, inside the free tiers, $0.00.
  - Claude Code runs used for the client test (three `claude -p` calls, about $0.70 of model usage at list price) are on the owner's Claude account, not Shoko's bill.
  - Idle run rate unchanged: about $0.25 a month on Google Cloud. No billing data in the CLI yet; the $5 budget has sent no alert.
- 2026-11-22 — Launch deploy (`build/launch`, `555d7b3` then `5258fc6`) and its production verification. Created: one Cloud Logging exclusion ($0; it lowers ingestion). Nothing with a standing cost: no new service, queue, secret version, load balancer, NAT, connector or min instance; Neon stays on the free plan. Artifact Registry: 0.22 GB after two more releases (layers are shared between releases; the policy keeps 5 versions; free to 0.5 GB). What the verification cost, measured or bounded:
  - Voyage: four small public repositories embedded (escape-string-regexp three times at 5.4 KB, ansi-regex at 60 KB) and about 15 query embeddings: well inside the free token allowance, $0.00.
  - turbopuffer: four namespaces written, queried a few dozen times and deleted: under $0.01, inside the plan minimum.
  - Resend: 11 emails, all to `@resend.dev` test addresses (5 verification, 2 invitation, 1 reset, 3 "someone tried to create an account"): free tier, $0.00.
  - Cloud Run, Cloud Tasks, Scheduler, Cloud Logging: about 2,000 requests and a few CPU-minutes, inside the free tiers, $0.00. Images were built locally (no Cloud Build).
  - Claude Code for the client test: two `claude -p` runs, $1.01 of model usage at list price as reported by the CLI ($0.59 for the search question, $0.41 for the call after the disconnect), on the owner's Claude account, not Shoko's bill.
  - Stripe: nothing in live mode; the leftover test-mode webhook endpoint was deleted ($0).
  - Run rate unchanged: about $0.25 a month on Google Cloud (8 enabled secret versions: 2 above the free 6 = $0.12; Scheduler at most $0.10; registry within the free 0.5 GB) plus turbopuffer's minimum once confirmed (owner action 2). No billing data in the CLI yet; the $5 budget has sent no alert.
- 2026-11-22 — Deploy of the second security review's fixes (`0863cc6`, then `bcc6f02`, `e08bca3`, `7ad9bb2`, `cb96f5d`) and their production verification. Changed: worker ingress to internal, the WIF condition, two IAM bindings removed; nothing with a standing cost (no new service, queue, secret version, load balancer, NAT, connector or min instance; Neon stays on the free plan). Artifact Registry: 0.27 GB after five more releases (layers shared; the policy keeps 5 versions; free to 0.5 GB). What the verification cost, measured or bounded:
  - Voyage: about 420 KB of public repositories indexed (escape-string-regexp, ansi-regex, parts of ky, slick and You-Dont-Know-JS), the requests spent on batches and documents that were then deferred (the free-budget counter reserved 4.85 MB in all, counted before embedding), a few dozen query embeddings and seven calibration requests (about 25K tokens) to measure the token estimate: bounded at well under 2M tokens, inside the free allowance (200M), $0.00.
  - turbopuffer: six namespaces written, queried and deleted: under $0.01, inside the plan minimum.
  - Resend: 13 emails, all delivered to `@resend.dev` test addresses (6 verification, 4 invitations, 2 resets, 1 "someone tried to create an account"): free tier, $0.00.
  - Cloud Run, Cloud Tasks, Scheduler, Cloud Logging: a few thousand requests and a few CPU-minutes, inside the free tiers; images built locally (no Cloud Build): $0.00.
  - GitHub: unauthenticated API calls from Cloud Run only (no token), no rate-limit error seen: $0.00.
  - Claude Code for the client test: one `claude -p` run, $0.60 of model usage at list price as reported by the CLI, on the owner's Claude account, not Shoko's bill.
  - Run rate unchanged: about $0.25 a month on Google Cloud plus turbopuffer's minimum once confirmed (owner action 2), domain and hosted zone: about $18 a month against the $20 cap. Total spent so far about $15 against the $30 launch cap.
- 2026-11-22 — Custom domain DNS: four record sets added to the existing Route 53 hosted zone (apex A and AAAA, `www` and `mcp` CNAMEs). Route 53 bills per hosted zone (already counted, $0.50) and $0.40 per million queries; at no traffic that is $0.00. No domain mapping was created yet (they wait on verification, owner action 1c); Cloud Run domain mappings and their managed certificates cost $0 when they are. No load balancer: none exists, and the Compute Engine API is not even enabled in `stillshoko`. Run rate unchanged, total spent unchanged.
- 2026-11-22 — Deploy of `build/launch` at `81859e5` (third security review and its re-checks, activation, Stripe F5; migrations 0010 to 0012), two fix deploys (`2a38e83`, `872f2cd`) and the production verification, 18:24 to 19:30 UTC. Created nothing with a standing cost: no new service, queue, secret version, load balancer, NAT, connector or min instance; two new tables and three columns in Neon (free plan). Artifact Registry: 0.33 GB after the first of the three releases (layers shared; the policy keeps 5 versions; free to 0.5 GB; check it stays under 0.5 GB, above that it is $0.10 per GB a month). What the verification cost, measured or bounded:
  - Voyage: escape-string-regexp (5.4 KB) and part of `getify/You-Dont-Know-JS` (the grep fairness check; see infra.md) and a few dozen query embeddings: inside the free allowance, $0.00.
  - turbopuffer: two namespaces written, queried and deleted: under $0.01, inside the plan minimum.
  - Resend: about 35 emails, all to `@resend.dev` test addresses (27 verification, 3 invitations, 3 resets, 1 "someone tried to create an account", plus the fix re-checks): free tier, $0.00.
  - Cloud Run, Cloud Tasks, Scheduler, Cloud Logging: a few thousand requests, inside the free tiers; images built locally: $0.00.
  - Claude Code for the client test: one `claude -p` run, $0.57 of model usage at list price as reported by the CLI, on the owner's Claude account, not Shoko's bill.
  - Run rate unchanged: about $0.25 a month on Google Cloud plus turbopuffer's minimum once confirmed (owner action 2), domain and hosted zone: about $18 a month against the $20 cap. Total spent so far about $15 against the $30 launch cap.
