# State

Last run: 2026-11-27 to 2026-11-28 UTC, the first daily run (one session, interrupted once and resumed). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.**

## Health

- ✅ `main` green at `bc3ee34` (CI 46101413957, full suite). It was red 2026-11-28 ~00:00–02:55 UTC (#195, fixed by PR #200); a cancelled CI hid it (#198, P1).
- ✅ Production runs `9c9ea0f` (owner-merged PR #156, same app code as `bc3ee34`); verified 04:15 UTC 11-28 (record PR #211). #109's fix not yet exercised by a real drop (#186).
- ✅ `watch` weekly 2026-11-27: healthy; numbers in `kb/reliability.md`. Cost not measured (no billing export; #175).
- ⚠️ Deploys are not smoke-tested by the workflow (`DEPLOY_SMOKE` unset; #88); `release` runs `smoke-prod.sh` after each.

## In flight

- PR #173 (#146, P1): DO NOT MERGE on criterion 4 (`e2e-local.ts`, CIMD on a stack not run); owner decision asked.

## Ready, not merged

- Nothing with a current MERGE verdict.

## Merged, not verified

- Nothing.

## Backlog

- Untriaged: `gh issue list --state open --limit 500 --search "-label:P0 -label:P1 -label:P2 -label:P3"`. Ready: `gh issue list --limit 500 --label ready`.
- Next P1s in order: #198 (CI cancellations; `.github/`, owner merges), #145 (consent bound to the redirect URI; needs a migration) then #113, #196 check 2 (`release`, a throwaway and one `claude -p`). Then P2 marketing #79, #139.
- `packages/auth/src/server.ts` is one writer at a time: #145, #148, #181, #113, #163.

## Waiting on owner

- Owner-only `retro` PRs: #151 (first: squash in the docs), #157, #164, #171, #178, #190, #192, #206, #215 (R-001..R-019).
- Decisions: #201 (what the spending limit promises, P1), #146 criterion 4, #147, #149, #185, #135, #139, #43, #81, #78, #80, #82, #138 (file its research issue), #152 and #175 (production reads).
- Hands-on: `deployer_reads_smoke_key` + `DEPLOY_SMOKE` (#88), Google sign-in walks (#74, #196 check 1), MCP Registry (#76), Linear app (#35).

## Process notes (for `retro`)

- The ruleset allows squash only; the lead merges with `--squash --match-head-commit <head>` (#151 fixes the docs).
- Do not merge a kb PR while a shipping commit's CI runs (#198).
- Asks go in the report text, not a blocking question (R-008, #178). One job per agent; never resume an agent for a new deploy or ticket (R-018, #215). Read what an agent did before judging it stuck.

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-11-27 | 2026-11-28 |
| `watch`, weekly | 2026-11-27 | 2026-12-04 |
| Security sweep, monthly | 2026-11-27, auth (#108) | December: access |
| Kb audit, weekly | never | the status files |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | never | 2026-12-04 |
| `retro` | ✅ #86, #61, #67, #77, #112, #95, #99, #195, #109, failed deploy | none owed |

## Next run's first action

Daily `watch` (brief it to check the first `db` `WARN` line for credentials, #186), triage #208 and anything new, then #198 / #145.
