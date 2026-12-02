# State

Last run: 2026-12-01 23:38 to 2026-12-02 ~05:00 UTC (lead session 1facb25f). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.**

## Health

- ✅ Production runs `6826cf0` (#252; contains #274 `21f9c4b`, #261 `ee95fce`, all owner-merged 12-02 03:37–04:08): 3 Deploy runs green, smoke 9/9, `--sync` 11/11; verified by `release` (record #290). Web `web-00039-mjl`, mcp `mcp-00040-kcr`, worker `worker-00039-5tf`. 0 ERROR since 03:37.
- ✅ #198 fix (#252) seen working once: `6826cf0`'s CI finished green although #247 merged during it. `21f9c4b`'s CI was cancelled just before. #198 open for R-015's measure (retro, 2026-12-11).
- ✅ `watch` daily 12-01; #246 (P2) worker tick loses its DB connection, 3 times since #109.

## In flight

- PR #267 (#145, P1), head c8e412d, CI green: held on the owner. The owner asked what #145 is (12-02); the lead explained the attack (attacker-registered client with a loopback and an https return address; one Allow covers both) and offered (A) amend criterion 5, (C) never skip consent for self-registered clients (new, smaller change), or accept the risk; or a `researcher` first. Question on the issue: https://github.com/krmrn42/shoko/issues/145#issuecomment-7331709897 (A only; add C if the owner picks it). After the answer: `merge-gate` again, then owner approval (D17).

## Ready, not merged (owner approval only; gate APPROVE)

- PR #288 (retro R-023, R-024, R-026, R-027's measure, R-028; owner-only, ships nothing), gate APPROVE at 37caba1. After merge: confirm no Deploy run started.

## Merged, not verified

- Nothing.

## Backlog

- Untriaged: `gh issue list --state open --limit 500 --search "-label:P0 -label:P1 -label:P2 -label:P3"`. Ready: `gh issue list --limit 500 --label ready`.
- Next: #145 (owner); #277 (P1, spend alert email); #269 (P1, ready: owner decided keep the bypass; a PR writes it into `.github/rulesets/main.json` and D28, owner-only); #280 (P2, signed out after password change; reviewer + journey-tester); #291 (P2, reopen wrongly closed issues; `.github/`, reviewer); #196 production half (owner's word); #272, #246, #248 (migration: after #145), #208.
- The local stack reaches the real Notion and GitHub for pasted tokens (`packages/connectors/src/notion.ts:20`): `shoko-dev-stack` says nothing real is contacted. Goes away under #53; retro watches.
- #257 stays open for its later steps (step 1 = #261, live).

## Waiting on owner

- #145: A, C, accept the risk, or research first.
- #196: `release` may use one throwaway account and one `claude -p` connect in production.
- Approve #288. Owner PRs still open: #251, #253, #256.
- #201 blocked on #277; #82, #76, #50, #35 and other `owner-action` items in the hygiene report.

## Process notes (for `retro`)

- A brief must never carry "closes #n", even quoting a PR title: `release` quoted the lead's and #290 closed #257 (R-027, #291).
- Check reviews (`gh pr view --json reviews`; the gate shows as `shoko-reviewer`) before saying a PR had none: the lead wrote "no merge-gate review" on #259 wrongly and corrected it.
- Owner merges outside a lead session waited 39 min for `release` (#274, #261); R-021 covers it.

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-12-01 | 2026-12-02 |
| `watch`, weekly | 2026-11-27 | 2026-12-04 |
| Security sweep, monthly | 2026-12-01, access (#245) | January: billing |
| Kb audit, weekly | 2026-12-02, status files (#276) | next area in rotation; `kb/plan.md` is 765 words over 400 |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | never | 2026-12-04 |
| `retro` | ✅ 8 owed, #279, #259 (R-026, R-027, R-028) | #145, #198 when delivered |

## Next run's first action

Check the launcher said the old worktree was removed because it is on GitHub, then add one line to #240. Then: owner's answers (#145, #196, #288), then #277.
