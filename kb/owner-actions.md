# Owner actions

Things only the owner can do. The build does not wait for these; each one unlocks the item in the last column.

| # | Action | Status | Unlocks |
|---|---|---|---|
| 1 | Buy `stillshoko.com` | ✅ Done 2026-11-22 (owner, Route 53; DNS is a Route 53 hosted zone) | The domain |
| 1b | Give an AWS profile that can edit the `stillshoko.com` hosted zone, or add the DNS records by hand when asked | ❌ Not started — records are listed below ("Custom domain: DNS records") | Pointing the domain at Cloud Run |
| 1c | Verify `stillshoko.com` for the Google account that runs Terraform (`shavkat.aynurin@gmail.com`); see step 1 below | ❌ Not started | Cloud Run domain mappings (D19) |
| 2 | Check the turbopuffer dashboard: is the plan Launch at $16/month? (Older listings say $64.) | ❌ Not started | Confirms the monthly budget holds |
| 3 | Neon account and project | ✅ Done — `NEON_API_KEY`, `NEON_ORG_ID` in the repo `.env`; project `damp-shape-40885855` (aws-us-east-2) is Shoko's | Production database |
| 4 | Voyage AI key | ✅ Done — `VOYAGEAI_API_KEY`, verified with `voyage-4-lite` at 512 dimensions | Embeddings |
| 5 | Resend account, key and domain | ✅ Done — full-access key; `stillshoko.com` verified | Verification, invitation and reset emails |
| 6 | Stripe account and keys | 🚧 In progress — test keys (`STRIPE_SK`, `STRIPE_PK`) and a live restricted key (`STRIPE_SK_LIVE`) present; details submitted, but Stripe has not enabled charges yet. Stripe Tax choice still open | Paid plans |
| 7 | Create a Cloudflare account if we choose it for DNS and TLS (D19) | ❌ Not started | Custom domain in front of Cloud Run |
| 8 | Legal entity name, address and contact email for the terms and privacy pages | ❌ Not started | Final legal pages |
| 9 | Optional: Google and GitHub OAuth apps for sign-in | ❌ Not started | One-click sign-in |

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

**Step 3 — wait for certificates**, usually 15 to 60 minutes after DNS resolves: `gcloud beta run domain-mappings describe --domain mcp.stillshoko.com --region us-central1 --project stillshoko` until `CertificateProvisioned` is True (or `curl -sI https://mcp.stillshoko.com/health`). Then follow "Switch to the custom domain" in kb/infra.md (a separate, breaking step for connected clients).

Secrets are never committed. They live in the git-ignored `.env` at the repo root (all accounts there are new and used only by Shoko) and in Secret Manager.
