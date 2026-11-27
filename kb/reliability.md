# Reliability

What we promise ourselves about the service, what was measured, and what went wrong. `watch` writes the weekly numbers; the `librarian` writes targets, incidents and escaped defects (`shoko-reliability`). There is no paid monitoring and no alerting beyond Google's budget email at $5 (D23): these numbers come from scheduled checks, so a fault can go unseen for up to a day.

Overall: **NOT COMPLETE.** ❌ No measurement has been taken yet; every target below is a proposal until the owner confirms it.

## Targets (proposed 2026-11-27, not confirmed by the owner)

| Signal | Target | Why this number |
|---|---|---|
| Smoke test, MCP half | Passes every daily check | The core journey either works or it does not |
| MCP tool call, warm | p95 under 2 s | Not measured yet; a placeholder to be replaced by the first week's numbers |
| MCP tool call, cold start | Under 10 s | Scale to zero is a decision (D23); cold starts are recorded in `infra.md` |
| Web page, warm | p95 under 1.5 s | Placeholder, as above |
| Errors | No new error class in 24 h | Counted by message, not by volume |
| Syncs | No library stuck or failing for a reason on our side | Counts only |
| Idle cost | Under $20 a month | D23 |
| High or critical advisory in code we run | Fixed or judged within 7 days | |
| Detection | A fault is noticed within 24 h | The limit of a daily check |

## Weekly numbers

A number that was not measured is written "not measured".

| Week of | Smoke | MCP p50 / p95 | Web p50 / p95 | Cold start | Error classes (new) | Failed syncs | Cost, month to date | Advisories | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 2026-11-23 | not measured | not measured | not measured | not measured | not measured | not measured | not measured | not measured | No check has run |

## Incidents

None recorded. Format: date, what users saw and for how long, cause, which gate missed it, what changed.

## Escaped defects

None recorded. One line each: issue, what escaped, the gate that should have caught it, the change made to that gate.
