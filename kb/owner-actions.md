# Owner actions

Things only the owner can do, ordered by what blocks the launch first (re-checked 2026-11-22 18:12 UTC, before the deploy of `81859e5`). The numbers are stable ids, not the order. The step-by-step runbook is [launch-checklist.md](launch-checklist.md).

| Order | # | Action | Status | Unlocks |
|---|---|---|---|---|
| 0 | 14 | Point this machine's application-default credentials at a live quota project: `gcloud auth application-default set-quota-project stillshoko` (and, if you like, `gcloud config set project` to something that exists; the agent does not change gcloud configuration) | ❌ Not started — found 2026-11-22 19:20 UTC: the ADC quota project and the default gcloud project, `krmrn-source`, are `DELETE_REQUESTED`, so `terraform init` fails ("bucket doesn't exist … project was not found"). The 19:27 deploy ran with `GOOGLE_CLOUD_QUOTA_PROJECT=stillshoko` set for that command only | `infra/deploy.sh` without the workaround |
| 1 | 1c | Verify `stillshoko.com` for the Google account that runs Terraform (`shavkat.aynurin@gmail.com`); see step 1 below. Quickest: in Search Console, signed in as the account that already verified the domain, add `shavkat.aynurin@gmail.com` as an owner (option B) | ❌ Not started — re-checked 2026-11-22 18:12 UTC: `gcloud domains list-user-verified` still lists only slipstreamai.dev and streetrace.ai, so the domain mappings were not attempted with the `81859e5` deploy. An agent tried the Site Verification API with the gcloud login: refused, the token has no `siteverification` scope (403 `ACCESS_TOKEN_SCOPE_INSUFFICIENT`) | Cloud Run domain mappings (D19); mappings, certificates and the URL switch wait on this |
| 2 | 1b | Add the DNS records in Route 53 | ✅ Done 2026-11-22 17:09 UTC — the owner gave the default AWS profile access to the hosted zone; an agent added apex A and AAAA and the `www` and `mcp` CNAMEs (CREATE only, existing 9 record sets untouched; details in kb/infra.md, "Custom domain"). Compare with the mappings' records once they exist | Certificates, then the URL switch (kb/infra.md) |
| 3 | 10 | Configure the Shoko GitHub App, make its secrets, install it on `stillshoko` (checklist below, "GitHub App"; replaces the GitHub token, D24) | ❌ Not started — the app `stillshoko` exists (id 5879629) and its private key is on the owner's machine; the client secret and webhook secret do not exist yet, the app has 0 installations (checked live 2026-11-22), and its callback, setup and webhook settings were not checked | Private and organization repositories through the app; 5,000 GitHub API calls an hour for public repositories instead of 60 per Cloud Run address shared by everyone |
| 4 | 11 | Add a payment method to the Voyage AI account, then remove the client-side cap (steps below, "Voyage payment method") | ❌ Not started | Embedding at full speed. Under today's 3 requests and 10K tokens a minute a mid-sized repository takes an hour or more, and documents needing more than about two minutes of that budget (prose over about 60 KB, SVG, base64 or CSV over about 20 KB) are deferred, so their library ends in error (seen 2026-11-22 with `kenwheeler/slick` and `getify/You-Dont-Know-JS`) |
| 5 | 13 | Create the `production` GitHub Environment (yourself as required reviewer, deployment branch `main`) and protect `main` (pull request required, no force push) — security review N12 | ❌ Not started | The deploy workflow (it runs only in that environment, and Workload Identity Federation accepts only it); closes N12 |
| 6 | — | Merge the "Shoko MVP" pull request (#16, `build/launch` into `main`), then close PRs #1 to #15, which it supersedes | ❌ Not started — opened 2026-11-22; since 18:25 UTC production runs its head `81859e5` (verified the same evening, kb/infra.md), so merging it makes `main` match production | `main` holds what production runs; the deploy workflow becomes dispatchable |
| 7 | 8 | Legal entity name, type, postal address and contact for the terms and privacy pages (`apps/web/app/(marketing)/_lib/site.ts`, `legal`); confirm Voyage's and Resend's processing region and retention on the subprocessors page | ❌ Not started | Final legal pages (the pages show a draft marker until then) |
| 8 | — | Mailboxes `hello@`, `support@` and `security@stillshoko.com` in Google Workspace (users or aliases) | ❌ Not checked — MX points to Google; the addresses appear on every page, in `security.txt` and in Shoko's From line | People can reach you |
| 9 | 6 | Stripe account and keys | 🚧 In progress — test keys (`STRIPE_SK`, `STRIPE_PK`) and a live restricted key (`STRIPE_SK_LIVE`) present; details submitted, but Stripe has not enabled charges yet. Stripe Tax choice still open | Paid plans |
| 10 | 12 | Stripe go-live (steps below, "Stripe go-live") | ❌ Not started — needs action 6 first; the code runs without Stripe and keeps everyone on free | Paid plans in production |
| 11 | — | First listings: official MCP registry, Anthropic Connectors Directory, Smithery, mcp.so (kb/research/go-to-market.md) | ❌ Not started — needs the domain | Discovery |
| 12 | 2 | Check the turbopuffer dashboard: is the plan Launch at $16/month? (Older listings say $64.) | ❌ Not started | Confirms the monthly budget holds (kb/spend.md) |
| — | 7 | Create a Cloudflare account if we choose it for DNS and TLS (D19) | ❌ Not needed unless Cloud Run domain mappings fall short | Custom domain in front of Cloud Run |
| — | 9 | Optional: Google and GitHub OAuth apps for sign-in | ❌ Not started | One-click sign-in |
| — | 1 | Buy `stillshoko.com` | ✅ Done 2026-11-22 (owner, Route 53; DNS is a Route 53 hosted zone) | The domain |
| — | 3 | Neon account and project | ✅ Done — `NEON_API_KEY`, `NEON_ORG_ID` in the repo `.env`; project `damp-shape-40885855` (aws-us-east-2) is Shoko's | Production database |
| — | 4 | Voyage AI key | ✅ Done — `VOYAGEAI_API_KEY`, verified with `voyage-4-lite` at 512 dimensions | Embeddings |
| — | 5 | Resend account, key and domain | ✅ Done — full-access key; `stillshoko.com` verified | Verification, invitation and reset emails |

## Stripe go-live

From the billing build (D18) and the launch merge. The whole paid path ran end to end in Stripe **test mode** on 2026-11-22 against the app running locally (Checkout, metering, renewals, failed payments to deletion, the portal, cancellation, re-subscribe, organization deletion, webhook robustness): see kb/infra.md, "Verified in Stripe test mode". Live mode has never run.

1. Stripe must have enabled charges on the account (action 6). In the Stripe Dashboard (live mode):
   - Settings → Payments → Payment methods: choose what Checkout offers (the API version refuses `payment_method_types`; the test account offers card, Klarna, Cash App and bank). Card only is the safe choice: Shoko's grace and non-payment steps were only exercised with cards.
   - Settings → Billing → Subscriptions and emails → "Manage failed payments": the retry schedule must end **within 14 days** of the first failure (the hide date counts from it), and after the last retry choose **cancel the subscription** or "mark unpaid". The test account's current setting retried 8 times, the last exactly 14 days after the first failure, then cancelled (`cancellation_details.reason` `payment_failed`), so the hide date fell on the ending itself; copy that schedule (or a shorter one) to live mode, which has its own settings. Shoko follows the subscription either way and stops syncing 7 days after the first failure.
   - Turn on Stripe's failed-payment and upcoming-renewal emails to customers.
   - Settings → Billing → Customer portal: nothing to set by hand; `pnpm stripe:setup` writes the configuration (cancel at period end, no plan switching, invoice history, card update).
2. Decide Stripe Tax (research 4.3). Until registrations and the head-office address exist in Stripe, leave `stripe_automatic_tax = false`.
3. With the live key in your shell only (never echoed, never in a file in the repo): `STRIPE_SECRET_KEY=<live key> pnpm stripe:setup --base-url https://<web public URL> --secret-file <path outside the repo> --live`. It finds or creates the two products (`shoko_index`, `shoko_minimum`), the meter (`shoko_gb_days`), the $5 minimum price (billed in advance, lookup key `shoko_minimum_monthly_v1`), the graduated usage price (lookup key `shoko_weighted_gb_days_v2`; this is `STRIPE_PRICE_ID`), archives the old v1 usage price if there is one, the portal configuration and the webhook endpoint `<web>/api/stripe/webhook`, and prints only ids. Use the final public URL (after "Switch to the custom domain" if that comes first); a later URL change needs `--recreate-webhook`.
4. Store the secrets without echoing them: `gcloud secrets versions add stripe-secret-key --project stillshoko --data-file=-` (paste the live restricted key) and `gcloud secrets versions add stripe-webhook-secret --project stillshoko --data-file=<the secret file>` (the file holds `STRIPE_WEBHOOK_SECRET=…`; store only the value after `=`). Delete the secret file.
5. In `infra/variables.tf`: add `"stripe-secret-key"` and `"stripe-webhook-secret"` to `optional_secrets_ready`; set `stripe_price_id` and `stripe_portal_configuration_id` to the printed ids; bump `secret_generation`. Commit, `infra/deploy.sh <ref>`. web then mounts the key and webhook secret (checkout, portal, webhooks) and the worker the key (daily usage to the meter).
6. Check: Billing shows **Upgrade**; a real card upgrade on a throwaway organization reaches Checkout ("$5.00 due today"), returns "You are on the paid plan", the webhook delivery in the Stripe Dashboard shows 200, and the next day's tick reports usage (Dashboard → Billing → Meters → `shoko_gb_days` → the customer). Cancel it in **Manage billing** afterwards (the $5 is not refunded; refund it by hand in the Dashboard if you want).
7. Test mode leftovers: none from the 2026-11-22 end-to-end run (its customers, subscriptions and test clocks were deleted; it created one webhook endpoint for the setup check and deleted it). The product, meter, both prices and the portal configuration stay in test mode on purpose. One older test customer, `cus_VfvVNJaLBaI3QP` (no subscription), predates the run and was left alone.

### Restricted live key: permissions

Stripe restricted keys are created in the Dashboard only (Developers → API keys → Create restricted key). These are the resources the code calls, taken from the calls the app made in the test-mode run (the run itself used the standard test secret key, so a restricted key's refusals were **not** exercised; check the first live call of each kind in the Dashboard's request log):

| Who | Calls | Permission |
|---|---|---|
| web (Upgrade) | `customers.create`, `checkout.sessions.create` / `retrieve`, `prices.list` (finds the minimum by lookup key) | Customers: Write; Checkout Sessions: Write; Prices: Read |
| web (Manage billing) | `billing_portal.sessions.create` | Customer portal: Write |
| web (webhook) | `subscriptions.retrieve`, `subscriptions.update` (billing threshold), `subscriptions.cancel` (a second subscription), `invoices.retrieve` | Subscriptions: Write; Invoices: Read |
| web (Upgrade after a failed plan, F5) | `invoices.list` (open and uncollectible) | Invoices: Read |
| web (organization deletion) | `subscriptions.retrieve` / `cancel` with `invoice_now`, `billing.meter_events.create` | Subscriptions: Write; Billing meter events: Write |
| worker (tick) | `billing.meter_events.create` | Billing meter events: Write |
| `pnpm stripe:setup` only | `products.*`, `billing.meters.*`, `prices.*`, `billing_portal.configurations.*`, `webhook_endpoints.*` | Products, Billing meters, Prices, Customer portal, Webhook endpoints: Write |

Give the runtime key (Secret Manager `stripe-secret-key`) only the first six rows. Run `pnpm stripe:setup --live` once with a key that also has the last row (a second restricted key, or the standard live secret key in your shell only), then revoke that key. Nothing else (charges, refunds, payouts, Connect) is needed.

## Custom domain: DNS records (D19)

Everything runs on `*.run.app` today (kb/infra.md). Status on 2026-11-22 17:15 UTC: step 1 ❌ not started (owner), step 2's DNS records ✅ added, the mappings themselves ❌ not created (they need step 1), step 3 ❌ not started. Add these in the Route 53 hosted zone for `stillshoko.com`, in this order. Do not remove or replace existing records: the apex already has Google Workspace MX, an SPF TXT and a `google-site-verification` TXT (for a different Google account), and Resend's records under `send` and `resend._domainkey`. There is no CAA record, so Google can issue certificates without one.

**Step 1 — domain verification (once).** Cloud Run only maps a domain that is verified for the Google account creating the mapping, and today it is not verified for `shavkat.aynurin@gmail.com` (`gcloud domains list-user-verified` lists only slipstreamai.dev and streetrace.ai). Either:

- A (DNS): run `gcloud domains verify stillshoko.com` signed in as `shavkat.aynurin@gmail.com`. It opens Search Console, which shows a TXT value. In Route 53, **edit the existing apex TXT record set and add a line** (a name has one TXT record set holding every value; replacing it would break Workspace and SPF):

  | Type | Name | Value | TTL |
  |---|---|---|---|
  | TXT | `stillshoko.com` | `"google-site-verification=<value Search Console shows>"` (added next to the two existing values) | 300 |

  Then click Verify in Search Console, and check: `gcloud domains list-user-verified` lists `stillshoko.com`.
- B (no DNS): in Search Console, signed in as the account that already verified the domain (probably `sh@stillshoko.com`; its token `google-site-verification=t3Uk…` is in the apex TXT), open the `stillshoko.com` Domain property, Settings → Users and permissions → Manage property owners → Add an owner: `shavkat.aynurin@gmail.com`.
- C (agent finishes it): `gcloud auth application-default login --scopes=openid,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/siteverification` as `shavkat.aynurin@gmail.com` (`gcloud auth login` has no `--scopes`; Terraform keeps working because `cloud-platform` stays in the list); an agent can then get the TXT value through the Site Verification API, add it to the apex TXT set and insert the verification itself.

**Step 2 — create the mappings.** Set `domain_mappings_enabled` to `true` in `infra/variables.tf` (commit it), then `infra/deploy.sh <ref>`. Read the records each mapping asks for: `terraform -chdir=infra output domain_mapping_records`. They should be exactly these (Cloud Run's fixed values for us-central1 mappings; if the output differs, the output wins):

| Type | Name | Value | TTL |
|---|---|---|---|
| A | `stillshoko.com` | `216.239.32.21`, `216.239.34.21`, `216.239.36.21`, `216.239.38.21` (one record set, four values) | 300 |
| AAAA | `stillshoko.com` | `2001:4860:4802:32::15`, `2001:4860:4802:34::15`, `2001:4860:4802:36::15`, `2001:4860:4802:38::15` | 300 |
| CNAME | `www.stillshoko.com` | `ghs.googlehosted.com.` | 300 |
| CNAME | `mcp.stillshoko.com` | `ghs.googlehosted.com.` | 300 |

**Step 3 — wait for certificates**, usually 15 to 60 minutes after DNS resolves: `gcloud beta run domain-mappings describe --domain mcp.stillshoko.com --region us-central1 --project stillshoko` until `CertificateProvisioned` is True (or `curl -sI https://mcp.stillshoko.com/health`). Then follow "Switch to the custom domain" in kb/infra.md (a separate, breaking step for connected clients). That switch rebuilds the web image (`infra/deploy.sh` bakes the public URLs into the prerendered pages and tags web by them), and `www.stillshoko.com` then redirects permanently to `https://stillshoko.com`.

## GitHub App

D24. Replaces "GitHub token for public repositories" (no token is created any more). Each line is a setting on https://github.com/organizations/stillshoko/settings/apps/stillshoko and its required value. Paths are fixed by the code; the host is the web public URL. Until the custom-domain switch production is `https://web-671821410117.us-central1.run.app`: GitHub takes up to 10 callback URLs, so add both hosts there, but the Setup URL and Webhook URL take one each, so set them to the host production uses and change them at the switch.

| Setting (GitHub App page) | Value |
|---|---|
| GitHub App name / Homepage URL | `StillShoko` (as is) / `https://stillshoko.com` |
| Callback URL | `https://stillshoko.com/api/github/callback`, and until the switch also `https://web-671821410117.us-central1.run.app/api/github/callback`. Nothing else (no localhost on the production app; make a separate development app for local testing) |
| Expire user authorization tokens | On (Shoko revokes the token right after use anyway) |
| Request user authorization (OAuth) during installation | **Off.** When on, GitHub disables the Setup URL and authorizes without Shoko's PKCE challenge; Shoko starts the authorization itself from the Setup URL |
| Enable Device Flow | Off |
| Setup URL | `https://stillshoko.com/api/github/setup` (until the switch: `https://web-671821410117.us-central1.run.app/api/github/setup`) |
| Redirect on update | On (after someone adds repositories to the installation, they come back to Shoko's picker) |
| Webhook: Active | On |
| Webhook URL | `https://stillshoko.com/api/github/webhook` (until the switch: the run.app host, same path) |
| Webhook secret | The content of `~/.config/shoko/github-app-webhook-secret` (generated in kb/infra.md, "GitHub App", step 3; paste it, do not retype it) |
| SSL verification | Enabled |
| Repository permissions | **Contents: Read-only** and **Metadata: Read-only**, nothing else (checked live 2026-11-22: exactly these). Organization and account permissions: none |
| Subscribe to events | None needed: `installation` and `installation_repositories` reach every app without subscribing |
| Where can this GitHub App be installed? | **Any account** (customers install it on their own accounts and organizations) |
| Client secrets | "Generate a new client secret", copy it once into `~/.config/shoko/github-app-client-secret` with the `read -rs` command in kb/infra.md step 3 |
| Private keys | Keep the one at `~/Downloads/stillshoko.2026-11-22.private-key.pem` (uploaded from that path in kb/infra.md step 4); never copy it into the repository |

Secrets to make (files, never chat or the repository): `~/.config/shoko/github-app-webhook-secret` (`openssl rand -hex 32`), `~/.config/shoko/github-app-client-secret` (from GitHub), and the existing `.pem`. Upload with the exact commands in kb/infra.md, "GitHub App", step 4.

Install it on `stillshoko`, for Shoko's own reads of public repositories (rate limit only):

1. If the organization has no public repository, create one (for example `stillshoko/public-access`, public, with a README). The installation must cover at least one repository, and **only public ones**: the worker refuses to use an installation set to "All repositories" or covering any private or internal repository, and reads public repositories unauthenticated instead (logged as `github-own-installation`).
2. https://github.com/apps/stillshoko/installations/new, choose `stillshoko`, **Only select repositories**, pick that one public repository, Install. Never select a private repository here.
3. Note the installation id from the URL it lands on (`.../settings/installations/<id>`) and set `github_app_own_installation_id = "<id>"` in `infra/variables.tf` (kb/infra.md step 6).

## Voyage payment method

1. In the Voyage AI dashboard (project of the key in `.env`, `VOYAGEAI_PROJECT_ID`), Billing → add a payment method. The free token allowance still applies; past it `voyage-4-lite` costs about $5.50 per GB embedded (kb/spend.md).
2. Check the new limits on the dashboard's rate-limit page (they rise to the tier-1 limits).
3. In `infra/variables.tf` set `voyage_requests_per_minute` and `voyage_tokens_per_minute` to `null` (or to the new tier's numbers if you want the worker to stay under them), commit, `infra/deploy.sh <ref>`. That removes `VOYAGE_REQUESTS_PER_MINUTE` / `VOYAGE_TOKENS_PER_MINUTE` from the worker.

Secrets are never committed. They live in the git-ignored `.env` at the repo root (all accounts there are new and used only by Shoko) and in Secret Manager.
