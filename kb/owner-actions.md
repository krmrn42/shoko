# Owner actions

Things only the owner can do. The build does not wait for these; each one unlocks the item in the last column.

| # | Action | Status | Unlocks |
|---|---|---|---|
| 1 | Buy `stillshoko.com` | ✅ Done 2026-11-22 (owner, Route 53; DNS is a Route 53 hosted zone) | The domain |
| 1b | Give an AWS profile that can edit the `stillshoko.com` hosted zone, or add the DNS records by hand when asked | ❌ Not started | Pointing the domain at Cloud Run |
| 2 | Check the turbopuffer dashboard: is the plan Launch at $16/month? (Older listings say $64.) | ❌ Not started | Confirms the monthly budget holds |
| 3 | Neon account and project | ✅ Done — `NEON_API_KEY`, `NEON_ORG_ID` in the repo `.env`; project `damp-shape-40885855` (aws-us-east-2) is Shoko's | Production database |
| 4 | Voyage AI key | ✅ Done — `VOYAGEAI_API_KEY`, verified with `voyage-4-lite` at 512 dimensions | Embeddings |
| 5 | Resend account, key and domain | ✅ Done — full-access key; `stillshoko.com` verified | Verification, invitation and reset emails |
| 6 | Stripe account and keys | 🚧 In progress — test keys (`STRIPE_SK`, `STRIPE_PK`) and a live restricted key (`STRIPE_SK_LIVE`) present; details submitted, but Stripe has not enabled charges yet. Stripe Tax choice still open | Paid plans |
| 7 | Create a Cloudflare account if we choose it for DNS and TLS (D19) | ❌ Not started | Custom domain in front of Cloud Run |
| 8 | Legal entity name, address and contact email for the terms and privacy pages | ❌ Not started | Final legal pages |
| 9 | Optional: Google and GitHub OAuth apps for sign-in | ❌ Not started | One-click sign-in |

Secrets are never committed. They live in the git-ignored `.env` at the repo root (all accounts there are new and used only by Shoko) and in Secret Manager.
