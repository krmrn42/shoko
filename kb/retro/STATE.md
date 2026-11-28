# Retro state

Last run: 2026-11-27, the fifth: delivery of #77 (PR #104, CI only, nothing deployed). Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PRs #151, #157, #164, #171 and #178 wait for the owner; issues #165 and #179 are open.

## Watermark

- Lead session `5d7a7958-4dff-41fe-a68e-5277c07c776b` (repository root's project dir), read up to `2026-11-27T21:26:41`.
- #104 was built outside the lead, in the owner's session `566e5407-e6f0-4be9-bef1-bbd0b604e1f6` (repository root's dir), read in full (16:33:53 to 16:46:21).

## Covered: #77, PR #104

- Owner's words 16:33:53; the session found #77 at 16:34:52 and closed it instead of filing a new issue. PR at 16:37:55, demo runs, last message at 16:46:21. The owner merged at 16:47:00 (merge commit `d5b16e9`), with no review and no gate. Ruleset 28249288 was created at 16:47:38 UTC and last updated at 16:48:56: six checks, squash only. `main` has had no branch protection since then. `## Live` at 18:05, citing run 46043473962 on #111. Lead time from creation (never `ready`, no triage): 13 h 50 min. From the owner's ask to the merge: 13 min.
- Cost: 28k output tokens, no subagents, 0 round trips, 1 owner touch plus the merge. The lead's verification reused the gate's #111 evidence and cost nothing extra.
- Effect: CI on kb-only and `.claude`-only PRs fell from 7 to 10 min (`check` 7m07s on run 46035245523) to 13 to 20 s, over about 27 runs from 17:11 to 18:38. Memory PRs #159, #166 and #172 merged 24 to 38 s after they were opened. Two new checks exist: Terraform and Format.
- Checked the facts in the brief: six checks, three Docker checks pass and three are skipped on kb-only PRs (#111's gate comment, `gh pr checks 172`); `merge-gate.md:20` says four. The ruleset was created at 16:47:38 and last updated at 16:48:56, so "changed at 16:48" is close enough.
- What went right, and is kept: an existing issue was found before anything was built. Checks ran before CI (actionlint, prettier, the filters simulated on 18 paths, terraform validate). Draft PRs #105 and #106 showed the result, with a negative control: a planted trailing space, failed as intended in run 46035285758. The detector is fail-safe. The PR comment (7223645917) said "Not shown" for the one unproven claim, and the lead then closed it on `main`.

## Decided this run, and its pull requests

- R-008 (ask the owner without holding the session), R-009 (measures for deliveries outside the lead): changes PR #178. Memory: this PR.
- Issue #179 (`kb`): `kb/marketing/README.md:67` and the `ci.yml` header still say four checks and merge commits. This finishes R-002 in files retro may not change.

## Due next

- Nothing measured: R-001 to R-007 still wait for the owner. R-002 seen again: the gate re-derived the six checks on #111, #140, #142, #143, #162 and #168. R-003 seen again: #151's tool, run from its branch, listed both dirs with no hand copy; the parent dir still needs `--dir`.
- R-007: 2026-12-18. R-008: 2026-12-04, or after 3 lead sessions. R-009: after 5 retro runs. Both count from #178's merge.
- This run's own method (R-009 baseline): lead time from creation; cost from the session that pushed the branch.

## Watched, not changed (seen once)

- No CODEOWNERS file exists (#147). Since #104, a `.claude/`-only PR passes all six checks in 15 s, so armed auto-merge would merge one without the owner.
- Owner-merged PRs with no review or gate: #104 here (no defect), and #94 earlier (R-002's evidence).
- From earlier runs: parallel subagents share the lead's scratchpad; gate leftovers are lost when they get tracked; one owner-only line makes a whole PR owner-only; the test harness skips the origin check; #39; who decided to merge #93.

## Could not examine

- How the owner's message reached the session at 16:33 (the PR names a claude.ai session that has no local id); and why the ruleset replaced branch protection rather than being added to it.
