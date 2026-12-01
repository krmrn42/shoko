# Spend

Caps: $30 to launch, $20 a month while there are no visitors.

**What the caps cover (owner's rule, 2026-11-22):** the $30 launch and $20 monthly caps apply to Shoko's product infrastructure only (Google Cloud, Neon, turbopuffer, Voyage, Resend, Stripe fees, the domain and DNS). AI agent usage for building and testing Shoko, including `claude -p` test runs against production, is a separate budget and is not counted in any total here. Those runs are listed once, without a total, under "AI agent usage (not counted)".

## One-time

| Date | Item | Amount | Status |
|---|---|---|---|
| 2026-11-22 | Domain `stillshoko.com` (Route 53), bought by the owner | about $15 (exact figure to confirm) | ✅ Done |
| 2026-11-23 | Stripe's fee on the owner's $5.00 live payment (Log) | $0.45 | ✅ Done |

Total spent so far: **about $15.45**; about $14.55 left of the $30 launch cap. ❌ Not verified: whether turbopuffer has billed its minimum; Google Cloud's cents above free tiers since 2026-11-22.

**Budget alerts** (free; [infra.md](infra.md), "Budgets", read by `release` 2026-11-27): $5 on project `stillshoko` (in Terraform), $10 on every project, $100 on Gemini API and Vertex AI. ❌ Who reads their emails, and whether any was sent, is not verified. The $5 budget sees Google Cloud only; the $20 cap covers more.

## Monthly run rate (expected at idle)

| Item | $/month | Basis |
|---|---|---|
| turbopuffer Launch plan minimum | 16.00 | Confirmed by the owner on 2026-11-22: Launch plan, $16 a month (owner action 2) |
| Domain, spread over the year | 1.25 | |
| Route 53 hosted zone | 0.50 | Created with the registration |
| Google Cloud (Cloud Run, Secret Manager, Artifact Registry, Scheduler) | about 0.79 | 17 enabled secret versions, 11 above the free 6: 11 x $0.06 = $0.66, plus Scheduler at most $0.10 and the registry (Log, 2026-11-22 to 2026-11-27). No billing data in the CLI |
| Neon, Resend free tiers | 0.00 | |
| **Total** | **about 18.54** | Against the $20 a month cap: about $1.46 of headroom |

**Usage-priced, not in the idle figure** ([unit-economics.md](unit-economics.md), inputs 5, 6 and 10): Voyage embedding past the free 200M tokens, on the card since 2026-11-23 (owner action 11), about $7.70 per GB indexed; Stripe's fees, taken from what customers pay.

## AI agent usage (not counted)

Separate budget (owner's rule above): never added to a total or compared with the caps. Model usage at list price as reported by the Claude Code CLI, on the owner's Claude account:

- 2026-11-22, release deploy: three `claude -p` calls for the client test, about $0.70.
- 2026-11-22, launch deploy: two `claude -p` runs, $1.01 ($0.59 for the search question, $0.41 for the call after the disconnect).
- 2026-11-22, second security review deploy: one `claude -p` run, $0.60.
- 2026-11-22, third security review deploy: one `claude -p` run, $0.57.
- 2026-11-22, custom domain verification: one `claude -p` run, $0.56 (4 turns); a second, after the disconnect, failed to start (its cost was not recorded).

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
  - Idle run rate unchanged: about $0.25 a month on Google Cloud. No billing data in the CLI yet; the $5 budget has sent no alert.
- 2026-11-22 — Launch deploy (`build/launch`, `555d7b3` then `5258fc6`) and its production verification. Created: one Cloud Logging exclusion ($0; it lowers ingestion). Nothing with a standing cost: no new service, queue, secret version, load balancer, NAT, connector or min instance; Neon stays on the free plan. Artifact Registry: 0.22 GB after two more releases (layers are shared between releases; the policy keeps 5 versions; free to 0.5 GB). What the verification cost, measured or bounded:
  - Voyage: four small public repositories embedded (escape-string-regexp three times at 5.4 KB, ansi-regex at 60 KB) and about 15 query embeddings: well inside the free token allowance, $0.00.
  - turbopuffer: four namespaces written, queried a few dozen times and deleted: under $0.01, inside the plan minimum.
  - Resend: 11 emails, all to `@resend.dev` test addresses (5 verification, 2 invitation, 1 reset, 3 "someone tried to create an account"): free tier, $0.00.
  - Cloud Run, Cloud Tasks, Scheduler, Cloud Logging: about 2,000 requests and a few CPU-minutes, inside the free tiers, $0.00. Images were built locally (no Cloud Build).
  - Stripe: nothing in live mode; the leftover test-mode webhook endpoint was deleted ($0).
  - Run rate unchanged: about $0.25 a month on Google Cloud (8 enabled secret versions: 2 above the free 6 = $0.12; Scheduler at most $0.10; registry within the free 0.5 GB) plus turbopuffer's minimum once confirmed (owner action 2). No billing data in the CLI yet; the $5 budget has sent no alert.
- 2026-11-22 — Deploy of the second security review's fixes (`0863cc6`, then `bcc6f02`, `e08bca3`, `7ad9bb2`, `cb96f5d`) and their production verification. Changed: worker ingress to internal, the WIF condition, two IAM bindings removed; nothing with a standing cost (no new service, queue, secret version, load balancer, NAT, connector or min instance; Neon stays on the free plan). Artifact Registry: 0.27 GB after five more releases (layers shared; the policy keeps 5 versions; free to 0.5 GB). What the verification cost, measured or bounded:
  - Voyage: about 420 KB of public repositories indexed (escape-string-regexp, ansi-regex, parts of ky, slick and You-Dont-Know-JS), the requests spent on batches and documents that were then deferred (the free-budget counter reserved 4.85 MB in all, counted before embedding), a few dozen query embeddings and seven calibration requests (about 25K tokens) to measure the token estimate: bounded at well under 2M tokens, inside the free allowance (200M), $0.00.
  - turbopuffer: six namespaces written, queried and deleted: under $0.01, inside the plan minimum.
  - Resend: 13 emails, all delivered to `@resend.dev` test addresses (6 verification, 4 invitations, 2 resets, 1 "someone tried to create an account"): free tier, $0.00.
  - Cloud Run, Cloud Tasks, Scheduler, Cloud Logging: a few thousand requests and a few CPU-minutes, inside the free tiers; images built locally (no Cloud Build): $0.00.
  - GitHub: unauthenticated API calls from Cloud Run only (no token), no rate-limit error seen: $0.00.
  - Run rate unchanged: about $0.25 a month on Google Cloud plus turbopuffer's minimum once confirmed (owner action 2), domain and hosted zone: about $18 a month against the $20 cap. Total spent so far about $15 against the $30 launch cap.
- 2026-11-22 — Custom domain DNS: four record sets added to the existing Route 53 hosted zone (apex A and AAAA, `www` and `mcp` CNAMEs). Route 53 bills per hosted zone (already counted, $0.50) and $0.40 per million queries; at no traffic that is $0.00. No domain mapping was created yet (they wait on verification, owner action 1c); Cloud Run domain mappings and their managed certificates cost $0 when they are. No load balancer: none exists, and the Compute Engine API is not even enabled in `stillshoko`. Run rate unchanged, total spent unchanged.
- 2026-11-22 — Deploy of `build/launch` at `81859e5` (third security review and its re-checks, activation, Stripe F5; migrations 0010 to 0012), two fix deploys (`2a38e83`, `872f2cd`) and the production verification, 18:24 to 19:30 UTC. Created nothing with a standing cost: no new service, queue, secret version, load balancer, NAT, connector or min instance; two new tables and three columns in Neon (free plan). Artifact Registry: 0.33 GB after the first of the three releases (layers shared; the policy keeps 5 versions; free to 0.5 GB; check it stays under 0.5 GB, above that it is $0.10 per GB a month). What the verification cost, measured or bounded:
  - Voyage: escape-string-regexp (5.4 KB) and part of `getify/You-Dont-Know-JS` (the grep fairness check; see infra.md) and a few dozen query embeddings: inside the free allowance, $0.00.
  - turbopuffer: two namespaces written, queried and deleted: under $0.01, inside the plan minimum.
  - Resend: about 35 emails, all to `@resend.dev` test addresses (27 verification, 3 invitations, 3 resets, 1 "someone tried to create an account", plus the fix re-checks): free tier, $0.00.
  - Cloud Run, Cloud Tasks, Scheduler, Cloud Logging: a few thousand requests, inside the free tiers; images built locally: $0.00.
  - Run rate unchanged: about $0.25 a month on Google Cloud plus turbopuffer's minimum once confirmed (owner action 2), domain and hosted zone: about $18 a month against the $20 cap. Total spent so far about $15 against the $30 launch cap.
- 2026-11-22 — Custom domain (`launch/domain`: mappings `ea5d111`, legal entity `39da04c`, URL switch `e108d22`) and its verification, 23:00 to 23:36 UTC. Created: three Cloud Run domain mappings with Google-managed certificates ($0; no load balancer). Route 53: no change (the records added at 17:09 already matched). No new service, queue, secret version, NAT, connector or min instance; Neon stays on the free plan. Artifact Registry: one more release (web rebuilt, mcp and worker layers shared); the policy keeps 5 versions; check it stays under the free 0.5 GB. What the verification cost, measured or bounded:
  - Voyage: escape-string-regexp (5.4 KB) and a few query embeddings: inside the free allowance, $0.00.
  - turbopuffer: one namespace written, queried and deleted: under $0.01, inside the plan minimum.
  - Resend: 2 emails to `@resend.dev` test addresses (one verification, plus the e2e script's): free tier, $0.00.
  - Cloud Run, Cloud Tasks, Scheduler, Cloud Logging: about a thousand requests, inside the free tiers; images built locally: $0.00.
  - Run rate unchanged: about $18 a month (turbopuffer $16 confirmed, domain and hosted zone, about $0.25 Google Cloud) against the $20 cap. Total spent so far about $15 against the $30 launch cap. The `claude -p` run is listed under "AI agent usage (not counted)".
- 2026-11-23 (02:36 to 03:00 UTC) — GitHub App deploys (`4f1ef56`, `f18d2b5`; PRs #25, #23, #26) and their verification. Created: three secret containers with one version each (`github-app-private-key`, `github-app-client-secret`, `github-app-webhook-secret`), three accessor bindings; destroyed the empty `github-token` container. Standing cost: **+$0.18 a month** (11 enabled secret versions, 5 above the free 6, 5 x $0.06 = $0.30, was $0.12). No new service, queue, load balancer or min instance. One throwaway account, one 13-document library and one agent created and deleted; about 5 KB embedded (Voyage's free allowance, not checked on its dashboard); six image builds pushed (the registry keeps the last 5 versions). GitHub App: free. Run rate now about $0.43 a month on Google Cloud; the total at idle is about $18.20 against the $20 cap.
- 2026-11-23 (03:30 to 04:02 UTC) — Voyage cap removed (`36b76fc`) and Stripe live billing turned on (`ba6e67f`), PR #28, and their verification. Created: two secret versions (`stripe-secret-key`, `stripe-webhook-secret`) and three accessor bindings. Standing cost: **+$0.12 a month** (13 enabled secret versions, 7 above the free 6, 7 x $0.06 = $0.42, was $0.30). No new service, queue, load balancer or min instance. Stripe: live products, prices, a meter, a portal configuration and a webhook endpoint ($0; Stripe has no monthly fee); no charge was made, so no fee; one $0 trial subscription for a throwaway customer is left and ends by itself on 2026-11-30. Voyage: the owner's first library (7.8 MB), `sindresorhus/ky` (1.2 MB), escape-string-regexp (5 KB), the limit check (about 90,000 tokens) and a few query embeddings: roughly 4M tokens by the 385M-per-GB estimate, inside the free 200M (not checked on Voyage's dashboard), $0.00; from now on usage past the free tokens is charged to the card. turbopuffer: three namespaces written, two of them deleted: inside the plan minimum. Resend: one verification email to a `@resend.dev` address. Six image builds pushed (the registry keeps the last 5 versions). Run rate now about $0.55 a month on Google Cloud; the total at idle is about $18.30 against the $20 cap.
- 2026-11-23 — Smoke-test secrets: two Secret Manager containers (`smoke-test-password`, `smoke-test-agent-key`) with one enabled version each, 2 x $0.06 = $0.12 a month; rotated key versions are destroyed, not disabled, so the count stays at 15. The smoke-test organization is on the free plan with a 12-byte library: $0.00 at turbopuffer and Voyage beyond the plan minimum. Each `scripts/smoke-prod.sh` run is a dozen MCP calls and one manual sync: $0.00. Idle estimate about $18.42.
- 2026-11-23 (07:05 to 07:50 UTC) — The owner's new Stripe key and first real payment; no deploy. Created by the owner: one secret version (`stripe-secret-key` v2), so 16 enabled versions, **+$0.06 a month** until v1 is destroyed after the next deploy (then back to 15 and about $18.42). One live payment of $5.00: Stripe's fee $0.45 (read from the balance transaction: amount 500, fee 45, net 455), which Stripe keeps when the $5.00 is refunded; a one-off, under "Stripe fees" in the caps. Planned, not created: an empty secret container `smoke-test-github-pat` ($0 without a version; $0.06 a month once the owner stores a token). The webhook loop (`scripts/smoke-prod.sh --webhook`) is a few GitHub API calls and one scheduled sync of a 12-byte library per run: $0.00.
- 2026-11-23 (08:10 to 08:27 UTC) — Deploy of `51d5833` (PR #44) and its verification. Created: one empty secret container `smoke-test-github-pat` ($0 without a version). Destroyed: version 1 of `stripe-secret-key` and version 1 of `smoke-test-password` (the owner had added a version 2 of each), so 15 enabled versions again: **no change**, idle estimate about $18.42. No new service, queue, load balancer or min instance. Stripe: one $0 trial subscription created and cancelled, one meter event of 0, two throwaway customers created and deleted, three unpaid Checkout sessions expired: no charge, no fee. One throwaway Shoko account created and deleted; one verification email.
- 2026-11-27 (07:03 to 07:17 UTC) — Deploy of `b6ae7b2` (connections, the redirect fix, sign-in with Google switched off) and its verification. Created: two empty secret containers `google-client-id` and `google-client-secret` ($0 without a version; **+$0.12 a month once the owner adds both versions**), still 15 enabled versions. Changed: the logging exclusion's filter ($0). No new service, queue, binding, load balancer or min instance: **no change**, idle estimate about $18.42. No Stripe action, no throwaway account, no email sent.
- 2026-11-27 (17:09 to 18:13 UTC) — Deploys of `d5b16e9` and `08c2e95` by the Deploy workflow and their verification. The owner's version 1 of `google-client-id` and `google-client-secret` (added 17:05) are mounted on web: 17 enabled secret versions, **+$0.12 a month**, idle estimate about $18.54. No new service, queue, binding, load balancer or min instance. Two workflow builds pushed (the registry keeps the last 5 versions). Two throwaway Shoko accounts (one with a second organization and one OAuth client) created and deleted (the client's removal not verified, [#152](https://github.com/krmrn42/shoko/issues/152)); two verification emails to `@resend.dev` addresses; one manual sync of the 12-byte smoke library. No Stripe action.
- 2026-11-27 (21:26 to 21:32 UTC) — Deploy of `c1c32db` (PR #154) by the Deploy workflow, the request-log exclusion changed by hand, and their verification. Changed: the exclusion's filter ($0; it stores slightly less). No new service, secret, binding or min instance: **no change**, idle estimate about $18.54. One manual sync of the 12-byte smoke library; no throwaway account, no email.
- 2026-11-27 — Moved here from the current state by the `librarian` ([#144](https://github.com/krmrn42/shoko/issues/144), size rule), word for word; each passage was written on or before the date it names and is superseded by the current state above:
  - The "Usage-priced" paragraph:

    > **Usage-priced since 2026-11-23, not in the idle figure:** the Voyage account has a payment method (owner action 11), so embedding past the free 200M tokens is charged to the card at $0.02 per million `voyage-4-lite` tokens (https://docs.voyageai.com/docs/pricing, read 2026-11-23: "$0.02" per million, "The first 200 million tokens" free), about $7.70 per GB of text indexed (kb/unit-economics.md, inputs 5 and 10); before, the account was held at 3 requests and 10,000 tokens a minute instead. Stripe is live: no monthly fee, 2.9% + $0.30 per card charge and 0.7% of billing volume (https://stripe.com/billing/pricing, not re-read today), taken from what customers pay.
  - `release`'s budget record (PR #162); the same budgets, with thresholds and recipients, are in infra.md, "Budgets":

    > **Budget alerts (read 2026-11-27, `gcloud billing budgets list`, nothing changed):** three budgets on billing account `019291-2CC1C9-145786`, each monthly, on actual spend with credits, alerting at 50%, 90% and 100%. Only the first is Shoko's and in Terraform (`infra/budget.tf`):
    >
    > | Budget | Amount | Scope | Extra threshold | In Terraform |
    > |---|---|---|---|---|
    > | "Shoko monthly" | $5 | project `stillshoko` | — | yes |
    > | "$10 Monthly Budget Alert" | $10 | every project on the account (3) | 150% | no |
    > | "GenAI" | $100 | Gemini API and Vertex AI, every project | — | no |
    >
    > None sets a notification rule, so Google's default applies: email to the billing account's administrators and users (2 users hold `roles/billing.admin`). ❌ Who reads those mails, and whether any budget has sent an alert, is not verified. The $5 budget watches Google Cloud in `stillshoko` only; the $20 cap covers more (see above). Budgets cost nothing.
  - The basis of the Google Cloud row in the run-rate table: "Estimate with arithmetic in the 2026-11-22, 2026-11-23 and 2026-11-27 log entries (17 secret versions since the owner's two Google versions on 2026-11-27, counted 18:00 UTC, 11 above the free 6: 11 x $0.06 = $0.66, plus Scheduler at most $0.10 and the registry; a 16th, the second `stripe-secret-key` version, existed for 80 minutes on 2026-11-23); no billing data in the CLI yet, and whether the $5 budget has sent an alert is not verified"
  - The row "| Neon, Cloudflare, Resend free tiers | 0.00 | |" (Cloudflare is not used: owner-actions.md, action 7, "Not needed"; D19).
  - The paragraph after the run-rate table:

    > Not in the idle figure: embedding cost (Voyage, $0.02 per million tokens after the free 200M: about $5.50 to $8.80 per GB indexed, central $7.70, kb/unit-economics.md) and research usage on the existing turbopuffer account (a few test writes and queries on 2026-11-21, well under a cent).
  - Replaced, not kept as current: "Total spent so far: **about $15** (the domain; every Google Cloud, Voyage, turbopuffer and Resend use so far is inside free tiers or the turbopuffer minimum, which has not been billed or confirmed yet). Against the $30 launch cap: about $15 left." (the Stripe fee of 2026-11-23 was missing, and the turbopuffer plan was confirmed by the owner on 2026-11-22, owner action 2).
- 2026-11-28 (02:05 to 02:21 UTC) — Deploy of `928d59d` (PR #155) by the Deploy workflow and its verification. Nothing created that stays: three throwaway Shoko accounts, each with a second organization, and five OAuth clients, all deleted (one client by the cascade only, not confirmed); three verification emails to `@resend.dev` addresses; one manual sync of the 12-byte smoke library. **No change**, idle estimate about $18.54.
- 2026-11-28 (02:58 to 03:07 UTC) — Deploy of `e67e7f3` (PR #200, test only) by the Deploy workflow and its verification. Nothing created; one manual sync of the 12-byte smoke library. **No change**, idle estimate about $18.54.
- 2026-11-28 (03:19 to 04:08 UTC) — Deploys of `bc3ee34` (PR #161) and `9c9ea0f` (PR #156) by the Deploy workflow and their verification. Nothing created; one manual sync of the 12-byte smoke library. **No change**, idle estimate about $18.54.
- 2026-11-30 (18:44 to 18:51 UTC) — The Deploy workflow's smoke test switched on ([#88](https://github.com/krmrn42/shoko/issues/88)), no deploy: one IAM binding (`deployer_reads_smoke_key`, $0) and the repository variable `DEPLOY_SMOKE` ($0). From now each Deploy run reads `smoke-test-agent-key` once ($0.03 per 10,000 accesses) and makes about ten MCP calls on the free-plan smoke account; no sync. One run of `scripts/smoke-prod.sh` without `--sync`. **No change**, idle estimate about $18.54.
- 2026-12-01 (22:30 to 22:33 UTC) — Deploy of `a1a90fd` (PR #231, no image content) by the Deploy workflow, smoke-tested by its own step, and its read-only verification. Nothing created but the run's three images; no sync. **No change**, idle estimate about $18.54.
