# Owner actions

Things only the owner can do. The build does not wait for these; each one unlocks the item in the last column.

| # | Action | Status | Unlocks |
|---|---|---|---|
| 1 | Buy `stillshoko.com` | ✅ Done 2026-11-22 (owner, Route 53; DNS is a Route 53 hosted zone) | The domain |
| 1b | Give an AWS profile that can edit the `stillshoko.com` hosted zone, or add the DNS records by hand when asked | ❌ Not started — records are listed below ("Custom domain: DNS records") | Pointing the domain at Cloud Run |
| 1c | Verify `stillshoko.com` for the Google account that runs Terraform (`shavkat.aynurin@gmail.com`); see step 1 below | ❌ Not started — re-checked 2026-11-22 13:00 UTC: `gcloud domains list-user-verified` lists only slipstreamai.dev and streetrace.ai; public DNS has no A, AAAA or CNAME for the apex, `www` or `mcp` yet | Cloud Run domain mappings (D19); everything else for the domain waits on this |
| 2 | Check the turbopuffer dashboard: is the plan Launch at $16/month? (Older listings say $64.) | ❌ Not started | Confirms the monthly budget holds |
| 3 | Neon account and project | ✅ Done — `NEON_API_KEY`, `NEON_ORG_ID` in the repo `.env`; project `damp-shape-40885855` (aws-us-east-2) is Shoko's | Production database |
| 4 | Voyage AI key | ✅ Done — `VOYAGEAI_API_KEY`, verified with `voyage-4-lite` at 512 dimensions | Embeddings |
| 5 | Resend account, key and domain | ✅ Done — full-access key; `stillshoko.com` verified | Verification, invitation and reset emails |
| 6 | Stripe account and keys | 🚧 In progress — test keys (`STRIPE_SK`, `STRIPE_PK`) and a live restricted key (`STRIPE_SK_LIVE`) present; details submitted, but Stripe has not enabled charges yet. Stripe Tax choice still open | Paid plans |
| 7 | Create a Cloudflare account if we choose it for DNS and TLS (D19) | ❌ Not started | Custom domain in front of Cloud Run |
| 8 | Legal entity name, address and contact email for the terms and privacy pages | ❌ Not started | Final legal pages |
| 9 | Optional: Google and GitHub OAuth apps for sign-in | ❌ Not started | One-click sign-in |
| 10 | Create a GitHub token for reading public repositories and store it (steps below, "GitHub token for public repositories") | ❌ Not started | 5,000 GitHub API calls an hour instead of 60 per Cloud Run IP; public-repo libraries larger than a few hundred files sync reliably |
| 11 | Add a payment method to the Voyage AI account, then remove the client-side cap (steps below, "Voyage payment method") | ❌ Not started | Embedding at full speed: today the worker paces itself to Voyage's 3 requests and 10,000 tokens a minute, so a first sync of a mid-sized repository takes hours |
| 12 | Stripe go-live (steps below, "Stripe go-live") | ❌ Not started — needs action 6 (charges enabled) first; the code runs without Stripe and keeps everyone on free | Paid plans in production |
| 13 | Create the `production` GitHub Environment in the repository settings with yourself as required reviewer | ❌ Not started | The deploy workflow (`.github/workflows/deploy.yml` runs only in that environment, and Workload Identity Federation accepts only it) |
| 13b | Protect `main` (Settings > Branches: require a pull request and no force pushes; or a ruleset) | ❌ Not started — second security review N12 | Only reviewed code reaches the deploy identity, which accepts any `main` push in `production` |
| 13c | After the next `terraform apply`: check that the 5-minute tick still answers 200 and a sync still runs (worker ingress is now internal, I-4) | ❌ Not started | Confirms Cloud Tasks and Scheduler reach internal ingress |

## Stripe go-live

From the billing build (D18) and the launch merge. Test mode was exercised on 2026-11-22 (`pnpm stripe:setup` against a placeholder URL; Upgrade reached Stripe Checkout under the CSP); live mode has never run.

