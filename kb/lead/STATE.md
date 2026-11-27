# State

Last run: 2026-11-27, first daily run, **in progress** (interrupted once at about 17:45 UTC; every agent resumed from its transcript). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.**

## Health

- ✅ CI on `main` green at `1e9fa7c` (run 46040588247).
- ✅ `watch` weekly check 2026-11-27: healthy. Smoke MCP half 9/9; 0 ERROR in 24 h; MCP p95 1.14 s; web p95 0.35 s; 0 high or critical advisories. Cost not measured (no billing export). Numbers in PR #111.
- ✅ Production runs `08c2e95`, verified by `release` 2026-11-27 ~18:00 UTC (record PR #140; smoke `--sync` ok, 0 ERROR, journeys walked); lead checked revisions `web-00023-wv8`, `mcp-00024-gqx`, `worker-00023-nvp`. ❌ Not verified: anything past Google's page (#74), DB counts (the DB read was refused by the permission system).
- ✅ The Deploy workflow table in `shoko-deploy` holds on real runs: push on `08c2e95` deployed; kb-only #107 (`1e9fa7c`) started no run. Memory PRs may now be armed for auto-merge.

## In flight

- `implementer`: #109 (P1, pool error listener), #99 (P1, consent per organization; then `reviewer` + `journey-tester`), #95 (P1, log exclusion; `infra/`, owner merges).
- `researcher` done: #112 answered in PR #142 (strict rule: error page before consent, no redirect).
- Merged 2026-11-27 by the lead (squash, pinned head): #111 (`d8b693f`), #142 (`2a95ab9`, #112 closed with `## Live`). No Deploy run (kb only).
- Merged by the lead: #140 (`793f296`, `release` record). DB counts: #152 (owner-action).
- PR #143 (`librarian`): gate DO NOT MERGE (gate 7: budgets read by the librarian, which its definition forbids; the lead's brief caused it). Being reduced to D26 only. `release` records the budgets and fixes #158 (wrong cause of run 46029061424) in a new PR. #160: three stale cost sentences.
- Retro of the failed deploy done: PR #157 (owner-only, R-004 infra applied before merge, R-005), memory #159 merged. Run 46036902952 took 4 attempts (verified).
- #99: PR #155 open; implementer not reported yet.
- Retro of #86 done: changes PR #151 (owner-only: R-001 review rounds, R-002 `--squash`, R-003 digest), memory PR #153 merged (auto, squash). Checks due 2026-12-04.
- `triager`: #138, #139 (marketing), #144, #147, re-triage #113.
- Queue for `packages/auth/src/server.ts`, one at a time: #99 → #146 → #145 → #148; #113 after #145.
- `retro`: #86 running.
- `triager`: split the auth sweep's findings on #108 (1 Medium, 2 Low) into issues.
- `librarian`: fix PR #111 (gate said DO NOT MERGE: stale header in `kb/reliability.md`); D26 accepted risk N5 (#74 owner decision); budgets in `kb/spend.md`.
- Triage of all 41 issues ✅ done 2026-11-27 (children #112 to #135; #30, #46, #52, #59 closed with evidence).

## Ready, not merged

- Nothing with a verdict.

## Merged, not verified

- `## Live` posted 2026-11-27: #86 (closed), #61, #67, #77. #62, #87, #89 met on `main`, waiting on a real Google walk (#74) or a page check.

## Backlog

- Untriaged: `gh issue list --state open --limit 500 --search "-label:P0 -label:P1 -label:P2 -label:P3"`. Ready: `gh issue list --limit 500 --label ready`.
- Top candidate: #109 (P1, `pg.Pool` has no `error` listener; verified at `packages/db/src/client.ts:16`).

## Waiting on owner

- Confirm or change the priority definitions (`shoko-backlog`) and the proposed targets (`kb/reliability.md`).
- Smoke in the Deploy workflow: apply `deployer_reads_smoke_key`, set `DEPLOY_SMOKE` to `on`.

## Process gap (for `retro`)

- The `main` ruleset allows only squash merges since 2026-11-27 16:48 UTC; `shoko-deploy` and this README say `--merge`. The lead merges with `--squash --match-head-commit <sha>`.
- The ruleset requires 6 checks; `merge-gate`'s brief says four.

## Blockers

- None.

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-11-27 (with the weekly) | 2026-11-28 |
| `watch`, weekly | 2026-11-27 | 2026-12-04 |
| Security sweep, monthly | 🚧 2026-11-27, auth (#108) | December: access |
| Kb audit, weekly | never | the status files |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | never | after the first triage |
| `retro` | ✅ #86, failed deploy; 🚧 #67 | owed: #61, #77, #112, one at a time. For the next retro: the lead's brief to the `librarian` contradicted its definition (PR #143 gate 7) |

## Next run's first action

If this run did not finish: read the agents' reports in this session's record on GitHub (#108, triage comments, PR #111, the release PR) and continue from "In flight".
