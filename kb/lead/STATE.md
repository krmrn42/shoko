# State

Last run: 2026-11-27, first daily run, **in progress** (interrupted once at about 17:45 UTC; every agent resumed from its transcript). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.**

## Health

- ✅ CI on `main` green at `1e9fa7c` (run 46040588247).
- ✅ `watch` weekly check 2026-11-27: healthy. Smoke MCP half 9/9; 0 ERROR in 24 h; MCP p95 1.14 s; web p95 0.35 s; 0 high or critical advisories. Cost not measured (no billing export). Numbers in PR #111.
- ❌ Production runs `08c2e95` (Deploy run 46040536221, push, green, "Not smoke-tested"); not verified yet. Last verified deploy: `b6ae7b2`.
- ✅ The Deploy workflow table in `shoko-deploy` holds on real runs: push on `08c2e95` deployed; kb-only #107 (`1e9fa7c`) started no run. Memory PRs may now be armed for auto-merge.

## In flight

- `release`: verify `08c2e95` (carries #94, #100, #97, #103, #104, #102), record in `kb/infra.md`; branch `release/verify-08c2e95`.
- `implementer`: #109 (P1, pool error listener), #99 (P1, consent per organization; then `reviewer` + `journey-tester`), #95 (P1, log exclusion; `infra/`, owner merges).
- `researcher`: #112 (P1, unblocks #113).
- `triager`: split the auth sweep's findings on #108 (1 Medium, 2 Low) into issues.
- `librarian`: fix PR #111 (gate said DO NOT MERGE: stale header in `kb/reliability.md`); D26 accepted risk N5 (#74 owner decision); budgets in `kb/spend.md`.
- Triage of all 41 issues ✅ done 2026-11-27 (children #112 to #135; #30, #46, #52, #59 closed with evidence).

## Ready, not merged

- Nothing with a verdict.

## Merged, not verified

- #94, #100, #97 (and #103, #104, #102) since `b6ae7b2`. Issues #86, #87, #98 may be met by them; they stay open until `## Live`.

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

- Nothing merges that ships until `08c2e95` is verified (`shoko-deploy`, item 2).

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-11-27 (with the weekly) | 2026-11-28 |
| `watch`, weekly | 2026-11-27 | 2026-12-04 |
| Security sweep, monthly | 🚧 2026-11-27, auth (#108) | December: access |
| Kb audit, weekly | never | the status files |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | never | after the first triage |
| `retro` | never | owed for each ticket delivered today |

## Next run's first action

If this run did not finish: read the agents' reports in this session's record on GitHub (#108, triage comments, PR #111, the release PR) and continue from "In flight".
