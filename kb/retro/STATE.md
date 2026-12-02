# Retro state

Last run: 2026-12-02 (UTC), the twenty-second: #145 (P1 security, one Allow covers only the return address shown), PR #267 merged as `60aa253` 07:03:48, Deploy 46829592353 (attempt 1, green), records PR #301 (`9239c8b`), `## Live` 07:19:54. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #303 (R-030, and R-009's sentence; head `db34b92`, auto-merge armed) needs `merge-gate`, then the owner. Memory PR: the one carrying this file. #299 (R-029) merged 07:04:06.

## Watermark

- Lead `1facb25f` to `2026-12-02T07:20:21` (its end so far). Read in full: `release` agent-a17217a88a4983607; the commands of the #145 implementer agent-a4b0ad6b792816761 and of the `reviewer` and `journey-tester` it started (agent-aa271803881267a57, agent-ae95f08a5a094c4e2).
- Worked in `.claude/worktrees/retro`; 0 refusals.

## Covered: #145

- Timeline: filed 11-27 18:04:56 (triager, from #108); `ready` 11-30 17:45:53; no lead run until 12-01 23:38:12. Implementer 23:54:11, PR 00:17:49; its own examiners on `737abe8` (00:18:36) found `/oauth2/continue` resuming past the rules, fixed in `d830172`; the lead's examiners on `d830172` (00:43:51 to 00:57:20), one combined list 8 s after the second. Gate refused `fe1e9fc` 01:12:34 on criterion 5; the real CLI run proved it cannot hold (01:26:23); question 01:26:34. Owner back 04:18:38, "I don't understand #145"; research; decision 06:32:53, recorded 06:33:51. Gate refused `c8e412d` 06:40:39 on gate 2 (#281, #274, #261, #252 merged during the hold; #261 changed `consent/page.tsx`; ruleset not strict). Merge of `main` `0f14d5b`, CI 06:49:09 to 06:59:56, gate approved 07:01:21, owner 07:03:45, merged 07:03:48, deployed 07:08:06, `release` 07:08:35 to 07:19:29.
- Lead time, `ready` to `## Live`: 37 h 34 min 01 s; 29 h 52 min with no lead run; 5 h 07 min waiting on the owner (away to 04:18; the D17 path needed the owner's approval anyway). Agent work about 2 h 17 min. Round trips 4 (2 `DO NOT MERGE`, 2 review rounds); commits after the first review 3. Owner touches 4 messages, 1 answer, 1 approval. Failed deploys 0 of 1. Escaped defects 0.
- Cost: `#145` agents 389,203 output tokens (implementer 157,168 and 33,089, `reviewer` 74,316, `release` 51,738, gate 27,394 and 21,888, `journey-tester` 23,610), plus 78,882 by the two the implementer started: 468,085. Lead 1facb25f 177,134 for the whole session.
- Brief's facts. **True:** the gate-2 refusal and its reasons (review read; #261's files; ruleset 28249288 `strict_required_status_checks_policy: false`); `smoke-prod.sh` has no OAuth flow (0 matches); the pty need and the 0.27 s ordering (its transcript; `kb/infra.md` records `script` for a TTY since 11-22); the checkout in the lead's (07:08:59, restored 07:09:03); the question at 01:26:34 and the owner decision. **Not checked:** 0 rows in `oauth_consents` (production).
- Right, kept: (1) examiners before the lead's round caught a real flaw 13 min after the PR opened; (2) one combined list after both examiners (R-001's practice); (3) both gate refusals were sound, the second on an untested combination on the OAuth path; (4) the owner's word recorded as `## Owner decision`, and the gate counted it; (5) `release`: 10 items in 11 min on the standing smoke account, no throwaway, grants revoked, its own ordering fault found in the logs in 13 s; (6) `## Live` 16 min after the close, every ✅ one that fails with the issue open, the named risks under "Not verified" (R-023: no); (7) the owner's question led to #295 and #296.
- Wrong, by cost: (1) criterion 5 ("no page on its second run") contradicted `kb/infra.md`'s record since 11-22 that Claude Code sends `prompt=consent`; kept at triage on 11-30. Cost: a gate refusal (21,888), the real-CLI run (33,005), a question. Once: watched. (2) The lead brought the gate back on `c8e412d` knowing four shipping PRs had merged; `shoko-deploy` says "on a branch updated from `main`": one gate pass (20,787, 3.5 min). Once: watched. (3) Three agents wrote into the checkout they started in, which was their caller's: R-030. (4) The implementer re-sent its report 3 times (06:49 to 06:51, background notifications after its handback): three lead turns. Once: watched.

## Decided this run

- R-030: an agent runs no checkout, edit or test in the directory it starts in unless the harness made it; tool `subagent-stats.py isolation` counts `other-checkout-writes`.
- R-009 changed: cost counts subagents a ticket's agent started. Measured: R-001, R-002 (4 of 5), R-023 (2 of 5), R-018 (1 of 3), R-015 (13 runs, 0 cancelled). R-026's measure corrected (skill text matched). R-029 merge date and a non-measurement. R-014: evidence on #197.

## Due next

- R-001, R-002 2026-12-04 or 5 ticket PRs (4: #254, #281, #274, #267); R-008, R-012, R-018 2026-12-04 or 3 lead sessions (1facb25f the first); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-030 2026-12-22 after merge; R-009 after 2 more runs; R-016 to 2027-01-04.

## Watched, not changed

- Owner-login merges with no approval: #213, #235, #237, #243, #261 (#269 keeps the bypass); #173 past a refusal.
- Production checks waiting on the owner's word: #196 6 h 35 min. Once each: a criterion that contradicts a kb record (#145); the gate brought back on a branch not updated from `main` (#145); a report sent three times; a `## Live` saying a review never happened (#259); a two-way door asked of the owner (#196); smoke-account sessions left open.

## Could not examine

- Production (the 0 consents). Whether the lead had uncommitted work in its checkout at 07:08:59. The owner's time outside sessions.
