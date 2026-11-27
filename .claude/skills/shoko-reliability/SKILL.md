---
name: shoko-reliability
description: How Shoko keeps the service reliable between deploys: the signals watched (availability, errors, performance, cost, expiries, dependencies, security, test quality), how often, what each threshold turns into, and the incident flow. Load when checking production health, judging a reliability or security ticket, or handling an incident.
---

# Reliability

Goal: we learn that something is wrong before a customer tells us, and every failure that reaches production makes the next one less likely.

There is no paid monitoring and no alerting beyond Google's budget email at $5 (D23). The scheduled `watch` run is the monitoring, so a fault can go unseen for up to a day. Say so when reporting; do not describe the service as monitored.

## Who does what

| Concern | Before merge | After merge |
|---|---|---|
| Quality | `shoko-testing`, `shoko-done`, `journey-tester`, `merge-gate` | Escaped defects (below) |
| Security | `reviewer` on sensitive changes | Monthly `reviewer` sweep of deployed behaviour; dependency advisories |
| Performance | Tests of limits and rules | Latency and cold start against the targets in `kb/reliability.md` |
| Availability | none | Smoke test, error logs, sync health |
| Cost | "Flag anything recurring" (`CLAUDE.md`) | Spend against D23 |

`watch` reads production and never changes it: logs, metrics, configuration, and the MCP half of the smoke test with the secret `smoke-test-agent-key`, no other secret. Production changes by a merge to `main` (`shoko-deploy`); `release` is the only agent that acts on it directly and the only one that verifies a deploy. `reviewer` attacks a local stack, never production.

## Signals

| Signal | Read with | Cadence | Becomes |
|---|---|---|---|
| `main` is green | `gh run list --branch main` | daily | Red: `P1`, fixed before anything else merges |
| Production runs `main` | The Deploy run of the newest commit on `main` that ships something (`gh run list --workflow Deploy`), and its entry in `kb/infra.md` | daily | Failed, missing or unverified: `P1`, and nothing else merges (`shoko-deploy`) |
| Core journey works | `scripts/smoke-prod.sh` with no flag (the MCP half: read tools only; its calls are metered like any agent's) | daily | Fail: `P0` |
| Errors | `gcloud logging read 'severity>=ERROR'` over 24 h, grouped by message, counts only | daily | A new error class: `P1` if users see it, else `P2` |
| Sync health | Worker log: failed and stuck syncs, counts only | daily | A class of failure, not one run: `P1` or `P2` |
| Latency | p50 and p95 of the request logs for MCP tools and web pages; cold start | weekly | Over target two weeks running: `P2` |
| Cost | Billing and vendor usage as far as readable, against D23 and `kb/spend.md` | weekly | Over the cap, or a new recurring charge: `P1` and the owner is told |
| Expiries | Dated tokens, keys, certificates and the domain named in the kb | weekly | A ticket 14 days ahead; `owner-action` when it is the owner's |
| Dependencies | `pnpm audit --prod` | weekly | High or critical in code we run: `P1`; else `P2` |
| Flaky tests | A CI rerun that passed with no change | weekly | `P2`: a test that needs retrying is a defect (`shoko-testing`) |
| Security sweep | `reviewer` on one area in rotation: auth, access, billing, connectors, MCP. It reports as a comment on an issue `Security sweep: <area>, <month>` filed by the lead | monthly | Findings by the rating map in `shoko-backlog` |
| Residual risks | `kb/security-review.md`, "Residual risks" and "Not covered" | monthly | Still accepted, or a ticket |

A number that was not measured is written "not measured", never estimated. Customer data is read as counts and statuses only. A finding is filed once: search the open issues first and add the new occurrence to the existing one. Findings of a health check are triaged in the same run, before the plan is made.

## Targets

Targets and the weekly numbers live in `kb/reliability.md`. `watch` writes the weekly numbers; the `librarian` writes targets, incidents and escaped defects, on the lead's brief. A target changes only with an `## Owner decision` (`shoko-backlog`). A target with no measurement behind it is a proposal, and is marked so.

## Escaped defects

A bug found in production, or by the owner, after its PR merged is an escaped defect. Its fix carries a regression test, and its issue answers one question: which gate should have caught it (tests, `journey-tester`, `reviewer`, `merge-gate`, `release` verification)? The answer goes to `retro`, which decides the change to that gate's skill or agent. One line per defect goes in `kb/reliability.md`.

## Incident

For a `P0`:

1. File the issue first: what users see, since when, how it was noticed.
2. `release` diagnoses. If a fix forward is not quick and certain, it rolls back (`kb/infra.md`, "Roll back"), and a PR reverts the merge so `main` matches production (`shoko-deploy`, "When it fails").
3. The fix goes through the normal flow, with its regression test; nothing skips the gate because it is urgent.
4. Telling customers is the owner's decision; give them the facts and a draft.
5. Afterwards, record in `kb/reliability.md`: timeline, cause, how long users were affected, which gate missed it, what changed so it cannot recur.
