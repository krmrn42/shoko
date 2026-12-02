# Retro state

Last run: 2026-12-02 (UTC), the twentieth: #259 (P2, analytics shipped off), PR #274 (`21f9c4b`), Deploy 46803926800, verified at `6826cf0` (record #290), `## Live` 04:29:26. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #288 carries R-023, R-024, R-026, R-027 (its measure tool) and R-028, head `37caba1`. My pushes dismissed its 04:24 gate approval, so it needs `merge-gate` again, then the owner. R-027's fix is issue #291 (triage, then the owner). This run's memory PR: see the lead's report.

## Watermark

- Lead `1facb25f` to `2026-12-02T04:29:43`. Owner's session c6d3cd68 read: its digest, the implementer's commands, its end. `release` agent-ae0e94a330bb2cfc8: brief, smoke runs, the #290 edit.
- R-003: no hand-made copy. Worktree `.claude/worktrees/retro`; 0 refusals. `pushed` missed a subagent's push (R-028).

## Covered: #259

- Timeline: owner's request 23:48:45; three `researcher`s in parallel, 4 to 10 min each; 3 owner answers by 00:09:56; issue filed `ready` 00:06:15, with D31 (#264). Implementer 00:13:09, PR 00:43:49. Review and journey test 01:08; one combined list per round (01:39:52, 02:23:16), each within 20 s of the second report; round 3 had no findings (02:55:53). Gate `GATES PASS, NOT NOW` 03:03:08 (the brief lacked "stays to watch the deploy"); owner merge-path ask 03:03:38, answered about 03:36. APPROVE 03:37:22 at `21f3d65`, auto-merged 03:37:25. Deploy 03:37:29 to 03:40:45. `release` briefed by the lead 04:19:55, report 04:29:05.
- Lead time, `ready` to `## Live`: 4 h 23 min 11 s. Round trips: 0 refusals, 3 review rounds, 8 commits after the first review. Owner touches: 4 decisions in c6d3cd68; 0 for #259 in 1facb25f. Failed deploy attempts: 0 of 3. Escaped defects: 0.
- Cost: #259's own agents 554,177 output tokens (implementer 306,039, `reviewer` 110,517, `journey-tester` 91,481, gate 46,140). By the README's rule (the whole building session) 760,286, of which 128,978 went to D31's researchers and 77,131 to c6d3cd68 itself. `release` 42,664, whole for #259, #257 and #198. Lead 1facb25f: 113,256 for the session.
- Brief's facts. **False:** "#274 had no `merge-gate` or `journey-tester` review": `shoko-reviewer[bot]` reviewed it twice and approved the merged head; `reviewer` and `journey-tester` ran 3 rounds each, posted as the owner's login. #259's `## Live` repeats it ("with no `merge-gate` review"); the lead should correct it. #261 had a journey test (comment, at `56d164c`) and no gate. **True:** the CI cancel (03:39:37); #290 quoting "PR #261 (closes #257)" and the reopen at 04:28:27; the brief breaking `shoko-delivery`; `SMOKE_CHROMIUM` (04:21:38).
- Right, kept: (1) research and owner decisions before the brief: 0 asks during the build. (2) Shipped switched off; `release`'s checks would fail if analytics were on, and `## Live` lists what was not run. (3) R-001's one list per round, twice. (4) The `reviewer` caught a real Medium (a gzip bomb) before ship and re-proved the fix. (5) The gate held on one missing line and re-checked only that. (6) R-015's fix works: `6826cf0`'s CI finished through `31b1411`'s push.
- Wrong, by cost: (1) 3 rounds, 554k tokens; round 2's Medium was in a round-1 fix. Productive; R-001 counts 8, judge at its check. (2) Wrong closes: #257 twice in 49 min; 4 of 12 closing PRs since 11-20, each against a written rule: R-027. (3) `release` came 39 min after the deploy: c6d3cd68 promised the gate to brief it, then went idle. Same class as #173 (61 h): R-021, measured from the next such session. (4) The false "no gate" in `## Live`: once, watched. (5) `pushed` found no session: R-028.

## Decided this run

- R-027: issue #291, a workflow that reopens an issue closed by a PR with no `Closes #<n>` line for it; measure tool `kb/retro/tools/closes.py`. R-028: `pushed` also reads subagent transcripts.
- Merge dates written: R-015 (#252, 04:08:14); R-020, R-021, R-022 (#247, 04:14:19). R-009: 1 of 5 runs after #247, 1 miss (#259, the tool).

## Due next

- R-001, R-002 2026-12-04 or 5 ticket PRs (3 so far: #254, #281, #274); R-008, R-012, R-018 2026-12-04 or 3 lead sessions; R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-028 2026-12-22 after merge; R-009 after 4 more runs; R-016 to 2027-01-04.

## Watched, not changed

- Owner-login merges with no approval: #213, #235, #237, #243, #261 (#269 keeps the bypass); #173 past a refusal.
- Once each: a `## Live` saying a review never happened (#259); a gate's merge order that auto-merge on its own approval broke (#274 before #264); a lost implementer report (02:33:21); the local stack calling a real vendor on a pasted token; smoke-account sessions left open.

## Could not examine

- The owner's time outside sessions. `reviewer` and `journey-tester` transcripts beyond their reports. Whether #291's `ClosedEvent.closer` is set after an admin-bypass merge (set for #261 and #290).
