# Retro state

Last run: 2026-11-28, the eighth: delivery of #99 (PR #155, `928d59d`; record PR #194, open). Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PRs #151, #157, #164, #171, #178, #190, #192 wait for the owner; issues #165, #179, #197, #198 are open. No changes PR this run: both changes are tooling, filed as issues.

## Watermark

- Lead session `5d7a7958-4dff-41fe-a68e-5277c07c776b` (repository root's project dir), read up to `2026-11-28T02:22:32`. Digest and `subagent-stats.py` taken from #151's and #192's branches with `git show`, no hand copy (R-003, R-013: yes, though not merged). #99's events before the last watermark were read again.

## Covered: #99, PR #155

- `ready` 17:44:33; brief 18:00:47; commits 18:08:26; PR 18:18:06; journey PASS 18:36:50, review 18:42:16 (both `c0e949e`); fix list 21:26:00; `720c6ea` 21:27:01, report 21:42:03; gate brief 01:52:49; `DO NOT MERGE` 01:55:39 (gates 4, 5: examinations on the older head); deltas 01:58:01, 01:58:47; `MERGE` 02:00:13; merge 02:00:48; Deploy 46095937097 1 attempt, green 02:04:49; `release` 02:05:07, NOT COMPLETE 02:15:54, third throwaway 02:18:07, verified 02:22:04; `## Live` 02:22:28. Lead time 8 h 37 min 55 s, of which 6 h 54 min behind two `AskUserQuestion` calls (R-008). 1 `DO NOT MERGE`, 2 review rounds (first and delta), 1 commit after the first review.
- Cost (output tokens, `subagent-stats.py tokens` windows): implementer 78,592 (fix round 8,016); reviewer 81,967 (delta 10,409); journey-tester 31,389 (delta 5,102); gate #155 24,039 (refusal 16,392); `release` window 42,771 (continued subagent; 32,261 before the third throwaway); total 258,758. Gate #194 still running. Lead session total 131,013.
- Brief's facts checked: the two examinations and #181, the combined list, `720c6ea` and `237e1f6`, the refusal's gates, the delta's D1 and D2 on #148, `release`'s revocation cause and third throwaway, the 18:09 scratchpad clash: all hold in the transcripts and on GitHub.
- Went right, kept on purpose: one combined list of two items, the rest filed (#181 to #183, #117), delta Lows routed to #148, not a fix round (R-001's practice, before its merge); the gate's "what would pass" let the rerun take 4 min 34 s; merge pinned to the judged head after checking `main`, P0s and head; running gates told `main` moved (02:05:11); `release` refused to count evidence that did not exercise the rule and stayed inside the brief's two throwaways; the lead checked revisions before `## Live`.

## Decided this run

- R-014 (#197, committed OAuth connect check), R-015 (#198, CI on `main` not cancelled). Memory: this PR.
- New evidence added to R-001, R-002, R-008, R-012; no new suggestion for them.

## Due next

- Nothing measured: R-001 to R-013 wait for the owner, R-014 and R-015 for their issues. R-007, R-014: 2026-12-18. R-008, R-012: 2026-12-04, or after 3 lead sessions. R-009: after 5 retro runs. R-010, R-015: 2026-12-11. R-011: 2026-12-18 or 3 researcher PRs. R-013: after 3 runs with a continued subagent. All count from their PR's merge or issue's close.
- R-008 (#178) now carries the largest measured cost: 6 h 54 min of #99's lead time and 4 h 19 min of #95's.

## Watched, not changed

- Gate run on a head the examinations did not cover, though `shoko-delivery` says re-examine the new commit (lead brief 01:52:49): about 3 min and part of 16,392 tokens. Once.
- Worktree-guard refusals: `release` 15 tool errors over its life, at least 7 of them the git-form refusal. Small against its tokens, as before.
- From earlier runs: one `release` subagent carrying many deliveries (now 163,264 tokens, five tickets); gate 8 FAIL in ticket PRs; no CODEOWNERS (#147); owner merges with no gate (#104, #94); #39.

## Could not examine

- The owner's time outside the session; a Google sign-in from an authorization request and a real client (need a person); gate #194's verdict (still running).
