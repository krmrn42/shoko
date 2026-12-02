# Retro state

Last run: 2026-12-02 (UTC), the nineteenth: #279 (P1 security), PR #281 (`5c37208`), Deploy 46792424131, record #282, `## Live` 02:17:28. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 #247 merged 04:14:19 at `31b1411` (R-009, R-020, R-021, R-022: write their merge date next run). R-023, R-024, R-026 are in the next changes PR #288 (head `b206085`), waiting for the owner. #158's memory PR #275 merged 00:48:00. This run's memory PR: see the lead's report.

## Watermark

- Lead `1facb25f` to `2026-12-02T02:18:01` (my own start). Read: its digest from 00:44:09; `release` agent-affcd54ca51e3c028 whole; the Chromium error grep over every subagent transcript of every session.
- R-003: no hand-made copy. Not a harness worktree: `.claude/worktrees/retro`. Refusals 0. My own slips: `pnpm exec` run once in the lead's worktree installed its `node_modules` (ignored by git, no tracked change); one file briefly at the scratchpad top level, moved.

## Covered: #279

- Found by triager agent-a913232b47cb31627 re-triaging #66 (report 01:01:28); lead read the code and filed 01:01:50; `watch` counted 0 of 37,648 web request entries over the 30-day window, control 1,655 (01:05:20): P1, not P0, in 3 min 24 s. Triage `ready` 01:07:25 (widened to `ActionForm`, comment 7331353262); implementer 01:08:30; PR 01:25:35 (`0e2dfee`), no closing keyword until criterion 2 passed (body edited 01:52:03). `reviewer` 01:45:15 (one Low), `journey-tester` 01:50:27 (pass, two flows not runnable); one combined list 01:50:35; fix `87f8d86` 01:51:31. Gate brief 02:02:16, APPROVE 02:05:41 at `87f8d86`; merged 02:05:44; Deploy 02:05:47 to 02:09:16 (1 attempt, success); `release` 02:09:36 to 02:17:08, its record waited for `main`'s CI (done 02:16:12, uncancelled).
- Lead time: ready to `## Live` 1 h 10 min 3 s (created to Live 1 h 15 min 38 s). Round trips 0 refusals + 1 review round; commits after the first review 1. Owner touches 0. Failed deploy attempts 0 of 1.
- Cost (README): 221,920 output tokens: implementer 67,686, `reviewer` 47,295, `journey-tester` 36,169, `release` 28,009, gate 20,823, triager 16,702, `watch` 5,236; the finding triager (72,135, #269 #272) not counted. Lead 1facb25f 92,697 by 02:18 (per session).
- Brief's facts checked: triage widening true; `token=` drop is the PR body's (not reproduced by me) and #280 is a different finding (sign-out on password change, filed 01:25:26); reviewer Low fixed in `87f8d86` true; Chromium true and wider (below); gate's list lacked "Error:" true (review body item 3; `release` 02:11:50 to 02:13:04); Notion: `packages/connectors/src/notion.ts:20` is hard-coded and `apps/mcp/scripts/stack.ts` fakes no Notion, so a pasted token reaches the real vendor (read, not observed).
- Right, kept: (1) Severity measured before triage, with a control, so the zero meant something. (2) Triage fixed the class in one PR (shared `ActionForm`) plus a guard test; the reviewer broke the guard once and it was fixed. (3) The lead waited for both examiners and sent one list (R-001): 1 commit after review. (4) A finding `main` already has became #280, not scope. (5) Closing keyword only once the last criterion passed. (6) `## Live` checks would fail with the issue open (JavaScript-off POST, no query, 0 marker lines), and it lists what was not run. (7) No `--sync` on a change away from sync (R-019).
- Wrong, by cost: (1) Playwright's headless shell 1194 missing: 5 of the ticket's 7 subagents, 16 in 3 sessions since 11-27; R-026. (2) The gate quoted UI text without its "Error:" prefix: `release`'s exact match failed, 74 s, and left one smoke-account session open (the account shows 13 other browsers signed in). Once; watched. (3) `shoko-dev-stack:22` says nothing real is contacted, false for pasted tokens; two flows not runnable, paths leaving under #53. Once; watched.

## Decided this run

- R-026 (new): `shoko-dev-stack` names the one-time browser install. Progress notes on R-001, R-002, R-019; nothing due by date.

## Due next

- R-001, R-002 2026-12-04 or 5 ticket PRs (2 so far: #254, #281); R-008, R-012, R-018 2026-12-04 or 3 lead sessions after 11-28 (1facb25f the first: 0 `AskUserQuestion`; scratch 0 shared names, 6 of 34 agents at the top level; 0 new jobs by `SendMessage` in this window); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-026 2026-12-22 after merge; R-009 after 5 runs after #247 merges; R-016 watched to 2027-01-04.

## Watched, not changed

- PRs merged by the owner's login with no approval: #213, #235, #237, #243 (#269), and #173 past a refusal. Days with no lead run while an agent's check was ready: #51/#123 ~29 h, #146 30 h.
- Once each: `owner-action` kept after an agent gained the means (#51, #123); an unchecked premise in a brief; an owner answer given as a new issue (#147, #212); two PRs on one status file merged out of gate order (#177, #168); a triage restating frozen criteria narrower (#146); work briefed with no issue (#158); a gate's verification list quoting UI text inexactly (#279); the local stack reaching a real vendor on a pasted token (#279); smoke-account sessions left open by verifications.

## Could not examine

- The owner's time outside sessions; whether the 1194 install succeeds here (dry-run only); the implementer's and `journey-tester`'s transcripts beyond their digest lines and the error grep; sessions ebbd9b13, 69ab7f57, c6d3cd68 beyond that grep.
