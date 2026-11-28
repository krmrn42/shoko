# Retro state

Last run: 2026-11-28, the ninth: delivery of #195 (PR #200, `e67e7f3`; record PR #203, merged). Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PRs #151, #157, #164, #171, #178, #190, #192 and now #206 wait for the owner; issues #165, #179, #197, #198, #205 are open.

## Watermark

- Lead session `5d7a7958-4dff-41fe-a68e-5277c07c776b` (repository root's project dir), read up to `2026-11-28T03:18:44`. Digest and `subagent-stats.py` taken from #151's and #192's branches with `git show`, no hand copy (R-003, R-013: yes, though not merged). Events from 02:00 were read again for #195's start.

## Covered: #195, PR #200

- Red from 00:00 (PR #200's analysis); gate on #161 found it 02:09:27; lead's CI rerun cancelled by its own kb merges 02:10:05, failure shown 02:17:26; issue and `ready` 02:17:57; brief 02:18:04; commit 02:27:48; PR 02:31:13; report 02:42:02; gate 02:42:11; `DO NOT MERGE` (gate 8) 02:45:41; #201, #202 filed 02:46:19; `MERGE` 02:46:58; merge 02:47:17; Deploy 46099762908 1 attempt, green 02:51:14; CI 46099762869 green 02:57:42; `release` 02:58:11, verified 03:08:04; `## Live` 03:08:25. Lead time 50 min 28 s. 1 `DO NOT MERGE`, 0 review rounds (no reviewer: no billing code changed), 0 commits after the first review.
- Cost (output tokens): implementer 34,844; gate #200 23,607 (refusal 17,948, rerun 3,772); `release` window 9,751 (continued subagent, `subagent-stats.py tokens`); gate #203 10,947; total 79,149. Lead session total 146,556.
- Brief's facts checked: the gate's local finding and the cancelled runs (comments on #161, runs 46095937077, 46096714267); the test-not-projection cause and the gate's mutation of `limits.ts:380` (comment 7232576736); #201, #202; gate 8 on the same head. All hold.
- Went right, kept on purpose: the gate runs the full check locally on the merge with `main` (that, not CI, found the red `main`); the issue's criterion 2 asked for proof that production is right when the fix is test-only, and the lead asked the gate to test that claim itself; the implementer's 708-date sweep; the gate's "what would pass" let the lead fix gate 8 in 35 s without a new head; gate 8 turned an "observation" into #201 (P1, owner decision); the lead held kb merges until shipping CI finished (`kb/lead/STATE.md`), 0 cancelled runs since.

## Decided this run

- R-016 (#205: sweep tests that read the real clock, before 11-30/12-01), R-017 (#206: one sentence in `shoko-testing`'s rule row). Memory: this PR.
- New evidence added to R-006 (#194, #200 gate 8), R-012 (33 of 45), R-015 (interim practice held).

## Due next

- Nothing measured: R-001 to R-013 and R-017 wait for the owner; R-014 to R-016 for their issues. R-007, R-014, R-017: 2026-12-18. R-008, R-012: 2026-12-04, or after 3 lead sessions. R-009: after 5 retro runs. R-010, R-015: 2026-12-11. R-011: 2026-12-18 or 3 researcher PRs. R-013: after 3 runs with a continued subagent. R-016: 2027-01-04. All count from their PR's merge or issue's close.
- #205 has a deadline the triager should see: 2026-11-29/30 and 12-01 00:00 UTC.

## Watched, not changed

- Test-only deploy verified like any other: `release` 9,751 plus gate on the record 10,947, 26% of the ticket's cost. 1 of the last 72 merged PRs touched only tests. Once.
- `release` started 7 min after Deploy was green: the lead's one tool call watched Deploy and CI together. Once.
- `shoko-deploy` item 2's exception names only a failed deploy's fix; the lead read it to cover the fix of a red `main`, correctly, without asking. No cost.
- Digest's `TURN` line at 02:57:37 says 32,831 s; the turn was about 10 min. No measure uses it.
- From earlier runs: one `release` subagent for many deliveries (now 183,155 tokens, six tickets); no CODEOWNERS (#147); owner merges with no gate (#104, #94); #39. Eight changes PRs open, oldest about 10 h: no measure can start until the owner merges.

## Could not examine

- Whether the 10 candidate tests in #205 fail at month end (needs a test run with a fixed date; that is #205); the owner's time outside the session.
