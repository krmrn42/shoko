# Retro state

Last run: 2026-12-02 (UTC), the twenty-first: #196 (P1, production verification of #99's two remaining paths), records PR #298 (`49bec8e`, kb only, no Deploy), `## Live` 06:45:40. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #299 carries R-029 (head `8aea543`, auto-merge armed); it needs `merge-gate`, then the owner. R-027's fix is issue #291 (`ready`). Memory PR: the one carrying this file.

## Watermark

- Lead `1facb25f` to `2026-12-02T06:46:00` (its end so far). Also read: ebbd9b13 and 67b4eacc after `04:29:43` (#257's UI and #145's research; nothing of #196); `release` agent-ac03bcc6c76082177 and `journey-tester` agent-aa33ce511dde671a0 in full.
- Started in the lead's checkout (no `isolation`); worked in `.claude/worktrees/retro`; 0 refusals. That start is R-029's subject.

## Covered: #196

- Timeline: filed by `release` 11-28 02:25:54 (PR #194); `owner-action` 11-28 02:54 (check 1 needed a Google account); re-triaged after #218 to `ready` 11-30 17:47:23, criterion 1 split into a local half and a production half up to Google's page. No lead run until 1facb25f, 12-01 23:38:12. Local half: `journey-tester` briefed 23:54:33, pass posted 00:01:08. Owner asked for the production yes 23:54:42 (after the classifier refused the #249 `release` brief at 23:54:24), repeated in about 25 status messages; the owner was away 23:38 to 04:18 and answered "#196 - yes" 06:29:25. Decision recorded 06:30:19, `release` briefed 06:34:29, report 06:45:11, PR #298 opened 06:44:35, approved by the workflow, merged 06:45:03; `## Live` 06:45:40, closed 06:45:43.
- Lead time, `ready` to `## Live`: 36 h 58 min 17 s, of it 29 h 51 min with no lead run and 6 h 34 min 43 s waiting for the owner's yes; agent work 18 min. Round trips: 0. Owner touches for #196: 1 (batched with #145 and #288), plus 1 question still open (the client row). Failed deploys: none started. Escaped defects: 0.
- Cost: #196's agents 72,123 output tokens (`release` 50,765, `journey-tester` 21,358). Lead 1facb25f: 160,908 for the whole session.
- Brief's facts. **True:** the client row for Claude Code's metadata document, left and asked (`kb/infra.md` line 454; "none existed before" is `release`'s claim, consistent with "earlier checks removed it by SQL", not checked by me); `claude mcp login` revokes before logging in again (two revokes 200 at 06:40:40 and :41, now written in `kb/infra.md`); two `claude -p`, $0.19 each: the brief listed the step with no count, the issue said one, and the second proved the issue's third bullet; the local half was the lead's `journey-tester` on `c397676`, recorded as not re-run.
- Right, kept: (1) the 11-30 re-triage took the owner out of check 1 (#218's fake Google): the local half ran 16 min into the session in parallel, 21k tokens. (2) The owner's word recorded as `## Owner decision` with the exact scope; the brief linked it and listed what may be created and deleted; `release` stayed inside it, deleted the throwaway, proved it by counts, and asked about the one object outside it instead of deleting by SQL. (3) `release`: 10 min 42 s, 0 refusals, every ❌ written. (4) PR #298 said "Part of #196": no wrong close (R-027's class); `## Live` before the close (R-024).
- Wrong, by cost: (1) 6 h 35 min of a P1 waiting for a yes the ticket said was the lead's. `team-lead.md:30` (deletion, money) and the classifier's refusal at 23:54:24 both required the owner's; the 11-30 triage was wrong about whose word. Once; watched (below). (2) `## Live` dropped `release`'s ❌ "the #99 rule itself with Claude Code" (it sends `prompt=consent`): R-023 counts it, 1 of 5. (3) The client row asked of the owner although the lead recommended keeping it, a two-way door (`shoko-backlog`, "Before asking" 1 and 2): once, watched. (4) From 02:06 the lead started 14 agents without `isolation`, after the 01:09 summary; the data showed that is better: R-029.

## Decided this run

- R-029: the lead starts agents without the Agent tool's `isolation`; each adds its own worktree. Measure tool `subagent-stats.py isolation`.
- Merge dates written: R-023, R-024, R-026, R-028 and R-027's tool (#288, 06:24:14). R-021 measured once (67b4eacc). R-022's cause recorded. R-013's row repaired (an extra empty cell).

## Due next

- R-001, R-002 2026-12-04 or 5 ticket PRs (3 so far: #254, #281, #274); R-008, R-012, R-018 2026-12-04 or 3 lead sessions (1facb25f is the first); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-029 2026-12-22 after merge; R-009 after 3 more runs; R-016 to 2027-01-04.

## Watched, not changed

- Owner-login merges with no approval: #213, #235, #237, #243, #261 (#269 keeps the bypass); #173 past a refusal.
- Production checks waiting on the owner's word: #196 6 h 35 min; the classifier refused #249's brief and the 12-01 22:34 push. A standing owner decision for `release`'s throwaway checks would remove the wait; seen once for throwaways.
- Once each: a `## Live` saying a review never happened (#259); a two-way door asked of the owner (#196's client row); a lost implementer report; smoke-account sessions left open.

## Could not examine

- The owner's time outside sessions. Production itself (whether the client row existed before 06:39). Whether a standing owner decision would satisfy the classifier.
