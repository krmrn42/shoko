# Retro state

Last run: 2026-12-03 (UTC), the twenty-fourth: #295 (P2 security: open client registration accepts only the return addresses a real MCP client needs). PR #315 merged as `0def0df` 00:09:47, Deploy 47000954962 (attempt 1, green), replaced by `7ed4978` (#287) at 00:17:35; records PR #320, `## Live` 00:23:24. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #321 (R-033, R-034; auto-merge armed) needs `merge-gate`, then the owner. Memory PR: the one carrying this file. #303 (R-030, R-031, R-009's sentence) merged 2026-12-03 00:12:34.

## Watermark

- Lead `1facb25f` to `2026-12-03T00:23:49`. Session `1596e40d` (no launcher, 00:15 to 00:20, 1 turn) not read. Read: the #295 agents' briefs, the push commands of the three `journey-tester`s after 16:40 (a8a0b22, a69c28f, a2758d0), and the session's compaction summaries.
- Started with `isolation` (R-029 regression), so this run worked in its harness worktree `agent-a491b78352411df49`, not `.claude/worktrees/retro`; 3 worktree refusals.

## Covered: #295

- Timeline: filed 12-02 06:33:41 (`blocked` on research #297); #314 merged 16:13:16; re-triage 16:18:29, `ready` 16:23:06; brief 16:24:06; PR 16:41:12; the implementer's `reviewer` 16:41:33 to 16:50:23 (2 Lows), answered in `dc26d1c` 16:52:00. GitHub Actions outage: no CI until 19:17:13, after the lead closed and reopened #315 (19:13:34). `reviewer` re-check of `dc26d1c` 19:29 to 19:33 (none); gate 19:33:54, refused 19:38:24 (gate 6: Other tab); `ac0b851` 19:43:55; journey 19:55 to 19:58 (member dead end caused by the fix); `5cd4806` 19:59:56; re-check 20:12:51; gate refused 20:15:17 (gates 3, 4: no screenshots); owner ask 20:15:49 to 22:12:52; push refused 22:13:26; owner pushed `cd4a4a0` 22:21:58; gate approved 22:24:11; owner 00:09:44; Deploy 00:09:50 to 00:13:38; `release` 00:14:28 to 00:22:50; `## Live` 00:23:24.
- Lead time, `ready` to `## Live`: 8 h 0 min 18 s, of it waiting 6 h 7 min 20 s: Actions outage 2 h 25 min 13 s, owner's answer 1 h 57 min 3 s, owner's approval (D10 is owner-only) 1 h 45 min 4 s. From creation 17 h 49 min 43 s. Round trips 5 (2 `DO NOT MERGE`, 3 rounds with findings); commits after the first review 3. Owner touches: 2 messages, 1 answer, 1 manual push, 1 approval. Failed deploys 0 of 1. Escaped defects 0.
- Cost: `#295` agents 351,544 output tokens (implementer 89,980, `reviewer` 48,644 (started by the implementer), gate 47,190 over three verdicts, triager 45,868 (it also triaged #296, counted whole), `release` 44,606, re-triage 28,885, re-check 23,866, `journey-tester` 22,505). Apart: #297's researcher 29,983; `claude-code-guide` 11,495 (no ticket; the classifier question). Lead 1facb25f 330,646 for the whole session.
- Brief's facts. **True:** 1 to 10 as handed in, checked on GitHub and in the transcripts (reviews 6155229179, 6157525587, 6157606415, 6158187897, 6160104343; journey comments 7357009380, 7357393280; #287 merged by the owner's login 00:14:14 with 0 reviews, 42 files; Deploy 47001587467; `scripts/smoke-prod.sh` has no registration step; `autoMode` now holds `$defaults`, a shoko entry and the `evidence/pr-*` allow rule). **Added:** the #307 tester's brief at 19:31:07 said "Do not push" too, and the classifier refused it first (19:37:16).
- Right, kept: (1) blocker to build in 10 min 50 s: #314's merge to re-triage 5 min 13 s (the lead's merge watch), `ready` to brief 60 s; the research kept Cursor's `https` callback, and the widening was flagged to the owner; (2) the implementer started its `reviewer` 21 s after the PR, described `#295`, and answered in 2 min 36 s; (3) in the outage the lead checked the status page, merged nothing that ships, and restarted CI within 4 min of recovery; (4) a `reviewer` re-check of the moved head before the gate (4 min, 23,866) avoided #306's gate 5 refusal; (5) gate 6 looked beyond the diff and caught the dashboard's promise; the journey check then caught a dead end the fix made; (6) the lead asked `claude-code-guide` rather than guessing and found the settings cause in 81 s; (7) `release` saw #287 replace `0def0df` and re-ran its checks; `## Live` came 34 s after its report, with four ❌.
- Wrong, by cost: (1) `journey-tester` briefs said "Do not push" (twice, after the 18:05 summary); the classifier refused the evidence pushes, the gate refused, and the owner was touched four times: R-033. (2) After the 18:05 summary the lead dropped R-029 (6 of 7 agents isolated, 4.9 errors each) and asked with `AskUserQuestion` while #307 could move (R-008): R-034. (3) Gate 6: in-app copy is on no list (triage, `shoko-done` item 4); once, watched. (4) The owner's unreviewed #287 overtook `release` and removed #315's own rollback target: the sixth owner-login merge with no approval, watched. (5) A brief again assumed a smoke-test check that does not exist (#145, #295): evidence on #197 (issuecomment-7363336296).

## Decided this run

- R-033: `shoko-delivery`: briefs do not restate an agent's own rules; pitfall row. In #321.
- R-034: `team-lead.md`: re-read itself and `kb/lead/README.md` from `origin/main` after a summary or a change. In #321. Tool `subagent-stats.py briefs`.
- R-009 result: did not (3 of 5 after #247), kept with #303, measured again (1 of 5: 0). Progress: R-001, R-002 (#315 outside the five), R-008 (measure clarified), R-010, R-019 (5 of 5), R-023 (4 of 5, no), R-024, R-029 (cause), R-030, R-031 (merged).

## Due next

- R-001, R-002 2026-12-04; R-008, R-012, R-018 2026-12-04 or 3 lead sessions (1facb25f the first); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-032 2026-12-22 after merge or close; R-033, R-034 2026-12-24 after #321; R-009 after 4 more runs; R-016 to 2027-01-04.

## Watched, not changed

- Owner-login merges with no approval: #213, #235, #237, #243, #261, #287 (overtook a verification). Owner waits: #196, #113 6 h 35 min; #295 3 h 42 min.
- Once each: in-app copy missing from the words lists (#295); a brief naming the wrong place for an owner decision, fixed in 18 s (#295); a criterion contradicting a kb record (#145); a two-way door asked of the owner (#196). Twice: smoke-account sessions left open (#279, #113).

## Could not examine

- Whether the auto-mode settings alone, without the brief's line, would have refused the push (no case yet). Session 1596e40d. Production. The owner's time outside sessions.
