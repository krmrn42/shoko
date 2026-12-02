# Retro state

Last run: 2026-12-02 (UTC), the twenty-third: #113 (P1 security: no redirect to an unapproved client's address) and finding #69, closed with it. PR #308 merged as `6b91bea` 14:57:38, Deploy 46908754887 (attempt 1, green), records PR #311 (`9938494`), `## Live` 15:12:33. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #303 (R-030, R-009's sentence, now R-031; head `914ef87`, auto-merge armed) needs `merge-gate` again, then the owner. Memory PR: the one carrying this file.

## Watermark

- Lead `1facb25f` to `2026-12-02T15:12:53` (its end so far). Read: the commands of #113's implementer, the `reviewer` and `journey-tester` it started (agent-a4906b0267cb9a659, agent-a5b0086dd1fc95e8a) and `release` (agent-acd043e67cdeba174); every skill load of the session; the lead worktree's reflog.
- Worked in `.claude/worktrees/retro`; 0 refusals.

## Covered: #113

- Timeline: filed 11-27 17:41:36 (`blocked` on #112's research and #145). `## Live` of #145 07:19:54; re-triage 07:20:10, `ready` 07:24:20; brief 07:25:16; PR 07:53:29; the implementer's own examiners on `521ae72` 07:54:20 to 08:03:39, both answered in one comment 08:04:40 (`3b60631`, comments only); gate 08:17:00, approved 08:21:24; owner 14:57:34, merged 14:57:38 (the lead's background watch reacted 14:58:05); Deploy 14:57:42 to 15:02:19; `release` 15:02:53 to 15:11:44; `## Live` 15:12:33 on #113, #69 closed 15:12:36.
- Lead time, `ready` to `## Live`: 7 h 48 min 13 s, of it 6 h 35 min 10 s waiting on the owner (D17 and `kb/architecture.md` are owner-only); from creation 4 d 21 h 31 min. Agent work about 1 h 13 min. Round trips 1 (0 `DO NOT MERGE`, 1 review round); commits after the first review 1. Owner touches: 0 messages in the window, 1 approval. Failed deploys 0 of 1. Escaped defects 0.
- Cost: `#113` agents 237,274 output tokens (implementer 136,012, `release` 47,034, gate 27,518, triager 26,710), plus 65,893 by the two the implementer started (`reviewer` 54,765, `journey-tester` 11,128): 303,167 (#145: 468,085). Lead 1facb25f 230,754 for the whole session.
- Brief's facts. **True:** the merge, Deploy, `release` window and PR #311; the gate's approval at `3b60631`, its 390 px dark reading left to `release`, its throwaway replaced by the brief (`kb/infra.md` record); `release`'s items 1 to 4 ✅, item 5 ❌, no production check of an approved client's error, no `claude -p`, one session left (the account holds 14), the client deleted by SQL; `reviewer` no findings, 8 proofs; `journey-tester` pass; both findings answered out of scope. **Not true:** "there is no written list of supported clients": `apps/web/content/docs/connect/` has one page per client, and `kb/research/mcp-and-auth.md` records each one's registration.
- Right, kept: (1) the blocked ticket moved 16 s after its blocker's `## Live`, the brief 33 s after the triage; (2) the implementer started both examiners at PR open, each in a worktree of its own, and answered both in one comment, so the lead went straight to the gate: one round; (3) the gate carried both verdicts over a comments-only diff and gave the one missing screenshot to `release` instead of refusing; (4) the 42-row criterion from the re-triage made the gate's work a check, 5 min; (5) the lead watched the merge in the background, checked `release`'s claims before `## Live`, posted it 49 s after the report, with three risks under "Not verified".
- Wrong, by cost: (1) skills were read from the lead's worktree hours behind `main`: 13 of 146 loads, 4 of them #113's; three of #113's agents pointed Playwright at build 1193 by hand: R-031. (2) No documented client but Claude Code has ever connected in production; #69's criterion closed ❌: R-032 (on #197). (3) 6 h 35 min waiting on the owner's approval: by design (D17 owner-only); not changed. (4) A smoke-account session left again (#279, #113): watched, no one holds the cookie. (5) The gate's list asked for a throwaway; the brief replaced it: once, watched.

## Decided this run

- R-031: before each brief the lead puts its worktree on `origin/main` (`team-lead.md`); tool `subagent-stats.py skills`. In #303.
- R-032: proposed criterion on #197: the connect check runs once per documented client (issuecomment-7350224703).
- Progress: R-001 and R-002 5 of 5 counted (#308 1 commit, approved head), results 12-04; R-009 a third miss (#303 fixes it); R-015 20 runs, 0 cancelled; R-018, R-019 (3 of 5), R-023 (3 of 5, no), R-024, R-029, R-030 noted. R-026's measure corrected: stale loads do not count.

## Due next

- R-001, R-002 2026-12-04; R-008, R-012, R-018 2026-12-04 or 3 lead sessions (1facb25f the first); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-032 2026-12-22 after merge or close; R-009 after 1 more run; R-016 to 2027-01-04.

## Watched, not changed

- Owner-login merges with no approval: #213, #235, #237, #243, #261; #173 past a refusal. Owner waits: #196 6 h 35 min (the word for a production check), #113 6 h 35 min (an owner-only approval).
- Twice: smoke-account sessions left open (#279, #113). Once each: a criterion contradicting a kb record (#145); the gate brought back on a branch not updated from `main` (#145); a report sent three times; a two-way door asked of the owner (#196); the gate's list asking for a throwaway (#113). For #277's retro: the lead skipped `reviewer` on #306's head and the gate refused on gate 5 (10:08:42).

## Could not examine

- Whether agent definitions (`.claude/agents/*.md`) are also read from the lead's worktree when an agent starts: transcripts do not record it. Production. The owner's time outside sessions.
