# Unit economics

Cost and gross margin per GB-month at each sync frequency, the one-time cost of indexing a GB, and the worst cases on the free tier. Written 2026-11-22 during the billing build.

Every input is tagged:

- **[P]** published price, with the URL it came from (read 2026-11-22);
- **[M]** measured, with where;
- **[A]** assumed, with the reason. Change an [A] and the tables move; the formulas are given so they can be recomputed.

"1 GB" is 1,000,000,000 bytes of extracted text (D5).

## Verdict

1. **Daily $5 holds** (about 50% gross margin in the central case, 36% for large paginated sources, 17% in the pessimistic case). **Hourly $8 holds only for sources that list cheaply** (GitHub: about 58%); for a GB of Confluence, Notion or Jira the hourly full listing costs more than the price.
2. **Live (every 5 minutes) $12 does not hold** as the engine works today: a full id-diff of a GB of a paginated source takes about 17 minutes, and for GitHub the margin is about 31% (8% pessimistic).
3. **Change:** keep the prices, but make frequent syncs incremental (list only what changed since the last cursor; full id-diff once a day), and until then cap a library's size at hourly and live (for example 50 MB at live, 500 MB at hourly for paginated sources), and add a per-day re-index budget on the free tier. If incremental listing does not ship, raise live to about $20 or sell it per library.

## Inputs

