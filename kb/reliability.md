# Reliability

What we promise ourselves about the service, what was measured, and what went wrong. `watch` writes the weekly numbers; the `librarian` writes targets, incidents and escaped defects (`shoko-reliability`). There is no paid monitoring. The only alerting is Google's default budget email to the billing account's administrators and users, from three budgets: Shoko's own at $5 a month on `stillshoko` (D23), $10 on every project on the account, and $100 on Gemini API and Vertex AI; ❌ who reads those emails is not verified ([infra.md](infra.md), "Budgets", and [spend.md](spend.md), "Budget alerts", read by `release` 2026-11-27). These numbers come from scheduled checks, so a fault can go unseen for up to a day.

Overall: **NOT COMPLETE.** 🚧 The first measurement was taken 2026-11-27 (Weekly numbers; cost not measured); every target below is a proposal until the owner confirms it.

## Targets (proposed 2026-11-27, not confirmed by the owner)

| Signal | Target | Why this number |
|---|---|---|
| Smoke test, MCP half | Passes every daily check | The core journey either works or it does not |
| MCP tool call, warm | p95 under 2 s | Proposal. First week: p95 1.14 s, cold starts included, so an upper bound for warm (Weekly numbers, 2026-11-23) |
| MCP tool call, cold start | Under 10 s | Scale to zero is a decision (D23); cold starts are recorded in `infra.md` |
| Web page, warm | p95 under 1.5 s | Proposal. First week: p95 0.35 s, GET answered 200, last 2 days (Weekly numbers, 2026-11-23) |
| Errors | No new error class in 24 h | Counted by message, not by volume |
| Syncs | No library stuck or failing for a reason on our side | Counts only |
| Idle cost | Under $20 a month | D23 |
| High or critical advisory in code we run | Fixed or judged within 7 days | |
| Detection | A fault is noticed within 24 h | The limit of a daily check |

## Weekly numbers

A number that was not measured is written "not measured".

| Week of | Smoke | MCP p50 / p95 | Web p50 / p95 | Cold start | Error classes (new) | Failed syncs | Cost, month to date | Advisories | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 2026-11-23 (first check, read 2026-11-27 17:30 UTC) | Pass: MCP half, 9 of 9 lines ok | 0.155 s / 1.14 s (POST /mcp answered 200, n=89, last 4 days of retained log, cold starts included) | 0.023 s / 0.35 s (GET answered 200, n=1,897, last 2 days) | First request of a new instance: mcp p50 2.3 s, max 4.6 s (71 instances); web p50 4.9 s, max 10.8 s (38); worker p50 1.4 s, max 64 s (18) | 0 in 24 h; 1 in 7 days: worker tick 503 x3 on 2026-11-24, database connection terminated ([#109](https://github.com/krmrn42/shoko/issues/109)) | 0 failed: no 5xx on the worker's `/sync` (76 in 5 days, 4 in 24 h); only the smoke library's status was read (ready) | not measured: no billing export or Billing API access from the CLI; the idle figure in `spend.md` is an estimate, not a reading | 0 high or critical; 1 moderate (esbuild dev server, [#110](https://github.com/krmrn42/shoko/issues/110)) | First check ever, no last week to compare with. Latencies are from Cloud Run request logs (the log's retention window for the sample limit, not a calendar week); MCP warm and cold are not separable there, so the MCP figure is an upper bound for warm. Scanner traffic (404s) is excluded from the error count. Not smoke-tested by the Deploy workflow (`DEPLOY_SMOKE` unset); `release` verifies deploy 08c2e95 separately |

## Incidents

None recorded. Format: date, what users saw and for how long, cause, which gate missed it, what changed.

## Escaped defects

None recorded. One line each: issue, what escaped, the gate that should have caught it, the change made to that gate.
