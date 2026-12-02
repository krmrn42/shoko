# State

Last run: 2026-12-01 23:38 to 2026-12-02 ~09:00 UTC (lead session 1facb25f). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.**

## Health

- ✅ Production runs `60aa253` (#267, #145): Deploy run 46829592353 green, smoke test 9 of 9, migration 0021 applied; verified by `release` 07:09–07:17 (record #301), `--sync` 11 of 11, 0 ERROR. Web `web-00040-nkq`, mcp `mcp-00041-tqk`, worker `worker-00040-57x`. Merged since and shipping nothing: #299, #300, #301, #304, #305.
- ✅ #198 fix: 13 CI runs on `main` since, 0 cancelled (retro, R-015, check 2026-12-11).
- `watch` daily last ran 12-01; **not run 12-02**. #246 (P2) worker tick loses its DB connection.

## In flight (one shipping merge at a time: #308, then #306)

- PR #308 (#113, P1): gate APPROVE at `3b60631`; waits on the owner (D17). After merge: watch Deploy, `release` with the gate's list (pullrequestreview-6147036268; use the smoke-test account, no throwaway), `## Live` on #113 **and** #69, then `retro`.
- PR #306 (#277, P1), ships the spending-limit email switched off, migration 0022. Head `3527ee4`, CI green; 6 reviewer rounds, all 8 findings fixed, reviewer verdict "no findings open" on `3527ee4` (10:10 UTC). Gate REQUEST_CHANGES at `3527ee4` (pullrequestreview-6148712088) only for gate 5 (then unreviewed head, now reviewed) and timing. After #308 is live: update #306 from `main` (merge commit), gate again (it lists `release`'s checks), owner approval (D32 is new).
- Draft PR #307 (switch-on, closes #277): stacked on #306's branch. After #306 is live: rebase onto `main`; the owner's word for `release`'s targeted IAM apply (`resend-api-key/worker`, one binding); no full `infra/deploy.sh` between that apply and #307's merge; re-read its help text against the new email wording.
- PR #302 (#269): waits on the owner's read of the live bypass list (`gh api repos/krmrn42/shoko/rulesets/28249288 --jq '.bypass_actors'`), pasted on #269; then `merge-gate`, owner approval. After merge: `librarian` fixes `kb/security-review.md:171,296`, `kb/launch-checklist.md:31`, `kb/owner-actions.md:15`; the lead comments on #147 (criterion 4).

## Ready, not merged (owner approval only; gate APPROVE)

- PR #303 (retro R-030, R-009; ships nothing), gate APPROVE at `3327311`. After merge: confirm no Deploy run.

## Merged, not verified

- Nothing.

## Backlog

- Untriaged: `gh issue list --state open --limit 500 --search "-label:P0 -label:P1 -label:P2 -label:P3"`. Ready: `gh issue list --limit 500 --label ready`.
- Delivered 12-02: #145 (`## Live` 7338053838), #196 (`## Live` 7337377312 plus correction 7337627043).
- New from the owner's DCR research (#145): #295 (P2, blocked on #297), #297 (P2 research, ready, `researcher`), #296 (P2, ready: 7 days from the Allow, not idle-only; the owner may change it by decision before a PR opens).
- Next: #280 (P2), #291 (P2), #297, #296 (after #308 merges: same file), #272, #246, #248, #208.
- #257 stays open for its later steps. The local stack reaches the real Notion and GitHub for pasted tokens (`packages/connectors/src/notion.ts:20`); goes away under #53.

## Waiting on owner

- Approve #308, #303. The bypass read for #269 (#302). Later: the IAM word for #307. Owner PRs still open: #251, #253, #256. #201 blocked on #277; #82, #76, #50, #35 and other `owner-action` items in the hygiene report.

## Process notes (for `retro`)

- The `main` ruleset does not require up-to-date branches (`strict_required_status_checks_policy: false`); only the gate's rule caught #267's untested combination with #261. The lead brought the gate back once before the branch was updated (retro #145, watched).
- `## Live` must carry every ❌ from `release`'s report: #196's first `## Live` dropped one (corrected).
- #306: 6 reviewer rounds on the send/retry logic, each finding a new sequence until the lead asked for the invariant and an exhaustive sequence test (round 4). The lead skipped the reviewer on round 6's head; the gate refused on gate 5.

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-12-01 | 2026-12-02 (overdue) |
| `watch`, weekly | 2026-11-27 | 2026-12-04 |
| Security sweep, monthly | 2026-12-01, access (#245) | January: billing |
| Kb audit, weekly | 2026-12-02, status files (#276) | next area in rotation; `kb/plan.md` is over 400 words |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | never | 2026-12-04 |
| `retro` | ✅ #196 (R-029, #299), #145 (R-030, #303) | #113, #277 when delivered |

## Next run's first action

Check whether the owner approved #308, #303 or #302 outside a session; verify any merge (`release`, `## Live`, `retro`). Then `watch` daily, then #306 to the gate.
