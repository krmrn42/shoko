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
| 2026-11-30 (weekly, read 2026-12-06 08:05 to 08:30 UTC; the weekly of 2026-12-04 was owed) | Pass: MCP half, 9 of 9 lines ok (08:10 UTC, on `b4c3332`; the Deploy run 47625444250 of the same commit passed its own smoke test) | 0.171 s / 1.33 s (POST /mcp answered 200, n=90, 2026-12-03 to 12-06, the log's 5,000-entry limit; was 0.155 s / 1.14 s: p95 up 0.19 s, under the 2 s proposal) | 0.032 s / 0.51 s (GET answered 200, n=1,149, same window; was 0.023 s / 0.35 s; under 1.5 s) | not measured: the request log holds no instance start. Slowest GET 200 36.7 s (`/`, 2026-12-04 15:06, once) and the worker tick up to 9.2 s (5 times in 3 days); target 10 s for MCP not testable | 0 new in 24 h (0 ERROR lines on 12-05 and 12-06, none since the deploy). 4 events in 7 days, all the known worker lost-database-connection class ([#246](https://github.com/krmrn42/shoko/issues/246)): 2026-11-29, 12-02, and two on 12-04 (tick answered 500 at 10:00 and 18:10 UTC) | 0 failed: 22 "sync succeeded" lines in 7 days (3 organizations, 6 libraries), 0 sync ERROR or WARNING lines; the 2 worker 5xx are the 12-04 ticks | not measured: no billing reading from the CLI (a budget exists on the account; spend does not show). Idle estimate in `spend.md` unchanged, about $18.60 | 0 high or critical; 1 moderate (esbuild, [#110](https://github.com/krmrn42/shoko/issues/110)) | Production runs `b4c3332` on all three services (images read). Expiries: certificates for the apex and mcp end 2027-02-20 (auto-renewed by Google), domain registry expiry 2027-11-22. Paid-plan re-indexing for #350 not measured: no read-only count path exists ([#248](https://github.com/krmrn42/shoko/issues/248)) and the database URL is not a secret `watch` may read; from logs only: 3 organizations synced in 7 days, none failed. Warnings are scanner 404s (WordPress paths) and 'User not found' x3, 'Invalid callbackURL: [cut]' x2 (known, #343). CI of `b4c3332` was still running at read time |

## Incidents

None recorded. Format: date, what users saw and for how long, cause, which gate missed it, what changed. An incident is a `P0` (`shoko-reliability`, "Incident"). The two red Deploy runs of 2026-12-07 were not filed as `P0` and users saw nothing in either: run [47866540032](https://github.com/krmrn42/shoko/actions/runs/47866540032) of `d17fd50` failed its health step on one slow first request to a healthy new web revision ([#444](https://github.com/krmrn42/shoko/issues/444), `P2`), and run [47912134947](https://github.com/krmrn42/shoko/actions/runs/47912134947) of `6ef04c2` failed in its first apply step, before any service changed ([#448](https://github.com/krmrn42/shoko/issues/448), `P1`, below). Records: [infra.md](infra.md), "Verified on 2026-12-07 UTC" and "Verified on 2026-12-08 UTC".

## Escaped defects

One line each: issue, what escaped, the gate that should have caught it, the change made to that gate. Recorded from 2026-12-08; earlier escaped defects were not collected here.

- [#448](https://github.com/krmrn42/shoko/issues/448) (`P1`): PR #433 (`6ef04c2`) moved the Deploy's apply to `terraform-applier`, which could not read the images Cloud Run checks on every update, so its Deploy run got a 403 after applying four other changes, and nothing could reach production from 2026-12-07 20:34 to 2026-12-08 06:42 UTC; fixed by PR #454 (`f49b7bf`). Gate that should have caught it: not answered on #448; `retro` counts the failed attempt under R-004 ([retro/ledger.md](retro/ledger.md)). Change to that gate: none recorded.
