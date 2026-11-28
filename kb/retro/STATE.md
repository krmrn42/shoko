# Retro state

Last run: 2026-11-27, the sixth: delivery of #112 (PR #142, kb only, no deploy). Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PRs #151, #157, #164, #171, #178 and #190 wait for the owner; issues #165 and #179 are open. #189 was closed unmerged: its body quoted a negated closing keyword and GitHub linked it to issue 160; #190 replaces it.

## Watermark

- Lead session `5d7a7958-4dff-41fe-a68e-5277c07c776b` (repository root's project dir), read up to `2026-11-28T01:53:24`. Digest from #151's branch (`git show FETCH_HEAD:kb/retro/tools/session-digest.sh`): both dirs listed with no hand copy.

## Covered: #112, PR #142

- `ready` 17:41:37 (triage split #69 at 17:44); plan OK from the owner about 17:59 (ask 17:53:30); brief 18:00:57; PR 18:04:19; gate brief 18:05:30 (three kb PRs in one run); `MERGE` 18:09:45; squash merge 18:10:36 (`2a95ab9`); `## Live` 18:10:56. Lead time 29 min 19 s. 0 round trips, 0 owner touches for this ticket alone. #113 re-triaged 18:19:28.
- Cost: researcher (Sonnet) 17,167 output tokens in 3 min 16 s, 2 errors (worktree guard refused a compound `git checkout` + heredoc, retried in 2 s; a `grep` exit 1). Gate 25,321 for three PRs, about 8.4k each.
- Checked the brief's facts: the triage split (#69 comment 17:44:01), the gate's three criteria and its quote checks, #113's re-triage all hold. The partial reads are in the kb section and the handback, not the PR body. I measured the RFCs: §4.1.2.1 starts at character 63,809 of 163,498, and RFC 9700 §4.11.2's quotes sit at about 90,300 of 124,673, both inside the 100,000 read. The Claude Code docs' unread part (after line 1,100 of `.md`) holds nothing on authorization error redirects; it has the v2.1.229 `127.0.0.1` callback note.
- Went right, kept on purpose: the issue's criteria named sources, clients, "Not found is an answer when stated with where it was looked for" and who works on it; the brief pointed at the issue as the criteria and added nothing; the researcher said what it had not read; the gate checked quotes at source and noted "Refs", so the lead closed #112 by hand; the lead checked that `main` had moved only through kb memory PRs before merging on an older verdict (18:10:20).

## Decided this run, and its pull requests

- R-010 (a brief stays inside one issue and the agent's definition, no closing keyword), R-011 (researcher reads cut pages whole): changes PR #190. Memory: this PR.
- R-006's measure changed before first use: gate headers vary (`## merge-gate verdict:`, `## merge-gate:` on #154 and #177, `## Merge gate:` on #155); now `test("^## [Mm]erge.gate")`.
- R-008 seen again: third ask at 21:32:46, answered 01:51:32; reports waited up to 4 h 18 min (comment on #178).

## Due next

- Nothing measured: R-001 to R-011 wait for the owner. R-007: 2026-12-18. R-008: 2026-12-04, or after 3 lead sessions. R-009: after 5 retro runs. R-010: 2026-12-11 or 10 judged PRs. R-011: 2026-12-18 or 3 researcher PRs. All count from their PR's merge.
- Gate 8 ("Not done is tracked") failed in ticket PRs #154 and #161 as well as records PRs; R-006's change would reach them through `shoko-done`, its measure does not.

## Watched, not changed

- Subagents write in the lead's scratchpad: seen again, the #112 researcher wrote `scratchpad/section.md` (18:04:04). No collision seen yet; `shoko-delivery` already says "one scratch folder".
- No CODEOWNERS file (#147). Owner-merged PRs with no gate: #104, #94. From earlier runs: gate leftovers lost when tracked; one owner-only line makes a whole PR owner-only; the test harness skips the origin check; #39; who decided to merge #93.

## Could not examine

- Whether a closed-source client (claude.ai, Claude Code, Cursor, ChatGPT) depends on an error redirect: no one can see it until #113 ships and someone connects; the hedge in #142 covers that.
