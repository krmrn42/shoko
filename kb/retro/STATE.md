# Retro state

Last run: 2026-11-28, the tenth: delivery of #109 (PR #161, `bc3ee34`; record PR #211, merged as `e50dd75`). Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PRs #151, #157, #164, #171, #178, #190, #192, #206 and now #215 wait for the owner; issues #165, #179, #197, #198 are open; #205 closed as not true.

## Watermark

- Lead session `5d7a7958-4dff-41fe-a68e-5277c07c776b` (repository root's project dir), read up to `2026-11-28T04:14:22`. Digest and `subagent-stats.py` taken from #151's and #192's branches with `git show` (R-003, R-013: yes, though not merged). I read the owner's session 63804c9a from 03:00 for #156.

## Covered: #109, PR #161

- Issue 11-27 17:38:23; triage and `ready` 17:43:09 (local reproduction); brief 18:00:40; commits 18:08:32, 18:16:49; PR 18:24:46; report 18:34:27; gate brief 21:26:04; `DO NOT MERGE` (gate 8) 21:34:17; #186, #187 filed 01:52:21; `MERGE` 02:01:58, re-checks 02:09:05 (found the red `main`, #195) and 03:04:22; merge 03:08:30; Deploy 46101413980 1 attempt, green 03:12:18; CI green 03:17:57; `release` 03:18:22; cooldown wait 03:20 to 04:07; owner 04:09:08; stop 04:09:43 (PR #211 open since 04:09:37); fresh `release` 04:10:03 to 04:13:55; `## Live` 04:14:15. Lead time 10 h 31 min, of it 7 h 09 min behind two asks (R-008). 1 `DO NOT MERGE`, no reviewer, 0 commits after the first gate comment.
- Cost (output tokens): implementer 53,517; gate 18,078; re-check gate 39,200 (shared with #168, #176); `release` window 24,238 (`subagent-stats.py tokens`); fresh `release` 16,533; gate on #211 `MERGE` 04:16:28 (tokens not read: after the watermark); total 151,566 without it. Lead session total 162,328.
- Brief's facts checked. These hold: the triager's reproduction; gate 8 and the filing of #186 and #187; the stop at 04:09:43; the fresh agent's 4 min; #156 at 03:56:09, whose Deploy 46105180878 went green. These do not hold: "about 3 h 40 min" for a red `main` and #99's verification (the first `MERGE` to the merge took 1 h 07 min); "seven deploys" (there were 5 verifications plus 4 other messages); "looping on a placeholder check" (it tripped once and was fixed in 15 s; the 47 min was the cooldown its brief named); "500k tokens" (24,238 output; 447k is the size of its context).
- What went right, kept on purpose: the triager reproduced the crash before raising P1, and the lead checked the claim itself (17:43:51). Gate 8 was fixed on the same head, by filing issues. The gate's re-check on each new `main` found the red `main`. kb merges were held until CI on `bc3ee34` finished, with 0 cancelled. `release` matched `9c9ea0f` to `bc3ee34` in about 1 min when #156 redeployed during its check. The fresh agent's brief, "check its record, then publish it", took 3 min 52 s.

## Decided this run

- R-018 (#215: one job per agent) and R-019 (#215: `--sync` only on deploys that change code web or the worker runs). Memory: this PR.
- R-016 declined, because #205 was not true. R-008 gained #109's evidence.

## Due next

- Nothing measured yet: no changes PR has merged. From each PR's merge or issue's close: R-008, R-012, R-018 2026-12-04 or 3 lead sessions; R-010, R-015, R-019 2026-12-11; R-007, R-014, R-017 2026-12-18; R-011 2026-12-18 or 3 researcher PRs; R-009 after 5 retro runs; R-013 after 3 runs with a continued subagent (this run reported its window with the tool); R-016 watched to 2027-01-04.

## Watched, not changed

- 64 of the session's 108 tool errors were the worktree-isolation refusal, in 14 agents. It is a check in the harness, its message says how to fix the command, and some refused commands ran no git at all (`gh`, `ls`). There is no precise rule to write, so it is only watched.
- The lead took the owner's "drifting" as fact without reading the agent's last calls. It compared context sizes (500k against 100k) as if they were work, and its feedback report names a cause the transcript does not show. `shoko-delivery` already says to verify what the owner reports. Seen once.
- The lead's status lines at 03:24, 03:30 and 03:46 did not name the cooldown its own brief had set. Seen once; R-019 removes this case.
- The owner merged #156 with no gate verdict. Its `.gitignore` change redeployed production during a verification. This is the third such merge (#94, #104, #156); this time it cost about 1 min.
- Self-check: R-016 was filed on grep counts. Before filing a claim that something "may fail", run one case first.
- Nine changes PRs are open, the oldest about 11 h, and no measure can start until the owner merges.

## Could not examine

- A real dropped connection in production (none seen yet; `watch` checks for 7 days); the owner's time outside the session.
