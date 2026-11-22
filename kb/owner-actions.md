# Owner actions

Things only the owner can do. The build does not wait for these; each one unlocks the item in the last column.

| # | Action | Status | Unlocks |
|---|---|---|---|
| 1 | Say which AWS profile buys `stillshoko.com`, or grant the default identity `route53domains:*` and `route53:*` | ❌ Not started | The domain (about $15) |
| 2 | Check the turbopuffer dashboard: is the plan Launch at $16/month? (Older listings say $64.) | ❌ Not started | Confirms the monthly budget holds |
| 3 | Create a Neon account and project (free), give the pooled connection string | ❌ Not started | Production database |
| 4 | Create a Voyage AI key | ❌ Not started | Cheap embeddings; until then Vertex is used at about 7x the price |
| 5 | Create a Resend account and key; add its DNS records once the domain exists | ❌ Not started | Verification, invitation and reset emails |
| 6 | Create a Stripe account; give restricted keys; choose Stripe Tax or not | ❌ Not started | Paid plans |
| 7 | Create a Cloudflare account if we choose it for DNS and TLS (D19) | ❌ Not started | Custom domain in front of Cloud Run |
| 8 | Legal entity name, address and contact email for the terms and privacy pages | ❌ Not started | Final legal pages |
| 9 | Optional: Google and GitHub OAuth apps for sign-in | ❌ Not started | One-click sign-in |

Secrets are never pasted into the repo. Put them in `~/.env` next to `TURBOPUFFER_API_KEY`, or straight into Secret Manager.