1. Stripe must have enabled charges on the account (action 6). In the Stripe Dashboard (live mode): Settings → Payments → Payment methods: choose what Checkout offers (the API version refuses `payment_method_types`; the test account offered card, Klarna, Cash App and bank). Settings → Billing → Subscriptions and emails → "Manage failed payments": pick what happens after the last retry (cancel, or leave unpaid). Shoko follows the subscription either way and stops syncing 7 days after the first failure. Turn on Stripe's failed-payment emails to customers.
2. Decide Stripe Tax (research 4.3). Until registrations and the head-office address exist in Stripe, leave `stripe_automatic_tax = false`.
3. With the live key in your shell only (never echoed, never in a file in the repo): `STRIPE_SECRET_KEY=<live key> pnpm stripe:setup --base-url https://<web public URL> --secret-file <path outside the repo> --live`. It finds or creates the two products (`shoko_index`, `shoko_minimum`), the meter (`shoko_gb_days`), the $5 minimum price (billed in advance, lookup key `shoko_minimum_monthly_v1`), the graduated usage price (lookup key `shoko_weighted_gb_days_v2`; this is `STRIPE_PRICE_ID`), archives the old v1 usage price if there is one, the portal configuration and the webhook endpoint `<web>/api/stripe/webhook`, and prints only ids. Use the final public URL (after "Switch to the custom domain" if that comes first); a later URL change needs `--recreate-webhook`.
4. Store the secrets without echoing them: `gcloud secrets versions add stripe-secret-key --project stillshoko --data-file=-` (paste the live restricted key) and `gcloud secrets versions add stripe-webhook-secret --project stillshoko --data-file=<the secret file>` (the file holds `STRIPE_WEBHOOK_SECRET=…`; store only the value after `=`). Delete the secret file.
5. In `infra/variables.tf`: add `"stripe-secret-key"` and `"stripe-webhook-secret"` to `optional_secrets_ready`; set `stripe_price_id` and `stripe_portal_configuration_id` to the printed ids; bump `secret_generation`. Commit, `infra/deploy.sh <ref>`. web then mounts the key and webhook secret (checkout, portal, webhooks) and the worker the key (daily usage to the meter).
6. Check: Billing shows **Upgrade**; a real card upgrade on a throwaway organization reaches Checkout, returns "You are on the paid plan", the webhook delivery in the Stripe Dashboard shows 200, and the next day's tick reports usage (Dashboard → Billing → Meters). Cancel it in **Manage billing** afterwards.
7. Test mode leftovers from 2026-11-22: the test webhook endpoint `we_1UeZdLD6tyGJigzUATlJJJst` (pointing at `https://example.com/api/stripe/webhook`) was deleted with the test key on 2026-11-22; no test webhook endpoint remains. An expired test Checkout session remains (harmless).

## Custom domain: DNS records (D19)

Everything runs on `*.run.app` today (kb/infra.md). Add these in the Route 53 hosted zone for `stillshoko.com`, in this order. Do not remove or replace existing records: the apex already has Google Workspace MX, an SPF TXT and a `google-site-verification` TXT (for a different Google account), and Resend's records under `send` and `resend._domainkey`. There is no CAA record, so Google can issue certificates without one.

**Step 1 — domain verification (once).** Cloud Run only maps a domain that is verified for the Google account creating the mapping, and today it is not verified for `shavkat.aynurin@gmail.com` (`gcloud domains list-user-verified` lists only slipstreamai.dev and streetrace.ai). Either:

- A (DNS): run `gcloud domains verify stillshoko.com` signed in as `shavkat.aynurin@gmail.com`. It opens Search Console, which shows a TXT value. In Route 53, **edit the existing apex TXT record set and add a line** (a name has one TXT record set holding every value; replacing it would break Workspace and SPF):

  | Type | Name | Value | TTL |
  |---|---|---|---|
  | TXT | `stillshoko.com` | `"google-site-verification=<value Search Console shows>"` (added next to the two existing values) | 300 |

  Then click Verify in Search Console, and check: `gcloud domains list-user-verified` lists `stillshoko.com`.
