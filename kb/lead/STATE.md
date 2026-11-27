# State

Last run: 2026-11-27, first daily run, **in progress** (interrupted once at about 17:45 UTC; every agent resumed from its transcript). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.**

## Health

- ✅ CI on `main` green at `1e9fa7c` (run 46040588247).
- ✅ `watch` weekly check 2026-11-27: healthy. Smoke MCP half 9/9; 0 ERROR in 24 h; MCP p95 1.14 s; web p95 0.35 s; 0 high or critical advisories. Cost not measured (no billing export). Numbers in PR #111.
- ✅ Production runs `08c2e95`, verified by `release` 2026-11-27 ~18:00 UTC (record PR #140; smoke `--sync` ok, 0 ERROR, journeys walked); lead checked revisions `web-00023-wv8`, `mcp-00024-gqx`, `worker-00023-nvp`. ❌ Not verified: anything past Google's page (#74), DB counts (the DB read was refused by the permission system).
- ✅ The Deploy workflow table in `shoko-deploy` holds on real runs: push on `08c2e95` deployed; kb-only #107 (`1e9fa7c`) started no run. Memory PRs may now be armed for auto-merge.

## In flight

- PR #155 (#99, P1, head `c0e949e`, CI green): `reviewer` and `journey-tester` on that head; then `merge-gate`.
- PR #154 (#95, P1, `infra/`, owner merges): `merge-gate` judging, incl. the manual `infra/deploy.sh` apply of the log exclusion (the workflow cannot apply it).
- `implementer` #109 (P1), #146 (P1, `DISABLED_PATHS`; same file as #155).
- `librarian`: #144 (`kb/spend.md` size) + `kb/reliability.md:3` of #160.
- `retro`: #67 running.
- Merged by the lead today (squash, pinned head, kb only, no deploy): #111, #142, #140, #143, #162. Memory PRs auto-merged: #153, #159.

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
