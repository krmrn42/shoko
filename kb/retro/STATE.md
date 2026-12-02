# Retro state

Last run: 2026-12-02 (UTC), the seventeenth: #146, fix PR #173 (`78ec35e`, merged by the owner's login 11-28 05:49:44 with `DO NOT MERGE` standing), script PR #254 (`40559cf`); `## Live` by lead 1facb25f at 00:26:08 (the brief said about 00:40). Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 #272 (R-025) is filed, not triaged. No change to how we work this run, so no branch for #247; R-023 (`fce9462`) and R-024 (`c08226a`) still wait on theirs. This run's memory PR: see the lead's report. #144's memory PR #271 merged 12-02 00:35:41.

## Watermark

- Lead `1facb25f` to `2026-12-02T00:36:15` (my own start). Re-read for #146: `5d7a7958` (11-27 18:05 to 11-28 05:20) and the owner's `87bc6931` (11-28 04:00 to 11-30 19:02).
- R-003: no hand-made copy. Harness worktree `agent-a122a704b2b17faf2`. Refusals: 3 of my commands (a `git -C … show` chain; two that named an env variable holding `GITHUB`), redone as plain commands.

## Covered: #146

- `ready` 11-27 18:05:27; implementer 18:26:13 to 18:49:46, PR #173 18:38:30 (1 commit). Review brief 21:26:12 and gate brief 01:52:53, each behind an `AskUserQuestion` (R-008's baseline). Gate `DO NOT MERGE` 02:12:04 (gates 1, 8: criterion 4's `e2e-local` and CIMD not run); lead asked the owner in its report text 02:18:34, never answered. The owner's session listed #173 among "owner-authored open PRs" to "merge or close" before the ruleset (04:18:52, 05:14:34) without its verdict; merged 05:49:44, deployed 05:49:47, unverified 61 h until `release` 11-30 18:54 (agent-a6a09b56d9fa0aed5). Triage 11-30 17:45:55 (`ready` again), triage 12-01 23:49:45; brief 23:54:24; PR #254 23:58:59, `APPROVE` 00:13:09, merged 00:13:13; CIMD and Disconnect rounds 00:10:51 and 00:18:46; `## Live` 00:26:08.
- Lead time 4 d 6 h 20 min; of it 30 h 9 min from the 11-30 triage (means ready, #218) to the next lead's brief, with no lead run: the same ~29 h as #51/#123. Round trips: #173 1 refusal + 1 review, 0 commits after it; #254 0; 2 send-backs on the issue. Owner touches on #146: 0.
- Cost (README): 230,156 output tokens. 5d7a7958: implementer 56,317, reviewer 44,358, gate 28,973. 1facb25f: implementer agent-af634c5ecaa7e1ef4 69,586 (windows by `subagent-stats.py tokens`: e2e-local and #254 28,867; CIMD 18,991; Disconnect 21,728), gate 14,331, `release` 16,591. Not counted (no `#` first): `release` "Verify PR #173 in production" 37,160; the 11-30 triager's batch. Lead 1facb25f 57,128 by 00:36.
- Right, kept: (1) the lead re-read the frozen criterion 4 after the report (00:10:29) and sent CIMD back before the gate's verdict (00:13:09), instead of trusting two triages' restatement. (2) Gates precise: #173's named both missing items and two ways to pass; #254's caught that "nothing ships" was false for the workflow and told `release` no `--sync` (R-019 followed). (3) Criterion 4 ran on the standing `testshoko` installation with no owner ask (R-020's direction); CIMD shown with claude.ai's public document, its limit stated in `## Live`. (4) `## Live` names what was not verified. (5) `SendMessage` only for the agent's own ticket (R-018).
- Wrong, by cost: (1) A P1 auth change ran 61 h in production unverified, after an owner-login merge past a refusal (R-021, #269: data, not a new change). (2) ~30 h with the next check ready and no lead run, second time (#51/#123): the owner's cadence, no rule can fix it; said to the lead. (3) 7 of 13 push-started deploys changed no runtime file; #254's cost a deploy, a `release` run and record #268: R-025, #272. (4) The 11-30 triage (agent-a921908ee594bae79) restated criterion 4 as `e2e-local` only though PR #173's "Not done" had two ❌; the 12-01 triage and the brief followed it: 2 extra rounds, about 15 min. Once: watched. The lead's account that the #254 gate named Disconnect is not in the review (CIMD only); the gate on #173 had taken Disconnect as shown.
- CI of `40559cf` cancelled twice by retro memory PRs #265 and #270 (run 46776946127): R-015 data.

## Decided this run

- R-025 (issue #272). R-013: 2 of 3 runs. R-023 not merged; for the record, #146's `## Live` has no check that passes with the issue open (no).

## Due next

- R-001, R-002 2026-12-04 or 5 ticket PRs after 11-28 06:19 (#254 the first: 0 commits after review, merged at the approved head); R-008, R-012, R-018 2026-12-04 or 3 lead sessions after 11-28 (1facb25f the first); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-025 2026-12-22 after merge; R-009 after 5 runs after #247 merges; R-013 after 1 more run with a continued subagent; R-016 watched to 2027-01-04.

## Watched, not changed

- PRs merged by the owner's login with no approval: #213, #235, #237, #243 (#269), and #173 past a refusal. Days with no lead run while an agent's check was ready: #51/#123 ~29 h, #146 30 h.
- Once each: `owner-action` kept after an agent gained the means (#51, #123); an unchecked premise in a brief; an owner answer given as a new issue (#147, #212); two PRs on one status file merged out of gate order (#177, #168); a triage restating frozen criteria narrower (#146). `shoko-deploy:41` says records PRs open without auto-merge, against D28 and its line 14 (in #272).

## Could not examine

- The owner's time outside sessions; why the owner session that ran #173's production check (11-30 18:54) did not run criterion 4's check; sessions ebbd9b13, 69ab7f57, c6d3cd68.
