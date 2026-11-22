# Spend

Caps: $30 to launch, $20 a month while there are no visitors.

## One-time

| Date | Item | Amount | Status |
|---|---|---|---|
| 2026-11-22 | Domain `stillshoko.com` (Route 53), bought by the owner | about $15 (exact figure to confirm) | ✅ Done |

Total spent so far: **about $15**.

## Monthly run rate (expected at idle)

| Item | $/month | Basis |
|---|---|---|
| turbopuffer Launch plan minimum | 16.00 | From research; plan not yet confirmed on the dashboard |
| Domain, spread over the year | 1.25 | |
| Route 53 hosted zone | 0.50 | Created with the registration |
| Google Cloud (Cloud Run, Secret Manager, Artifact Registry) | about 0.35 | Estimate; several pricing pages could not be verified |
| Neon, Cloudflare, Resend free tiers | 0.00 | |
| **Total** | **about 18.10** | |

Not in the idle figure: embedding cost (about $5.50 per GB indexed with Voyage) and research usage on the existing turbopuffer account (a few test writes and queries on 2026-11-21, well under a cent).

## Log

- 2026-11-21 — Created private GitHub repo `krmrn42/shoko` ($0). turbopuffer research ran a few small test writes; all test namespaces deleted.
- 2026-11-21 — Created Google Cloud project `stillshoko` (number 671821410117), billing linked, $5/month budget with alerts. Created via Terraform: state bucket, Artifact Registry repo, Cloud Tasks queue, 5 service accounts, Workload Identity Federation, 9 Secret Manager containers (3 with one generated version each), 15 enabled APIs. No Cloud Run service, load balancer, NAT, connector or database. Expected Google Cloud idle cost, with arithmetic:
  - Secret Manager: 3 active versions now, free tier covers 6, so $0.00. With all 9 filled: 3 x $0.06 = $0.18.
  - Artifact Registry: free to 0.5 GB; three images of about 0.2 GB each = 0.6 GB, 0.1 GB x $0.10 = $0.01.
  - Cloud Scheduler: first 3 jobs per billing account free; if the other projects already use them, 1 job = $0.10 (not created yet).
  - State bucket (KBs, us-central1), Cloud Tasks, budgets, WIF, service accounts, APIs: $0.00. Cloud Run at zero traffic and min 0: $0.00.
  - Total: $0.00 now; about $0.30 once everything is filled and deployed. Matches the $0.35 line above.
