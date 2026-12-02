# State

Last run: 2026-12-01 23:38 to 2026-12-02 ~02:35 UTC (lead session 1facb25f). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.**

## Health

- ✅ Production runs `5c37208` (PR #281, #279): Deploy 46792424131 green, smoke 9/9; `main` CI 46792424155 green, uncancelled; verified by `release` (record #282). Web `web-00036-7ps`.
- ⚠️ Until PR #252 merges, a kb merge cancels a shipping commit's CI (#198; happened twice to `40559cf` this run).
- ✅ `watch` daily 12-01: smoke 9/9, 0 ERROR in 24 h; #246 (P2) worker tick fails on a lost DB connection, 3 times since #109.
- ✅ #279 delivered (`## Live`); retro done.

## In flight

- PR #267 (#145, P1), head c8e412d, CI green: held on the owner's answer to criterion 5 (https://github.com/krmrn42/shoko/issues/145#issuecomment-7331709897). The real `claude mcp login` sends `prompt=consent` every run, so the page always shows (proven on a stack). After the answer: `merge-gate` again (it refused fe1e9fc), then owner approval (D17). `release` checks: merge-gate's 7 in https://github.com/krmrn42/shoko/pull/267#pullrequestreview-6143100323.

## Ready, not merged (owner approval only; gate APPROVE)

- PR #252 (#198, `.github/`). Approve first: it starts a Deploy; then `release` verifies, and the merge commit's own CI must finish uncancelled.
- PR #247 (retro R-020, R-021, R-022; owner-only). R-023 (`retro/r023-live-checks`), R-024 (`retro/r024-live-every-close`) and R-026 (`retro/r026-playwright-browser`, Playwright browser install) wait on branches until it merges, then go in retro's next changes PR.

## Merged, not verified

- Nothing.

## Backlog

- Untriaged: `gh issue list --state open --limit 500 --search "-label:P0 -label:P1 -label:P2 -label:P3"`. Ready: `gh issue list --limit 500 --label ready`.
- Next: #145, #198 to finish; then #277 (P1, spend alert email), #280 (P2 ready, reviewer + journey-tester), #196 production half (owner's word), #272, #246, #248 (migration: after #145), #208.
- The local stack reaches the real Notion and GitHub for pasted tokens (`packages/connectors/src/notion.ts:20`, no fake in `apps/mcp/scripts/stack.ts`; retro, by reading): `shoko-dev-stack` says nothing real is contacted. Paths go away under #53; retro watches it.

## Waiting on owner

- #196: `release` may use one throwaway account and one `claude -p` connect in production.
- #269: read the ruleset's bypass list; keep (A) or remove (B, recommended).
- Approve #252 (asked to wait until #281 verified: it is), then #247. Owner-authored PRs #261 (UI, needs journey-tester and gate), #264, #274, #251, #253, #256.
- #201 now blocked on #277; #82, #76, #50, #35 and other `owner-action` items as listed by the hygiene report.

## Process notes (for `retro`)

- kb PRs auto-merge any time and cancel a shipping commit's CI until #252 merges (seen twice this run).
- A `release` brief to read the GitHub App's installations was refused by the permission check without the owner's word; production reads need it in the brief.
- Owner sessions do lead work outside a launcher (R-021 counts 28 writes as the owner); #269.

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-12-01 | 2026-12-02 |
| `watch`, weekly | 2026-11-27 | 2026-12-04 |
| Security sweep, monthly | 2026-12-01, access (#245) | January: billing |
| Kb audit, weekly | 2026-12-02, status files (#276) | next area in rotation; `kb/plan.md` is 765 words over 400 |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | never | 2026-12-04 |
| `retro` | ✅ #88, #51, #123, #240, #147, #144, #146, #158 | #279 done (memory #284; R-026 decided) | #145, #198 when delivered |

## Next run's first action

Check the launcher said the old worktree was removed because it is on GitHub, then add one line to #240 (or reopen it). Then: owner's answer on #145, state of #252 (if merged: Deploy, `release`, its CI uncancelled), #277.
