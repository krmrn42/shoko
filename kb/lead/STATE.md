# State

Last run: 2026-11-27, first daily run, **in progress** (interrupted once at about 17:45 UTC; every agent resumed from its transcript). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.**

## Health

- ✅ CI on `main` green at `1e9fa7c` (run 46040588247).
- ✅ `watch` weekly check 2026-11-27: healthy. Smoke MCP half 9/9; 0 ERROR in 24 h; MCP p95 1.14 s; web p95 0.35 s; 0 high or critical advisories. Cost not measured (no billing export). Numbers in PR #111.
- ✅ Production runs `08c2e95`, verified by `release` 2026-11-27 ~18:00 UTC (record PR #140; smoke `--sync` ok, 0 ERROR, journeys walked); lead checked revisions `web-00023-wv8`, `mcp-00024-gqx`, `worker-00023-nvp`. ❌ Not verified: anything past Google's page (#74), DB counts (the DB read was refused by the permission system).
- ✅ The Deploy workflow table in `shoko-deploy` holds on real runs: push on `08c2e95` deployed; kb-only #107 (`1e9fa7c`) started no run. Memory PRs may now be armed for auto-merge.

## In flight

- ❌ `main` is red since 2026-11-28 (date-dependent test, CI run 46095937077 attempt 3): #195 (P1), `implementer` briefed. Nothing that ships merges until it is green (`shoko-deploy` item 2).
- #99: PR #155 merged by the lead (`928d59d`), Deploy run 46095937097 green, deploy healthy (`release`). ❌ The rule itself not yet exercised in production (script revoked consents); `release` rerunning with a third throwaway (lead's word). Record PR #194, to be updated. Then `## Live`, retro.
- PR #161 (#109): MERGE at `9d1c8a8` vs `7927f59`; waits for #195 and #99's verification. Re-gate if anything that ships merges first.
- PR #173 (#146): DO NOT MERGE, criterion 4 (`e2e-local.ts` and CIMD on a stack not run). Owner decision asked.
- Merged today by the lead (squash, pinned head): #111, #142, #140, #143, #162, #177, #176, #168 (kb only), #155 (ships). By the owner: #154. Memory PRs auto-merged: #153, #159, #166, #172, #180, #191, #193.
- Owner-only PRs from `retro`: #151, #157, #164, #171, #178, #190, #192 (R-001..R-013).
- Delivered (`## Live`): #86, #61, #67, #77, #112, #95. Retros done for all; plus failed deploy.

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
| `retro` | ✅ #86, failed deploy, #67, #61, #77, #112, #95 | owed: #99 once live; owner-only changes PRs #151, #157, #164, #171. For the next retro: two gate refusals caused by the lead's briefs, PR #143 gate 7 (brief contradicted the `librarian` definition) and PR #168 gates 1, 7 (brief bundled #160 into #144 against its frozen criteria) |

## Next run's first action

If this run did not finish: read the agents' reports in this session's record on GitHub (#108, triage comments, PR #111, the release PR) and continue from "In flight".
