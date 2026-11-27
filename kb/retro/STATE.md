# Retro state

Last run: 2026-11-27, the fourth: delivery of #61 (PR #63). Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PRs #151, #157, #164 and #171 wait for the owner; issue #165 is open.

## Watermark

- Lead session `5d7a7958-4dff-41fe-a68e-5277c07c776b` (repository root's project dir), read up to `2026-11-27T18:32:30`.
- #63 was built before the lead existed, in session `14f8e74a-598b-4b06-b08f-7499ac7fa124` (`--dir ~/.claude/projects/-home-data-repos-github-com-krmrn42`), read 2026-11-26T20:26 to 2026-11-27T10:55 for #61 only.

## Covered: #61, PR #63

- Owner's words 20:26, issue 20:28, PR 20:47, review and journey test in parallel 20:55 to 21:02, one combined list, fixes 21:18, re-review 21:20. Held 9 h 40 min on the Stripe key (R-007). Merge of main 07:32, review 07:37, journey test 07:50, gate 07:53 (owner only: one terms sentence). Owner merged 10:31 at the judged head (`9de96ca` parent `b374cd3`). First deploy 17:09 (`d5b16e9`, attempt 4), release record #140 18:03, `## Live` 18:05. Never `ready`: lead time from creation 21 h 37 min.
- About 220k subagent output tokens: implementer 92k, reviews 15k, 9k, 16k, journey tests 24k, 43k, gate 21k. The round after the conflict with main cost about 80k of them.
- Checked the brief's facts: the release's production row (`kb/infra.md:429`) and the merge at the judged head are true. #135 is owner-action and was filed by the triager, but it covers only the connection screens. No issue tracked the navigation's screen-reader pass, so I commented on #135 (comment 7225682900).
- What went right, kept:
  - The coordinator held the reviewer's Lows (20:58) until the journey test reported (21:02) and sent one list. The result was one fix round and a 9k re-review. This is R-001's practice, working before #151 merged.
  - Ten measurable criteria were written from the owner's words in 2 minutes, and each became a journey check.
  - The reviewer re-did the merge with `git merge-tree`, and the gate re-hashed all 90 screenshots.

## Decided this run, and its pull requests

- R-007 (where the Stripe test key is): changes PR #171, for the owner. Memory: this PR.

## Due next

- R-001 to R-006: all still waiting for the owner (#151, #157, #164 unmerged). Nothing was measured.
- R-003, seen again: #151's digest tool, run from its branch, read both project dirs with no hand copy.
- R-002, seen again: the gate's verdict on #143 (18:27) ended with `--merge` after an earlier `--squash`. The lead squash-merged it by hand.
- R-001 measure caveat: #63's first review is inside "## Examination record", so the regex counts 0 commits after it. By the session the count is 3. Agents now post `## Review at`, so later PRs count correctly.
- R-007: 2026-12-18, or after 3 billing-path PRs merge after #171.

## Watched, not changed (seen once)

- Parallel subagents share the lead's scratchpad. #99's implementer overwrote #95's `pr-body.md` (18:09:29), and #95's implementer noticed and moved to its own folder. No wrong PR body was posted (#154, #155 checked). The risk is a shared `check.log` read as someone else's green.
- Gate leftovers lost when they were tracked: of "D18 notice, real screen reader, widths 390 to 1280", only D18 reached #70 and #117.
- One owner-only line (terms) makes a whole feature PR owner-only; under the lead's merges it would wait for the owner while `main` moves.
- From earlier runs: the test harness skips Better Auth's origin check; #39 (`deploy.sh --plan`); who decided to merge #93.

## Could not examine

- Why `~/.config/shoko/stripe-test-key` was never made, and whether the run is meant for other machines.
- Whether `scripts/e2e-stripe-test.sh` deletes an organization that has a connection (#165 asks).
