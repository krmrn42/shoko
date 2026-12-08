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
| 5 | Voyage `voyage-4-lite` | $0.02 per million tokens; first 200M tokens free; Batch API 33% off (not used by the worker; free tokens do not apply to it). Since the payment method (2026-11-22, owner action 11) tokens past the free 200M are billed to the card instead of the account being held at 3 requests and 10,000 tokens a minute; the price itself did not change | [P] https://docs.voyageai.com/docs/pricing, read again 2026-11-23: "$0.02" per million tokens and "The first 200 million tokens" free for `voyage-4-lite` |
| 6 | Stripe fees | card 2.9% + $0.30; Billing 0.7% of billing volume; meter events included up to 100M a month | [P] https://stripe.com/billing/pricing |
| 7 | Cloud Run | about $0.000024 per vCPU-second and $0.0000025 per GiB-second, request-based billing (CPU billed for the whole request); free tier about 180,000 vCPU-s a month | [P, not re-verified] https://cloud.google.com/run/pricing did not render on 2026-11-22; figures from `research/market-and-pricing.md` 3.2 and memory. The research file quotes $0.000018; the higher figure is used here |
| 8 | Bytes written per byte of raw text | 3x to 6x (5.8x on the 26-document fixture; about 2x for content-only rows; 3-4x expected for real ~1.5 KB chunks) | [M] `research/turbopuffer-and-embeddings.md` §0.2 and §7 (`billable_logical_bytes_written`) |
| 9 | Embedding throughput | No longer capped (2026-11-23): Voyage tier 1 allows 16M tokens and 2,000 requests a minute for `voyage-4-lite`, and the worker's own cap is removed (`36b76fc`), so embedding is not the bottleneck; measured sync speed is in [infra.md](infra.md), "Verified on 2026-11-23 UTC (Voyage cap, Stripe live…)". Under the old cap: about 26 KB of raw text per minute at 10,000 tokens per minute. Token estimates in the code (`estimateTokens`: request size, the client-side tokens-per-minute window, sync batch size under it) count the UTF-8 bytes of the text's NFC form, never fewer than Voyage's tokens (#400): about 4x the real tokens of English, so a client-side cap set to the account's real limit would hold embedding at about a quarter of it. A request carries at most 300,000 of them, under Voyage's 1M tokens a request | [P] https://docs.voyageai.com/docs/rate-limits (tier 1: "Payment method added"), read 2026-11-23. [M] for the capped figure: stated in the billing brief from the owner's runs; `research/turbopuffer-and-embeddings.md` §7 measured the cap and estimated about 30 KB a minute |
| 10 | Embedded tokens per GB of raw text | about 385M (= 10,000 tokens ÷ 26,000 bytes, from the capped runs in 9). Higher than the 250-300M of raw text because each chunk's embedded text adds title, path and the tail of the previous chunk. **Worst case: 2 tokens per counted byte** (2,000M per GB, about 5x this row), by the estimate that never undercounts (UTF-8 bytes of the NFC form, row 9): for any document, what is sent is at most 2x its counted bytes in that estimate and in bytes (#398, #400; `kb/dev-guide.md`, "What the provider is sent"). Ordinary text stays near this row; only text that Unicode normalization expands (Tibetan subjoined letters, some musical symbols) reaches the bound, and such a chunk is embedded from its start. For the free budget (200 MB a day for all free accounts) that is 400M tokens a day, about $8 a day ($240 a month), against about 77M ($1.54) at this row; the owner accepted it as usage cost (#400, option (a), 2026-12-06) | [M, derived from 9]; cross-check: 275M raw-text tokens [A, research §4] × 1.4 overlap. Worst case: [A] by construction, tested in `packages/search/test/embedding-token-bound.test.ts` |
| 11 | Stored size per GB of raw text | central 3 GB-equivalent (512-dim f32 vectors 2,048 B per ~1.5 KB chunk = 1.37 GB, content 1 GB at 50%, attributes about 0.15 GB, plus margin); range 2 to 6 | [A] from the schema (D12) and [M] 8 |
| 12 | Write batch discount in production | 50% (the engine sends up to 4 MB per write now that Voyage is not rate-limited, since 2026-11-23); it was about 5% while the account was capped (batches of about 19 KB) | [A] from `apps/worker/src/app.ts` `syncBatchBytes` and the discount formula in 2 |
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
| High | 440M | $8.80 | 6 GB | $2.00 (no batch discount, as on the capped account before 2026-11-23) | $12.00 | **$20.80** |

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

- Under the Voyage cap that applied until 2026-11-23 (about 26 KB a minute [M 9]), 100 MB took about 64 hours to embed, so one account could do about 11 cycles a month: about $13 a month (high $23).
- **Since 2026-11-23 the cap is gone** (payment method, owner action 11), so embedding speed no longer limits it: 30 daily cycles would be $35 a month (high $62). What limits it now is what was built since this was written: each free person may index 150 MB of text and add 10 libraries a day, all free organizations together 200 MB a day (`FREE_DAILY_EMBED_BYTES`), and **Sync now** has a cooldown. Past the 200M free tokens every re-embedded GB is a real charge of about $7.70 [5, 10] on the card, and at most $40 for text at the token bound [10]: the 200 MB a day then costs at most about $8 a day.

**Change:** count the bytes a free organization re-indexes per day (already recorded as `usage_days.ingested_bytes`) and stop syncing for the day above about 2x the free allowance (200 MB); rate-limit **Sync now** and library re-creation on the free plan. Neither is built; both belong to the sync engine.