| # | Input | Value | Tag and source |
|---|---|---|---|
| 1 | turbopuffer storage | ≤ $0.33 per GB-month; attributes that are neither filterable nor indexed at 50% | [P] https://turbopuffer.com/pricing (marked "up to") |
| 2 | turbopuffer writes | ≤ $2.00 per GB written; batch discount up to 50% at about 3.2 MB per request; 10 KB minimum per write | [P] https://turbopuffer.com/pricing |
| 3 | turbopuffer queries | ≤ $1.00 per PB queried, at least 1.28 GB per query (about $1.28 per million queries) | [P] https://turbopuffer.com/pricing |
| 4 | turbopuffer plan minimum | Launch $16 a month | [P] https://turbopuffer.com/pricing |
| 5 | Voyage `voyage-4-lite` | $0.02 per million tokens; first 200M tokens free; Batch API 33% off (not used by the worker) | [P] https://docs.voyageai.com/docs/pricing |
| 6 | Stripe fees | card 2.9% + $0.30; Billing 0.7% of billing volume; meter events included up to 100M a month | [P] https://stripe.com/billing/pricing |
| 7 | Cloud Run | about $0.000024 per vCPU-second and $0.0000025 per GiB-second, request-based billing (CPU billed for the whole request); free tier about 180,000 vCPU-s a month | [P, not re-verified] https://cloud.google.com/run/pricing did not render on 2026-11-22; figures from `research/market-and-pricing.md` 3.2 and memory. The research file quotes $0.000018; the higher figure is used here |
| 8 | Bytes written per byte of raw text | 3x to 6x (5.8x on the 26-document fixture; about 2x for content-only rows; 3-4x expected for real ~1.5 KB chunks) | [M] `research/turbopuffer-and-embeddings.md` §0.2 and §7 (`billable_logical_bytes_written`) |
| 9 | Embedding throughput under the current Voyage cap | about 26 KB of raw text per minute at 10,000 tokens per minute | [M] stated in the billing brief from the owner's runs; `research/turbopuffer-and-embeddings.md` §7 measured the cap and estimated about 30 KB a minute |
| 10 | Embedded tokens per GB of raw text | about 385M (= 10,000 tokens ÷ 26,000 bytes). Higher than the 250-300M of raw text because each chunk's embedded text adds title, path and the tail of the previous chunk | [M, derived from 9]; cross-check: 275M raw-text tokens [A, research §4] × 1.4 overlap |
| 11 | Stored size per GB of raw text | central 3 GB-equivalent (512-dim f32 vectors 2,048 B per ~1.5 KB chunk = 1.37 GB, content 1 GB at 50%, attributes about 0.15 GB, plus margin); range 2 to 6 | [A] from the schema (D12) and [M] 8 |
| 12 | Write batch discount in production | 50% (the engine sends up to 4 MB per write when Voyage is not rate-limited); about 5% while the account is capped (batches of about 19 KB) | [A] from `apps/worker/src/app.ts` `syncBatchBytes` and the discount formula in 2 |
| 13 | Monthly churn (share of a library re-embedded and re-written per month) | daily 8%, hourly 12%, live 20% | [A] `research/market-and-pricing.md` 3.2: frequent syncs embed intermediate edits that a daily sync would collapse |
| 14 | Average document size | 5 KB of text, so 200,000 documents per GB | [A] typical wiki page or issue with comments |
| 15 | Cost of one sync that finds no change | GitHub (one tree listing, Postgres diff of 200,000 manifest rows): 20 vCPU-s per GB. Paginated sources (Confluence, Notion, Jira: about 100 items per request, 0.5 s per request including the connector's spacing): 2,000 requests, about 1,000 s per GB, billed as 1,000 vCPU-s + 500 GiB-s | [A] from the engine's full id-diff on every sync (D14) and the connectors' paging |
| 16 | Searches | 10,000 per GB-month, about $2.50 per million including Cloud Run | [A] research 3.2 |

## One-time cost to index 1 GB

Embedding (10) × (5) plus writes (8) × (2) × (1 − 12).

| Case | Tokens | Embedding | Written | Write price after discount | Writes | **Total** |
|---|---|---|---|---|---|---|
| Low | 275M | $5.50 | 3 GB | $1.00 | $3.00 | **$8.50** |
| Central | 385M | $7.70 | 4 GB | $1.00 | $4.00 | **$11.70** |
| High | 440M | $8.80 | 6 GB | $2.00 (capped account, no discount) | $12.00 | **$20.80** |

The first 200M Voyage tokens are free once per account, which covers about half a GB in total, not per customer.

A 1 GB daily customer pays $5 a month, so indexing pays back in about 4.6 months in the central case (one-time $11.70 ÷ monthly margin $2.54). A customer who indexes and cancels in month one costs about $6.70.

## Cost per GB-month

Per GB-month = storage (11 × 1) + churn (13) × one-time + no-change syncs (15 × 7 × syncs per month: 30, 720, 8,640) + searches (16) + Stripe fees on a 1 GB invoice (6). Stripe's $0.30 is per invoice, so these per-GB fees are the worst case; at 5 GB they fall to about a quarter.

### Central case, GitHub-like source (cheap listing)

| | Daily | Hourly | Live (5 min) |
|---|---|---|---|
| Price | $5.00 | $8.00 | $12.00 |
| Storage | $1.00 | $1.00 | $1.00 |
| Re-indexing (churn × $11.70) | $0.94 | $1.40 | $2.34 |
| No-change syncs (20 vCPU-s each) | $0.01 | $0.35 | $4.15 |
| Searches | $0.03 | $0.03 | $0.03 |
| Stripe (2.9% + 0.7% + $0.30) | $0.48 | $0.59 | $0.73 |
| **Cost** | **$2.46** | **$3.37** | **$8.25** |
| **Gross margin** | **51%** | **58%** | **31%** |

### Central case, paginated source (Confluence, Notion, Jira)

| | Daily | Hourly | Live (5 min) |
|---|---|---|---|
| No-change syncs (≈ $0.025 each) | $0.75 | $18.20 | not possible: one listing takes about 17 minutes |
| **Cost** (other lines as above) | **$3.20** | **$21.22** | n/a |
| **Gross margin** | **36%** | **−165%** | n/a |

In 5 minutes a paginated listing covers at most about 600 requests, so about 60,000 documents (300 MB), and only if the source allowed 2 requests a second without pause around the clock; Atlassian's rate limit, shared per site (D4), would refuse that well before.

### Pessimistic case (storage 6 GB-equivalent = $1.98, one-time $20.80, GitHub-like)

| | Daily | Hourly | Live |
|---|---|---|---|
| Cost | $4.16 | $5.45 | $11.05 |
| Gross margin | 17% | 32% | 8% |

### Fixed costs

The $16 turbopuffer minimum [P 4] plus about $2 of other idle cost (`spend.md`) is covered by about 7 paying 1 GB daily customers in the central case ($18 ÷ $2.54).

## Free tier, worst cases

**A free organization that fills 100 MB** (daily sync, central case): one-time $1.17 (high $2.08); then about $0.20 a month (storage $0.10, churn 8% of $1.17 = $0.09, listing about $0.01). 1,000 such accounts: about $1,200 once and $200 a month, which is why research 3.6 recommends GitHub or Google sign-in, one free organization per identity, and lazy embedding.

**A free organization that abuses re-syncs.** Pressing **Sync now** on unchanged content costs only the listing (about $0.0005 for 100 MB of GitHub, $0.0025 for 100 MB of a paginated source), because unchanged documents are skipped by version and hash. The expensive abuse is making content change on every sync, or deleting and re-adding a library, which re-embeds and re-writes all 100 MB: $1.17 per cycle (high $2.08).

- Under the current Voyage cap (about 26 KB a minute [M 9]), 100 MB takes about 64 hours to embed, so one account can do about 11 cycles a month: about $13 a month (high $23).
- Once a payment method lifts the cap (owner action in research §7), nothing limits it: 30 daily cycles is $35 a month (high $62), and a script could do far more.

**Change:** count the bytes a free organization re-indexes per day (already recorded as `usage_days.ingested_bytes`) and stop syncing for the day above about 2x the free allowance (200 MB); rate-limit **Sync now** and library re-creation on the free plan. Neither is built; both belong to the sync engine.

## What would change the verdict

- Incremental listing for paginated sources (list by `updated since` between daily full listings) cuts the hourly cost to roughly the GitHub column and makes live feasible: then live is about 31-45% margin, and $12 is defensible.
- Voyage Batch API for first indexing (-33% on embedding) and keeping write batches near 3.2 MB (50% write discount) bring the one-time cost to about $9.
- A first real turbopuffer invoice replaces assumption 11 (storage) and the "up to" prices with actual ones.