- B (no DNS): in Search Console, signed in as the account that already verified the domain (probably `sh@stillshoko.com`), add `shavkat.aynurin@gmail.com` as an owner of the `stillshoko.com` property.

**Step 2 — create the mappings.** Set `domain_mappings_enabled` to `true` in `infra/variables.tf` (commit it), then `infra/deploy.sh <ref>`. Read the records each mapping asks for: `terraform -chdir=infra output domain_mapping_records`. They should be exactly these (Cloud Run's fixed values for us-central1 mappings; if the output differs, the output wins):

| Type | Name | Value | TTL |
|---|---|---|---|
| A | `stillshoko.com` | `216.239.32.21`, `216.239.34.21`, `216.239.36.21`, `216.239.38.21` (one record set, four values) | 300 |
| AAAA | `stillshoko.com` | `2001:4860:4802:32::15`, `2001:4860:4802:34::15`, `2001:4860:4802:36::15`, `2001:4860:4802:38::15` | 300 |
| CNAME | `www.stillshoko.com` | `ghs.googlehosted.com.` | 300 |
| CNAME | `mcp.stillshoko.com` | `ghs.googlehosted.com.` | 300 |

**Step 3 — wait for certificates**, usually 15 to 60 minutes after DNS resolves: `gcloud beta run domain-mappings describe --domain mcp.stillshoko.com --region us-central1 --project stillshoko` until `CertificateProvisioned` is True (or `curl -sI https://mcp.stillshoko.com/health`). Then follow "Switch to the custom domain" in kb/infra.md (a separate, breaking step for connected clients). That switch rebuilds the web image (`infra/deploy.sh` bakes the public URLs into the prerendered pages and tags web by them), and `www.stillshoko.com` then redirects permanently to `https://stillshoko.com`.

## GitHub token for public repositories

Shoko reads public repositories with its own token (never a person's or the machine's `gh` token). Without it GitHub allows 60 unauthenticated calls an hour per IP, shared by every Cloud Run instance behind the same egress.

1. Signed in to GitHub (any account; a bot account is fine), open Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token.
2. Name `shoko-public-read`, expiration 1 year (put the renewal date in a calendar), resource owner: your account, **Repository access: Public repositories (read-only)**. Add **no** permissions (the default "Metadata: read" is all it needs). It must not have access to any private repository or organization.
3. Store it in Secret Manager without echoing it: `gcloud secrets versions add github-token --project stillshoko --data-file=-`, paste, Enter, Ctrl-D.
4. In `infra/variables.tf` add `"github-token"` to `optional_secrets_ready`, bump `secret_generation`, commit, `infra/deploy.sh <ref>`. web (checks a repository when a library is added) and worker (syncs) then mount it as `GITHUB_TOKEN`.

## Voyage payment method

1. In the Voyage AI dashboard (project of the key in `.env`, `VOYAGEAI_PROJECT_ID`), Billing → add a payment method. The free token allowance still applies; past it `voyage-4-lite` costs about $5.50 per GB embedded (kb/spend.md).
2. Check the new limits on the dashboard's rate-limit page (they rise to the tier-1 limits).
3. In `infra/variables.tf` set `voyage_requests_per_minute` and `voyage_tokens_per_minute` to `null` (or to the new tier's numbers if you want the worker to stay under them), commit, `infra/deploy.sh <ref>`. That removes `VOYAGE_REQUESTS_PER_MINUTE` / `VOYAGE_TOKENS_PER_MINUTE` from the worker.

Secrets are never committed. They live in the git-ignored `.env` at the repo root (all accounts there are new and used only by Shoko) and in Secret Manager.