## What would change the verdict

- Incremental listing for paginated sources (list by `updated since` between daily full listings) cuts the hourly cost to roughly the GitHub column and makes live feasible: then live is about 31-45% margin, and $12 is defensible.
- Voyage Batch API for first indexing (-33% on embedding) and keeping write batches near 3.2 MB (50% write discount) bring the one-time cost to about $9.
- A first real turbopuffer invoice replaces assumption 11 (storage) and the "up to" prices with actual ones.

## 2026-11-22: with deltas (D14a)

Added after the incremental build (`build/incremental`). The analysis above is unchanged; this section replaces only its "no-change syncs" line for hourly and live libraries. Each library now gets one full sync a day (the old cost, 30 a month) and a delta at every other sync: 690 a month hourly, 8,610 live.

### Inputs for a delta

| # | Input | Value | Tag and source |
|---|---|---|---|
| D1 | Source requests for an empty delta | GitHub 1 (a conditional `commits/{branch}`; a 304 with Shoko's token does not count against GitHub's limit), Linear 1, Confluence 1, Jira 2 (`myself` for the time zone, then the search), Notion 2 (live pages, then the trash) | [M] connector tests with recorded HTTP (`packages/connectors/test/*-delta.test.ts`) assert the request count; GitHub also live, see D4 |
| D2 | Worker time of the engine around an empty delta (lease, run row, limits, decision, checkpoint, release) | 15-17 ms (four runs) | [M] `apps/worker/test/delta.test.ts`, local Postgres, fake connector, in-memory index |
| D3 | Engine time for a delta of 50 changed documents out of 1,000 (diff, manifest, index writes in memory) | 31-33 ms (four runs), one change-list request, 50 fetches | [M] same test; excludes source fetch latency and embedding |
| D4 | GitHub live: `chalk/chalk` delta v5.6.2 → v6.0.0 (17 modified, 2 added, 1 deleted) | 5 requests (head, two trees, one tarball for the changed files; 13 changed, 2 added, 1 removed after ignore rules); an empty delta after it 1 request; manifest and index equal to a full sync of v6.0.0; 14 requests for the whole test | [M] `apps/worker/test/live-github-delta.test.ts` |
| D5 | Wall time per source request, billed because Cloud Run bills CPU for the whole request | 0.3 s; Notion 0.35 s more for the connector's spacing | [A] typical API latency from us-central1; not measured against the real Linear, Jira, Confluence or Notion |
| D6 | Engine time against Neon instead of local Postgres | 0.1 s (about 15 queries at a few ms each) | [A] D2 scaled for network round trips |
| D7 | Worker seconds per empty delta (D5 × D1 + D6) | GitHub, Linear, Confluence 0.4 s; Jira 0.7 s; Notion 0.9 s | [A] from D1 [M], D5, D6 |
| D8 | Cost per worker second (1 vCPU, 0.5 GiB) | $0.0000253 | [P] input 7 |

A delta costs the same for a 10 MB library as for a 10 GB one; a full sync scales with size. Changed documents cost what they did before (fetch, embed, write: the churn line), because a full sync also fetched only changed documents.

### Sync overhead per library-month

| | Full syncs (30) per GB | Deltas, hourly (690) | Deltas, live (8,610) |
|---|---|---|---|
| GitHub | $0.01 | $0.01 | $0.09 |
| Linear, Confluence | $0.75 | $0.01 | $0.09 |
| Jira | $0.75 | $0.01 | $0.15 |
| Notion | $0.75 | $0.02 | $0.20 |

(Old model for comparison: hourly no-change syncs of a paginated source cost $18.20 per GB, and live could not finish.)

### Cost per GB-month, central case, 1 GB library

Other lines as in "Cost per GB-month" above: storage $1.00, churn hourly $1.40 / live $2.34, searches $0.03, Stripe hourly $0.59 / live $0.73.

| | Hourly cost | Hourly margin at $8 | Live cost | Live margin at $12 |
|---|---|---|---|---|
| GitHub | $3.04 | 62% | $4.20 | 65% |
| Linear, Confluence | $3.78 | 53% | $4.94 | 59% |
| Jira | $3.78 | 53% | $5.00 | 58% |
| Notion | $3.79 | 53% | $5.05 | 58% |

Pessimistic case (storage $1.98, one-time $20.80 so churn hourly $2.50 / live $4.16, full syncs twice as slow, deltas three times as slow): Notion, the worst, costs $6.65 hourly (17% margin) and $9.00 live (25% margin); GitHub $5.14 hourly (36%) and $7.18 live (40%).

### Verdict with deltas

1. **Hourly $8 holds** for every source: about 53-62% central, 17% or better pessimistic.
2. **Live (every 5 minutes) $12 holds** for every source: about 58-65% central, 25% or better pessimistic. A delta finishes in about a second, so live is also feasible, not just affordable.
3. **Remaining risk: very small live libraries.** A delta costs $0.09-0.20 a month per library whatever its size, so a live library under about 10-20 MB earns less than its deltas cost. The $5 monthly minimum covers about 25-50 such libraries per organization. If many tiny live libraries appear, bill live libraries for at least 50 MB, or cap their number. Not built.

Also note: GitHub's unauthenticated limit (60 requests an hour per IP) allows about five live public-repository libraries without `GITHUB_TOKEN`; with it, 304 answers are free.
