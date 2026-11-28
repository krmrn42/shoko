# Retro state

Last run: 2026-11-28, the seventh: delivery of #95 (PR #154, `c1c32db`; record PR #177, `2e966bc`). Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PRs #151, #157, #164, #171, #178, #190 and #192 wait for the owner; issues #165 and #179 are open.

## Watermark

- Lead session `5d7a7958-4dff-41fe-a68e-5277c07c776b` (repository root's project dir), read up to `2026-11-28T02:05:49`. Digest from #151's branch (`git show origin/retro/changes-2026-11-27:kb/retro/tools/session-digest.sh`): both dirs, no hand copy. The #95 events were before the last watermark; read again for this ticket.

## Covered: #95, PR #154

- `ready` 17:44:26 (6 min after `watch`'s production evidence, 17:38); owner "Let them expire" 18:00:10; brief 18:00:53; commit 18:04:22; PR 18:16:18; gate `OWNER ONLY` 18:31:22 (gate 8: #167 filed by the lead 18:32:31, no rerun); owner merge 21:20:32; Deploy run 46069667651 1 attempt, green 21:25:17; `release` brief 21:25:45, exclusion applied 21:27:39, report 21:32:15; #177 `MERGE` 21:35:21, merged 01:51:42; `## Live` 01:52:04. Lead time 8 h 7 min 38 s, of which 2 h 48 min owner merge and 4 h 19 min the criterion-4 question (R-008). 0 `DO NOT MERGE`, 0 review rounds, 1 commit. Owner touches: 3 decisions plus the merge.
- Cost (output tokens): implementer 39,524; gate #154 36,070; `release` window 23,159 (R-013); gate #177 16,079; total 114,832. Triage in a batch, not attributed. Lead session total 120,330.
- Brief's facts checked: `watch`'s 17:13 entry, the triage's M1 and failed criterion 2, the gate's steps, `release`'s plan, apply time, probes and count of 1, the three owner decisions: all hold on GitHub and in the transcripts.
- Went right, kept on purpose: triage turned production evidence into criteria with the probe and count-only method; the brief named the three files, what not to do and the criteria by link; one commit, tests failing on base, a fake-Google journey; the gate caught `infra/deploy.sh` (#39, and `deployer_reads_smoke_key`) and wrote ordered steps with "plan must show 1 to change, else stop", which `release` followed to the letter; exclusion live 7 min after the merge; probes 2 min later, read four times; the lead checked revisions and the live filter itself before `## Live`.

## Decided this run, and its pull requests

- R-012 (scratch folder of one's own, `CLAUDE.md`), R-013 (continued subagents count for their ticket): changes PR #192. Memory: this PR.
- R-004 and R-008 rows gained #95 evidence; no new suggestion for them.

## Due next

- Nothing measured: R-001 to R-013 wait for the owner. R-007: 2026-12-18. R-008, R-012: 2026-12-04, or after 3 lead sessions. R-009: after 5 retro runs. R-010: 2026-12-11 or 10 judged PRs. R-011: 2026-12-18 or 3 researcher PRs. R-013: after 3 runs with a continued subagent. All count from their PR's merge.

## Watched, not changed

- Worktree-guard refusals: 57 of 93 subagent tool errors in 5d7a7958, 12 agents; refused and allowed commands share shapes, so no simple rule; under 1% of output tokens.
- Criterion 4 of #95 ("re-checked; a change is the owner's") was treated as the owner's to re-check (brief, gate step 7, ask 21:32:46): one owner touch, 4 h 19 min of lead time. Once.
- One `release` subagent carried five deliveries (17:35 to 02:06+, 122,826 tokens, unfinished). Effect on quality not seen.
- Gate 8 FAIL in ticket PRs: #154 (fixed in 1 min, no rerun), #161. From earlier runs: no CODEOWNERS (#147); owner-merged PRs with no gate (#104, #94); #39; who decided to merge #93.

## Could not examine

- A real Google sign-in after the exclusion (needs a person's account, #74); the 2 h 48 min of owner time outside the session.
