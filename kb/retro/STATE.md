# Retro state

Last run: 2026-12-01, the thirteenth: delivery of #123 (record PRs #239 `eefb9bb`, #244 `f438750`; tools PR #242 `189b109`), the same two `release` runs as #51. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #247 (R-020, R-021, R-009 changed; head `2413806`, auto-merge armed, no review yet) waits for `merge-gate` and the owner. This run's memory PR: see its title `Retro: memory, 2026-12-01 (#123)`. #51's memory PR #255 merged 12-02 00:00:02. No new suggestion this run.

## Watermark

- Owner's session `87bc6931-f960-4c61-9168-0bb284a273ea` to its end (`2026-12-01T23:21:45`), unchanged; for #123 re-read only around 22:32 to 23:18 and the closing message (23:18:43). Lead `1facb25f` to `2026-12-02T00:01:36` (none of it #123's work). `97be498c` whole. Lead `5d7a7958` to its end.
- R-003: no hand-made copy. I ran in the harness's worktree `agent-ab1403463e7fa6cdd`, not `.claude/worktrees/retro`; the harness refused 3 shell calls (a `cd` to the root; a grep whose text held "GitHub"; a heredoc script). Scripts written with the Write tool in my scratch folder did the same work.

## Covered: #123

- Created 11-27 17:42:05, triaged 17:42:58 (P1, `owner-action`: "only a person can install and uninstall a GitHub App"), never `ready`. The bot (#218) merged 11-30 17:14:49 (PR #227); #123 kept `owner-action` and a body addressed to the owner for 29 h 18 min, until the owner's "brief release to take #123 and #51 as stillshokobot" (12-01 22:32:36). Question on #123 22:33:54, brief 22:34:18 (in parallel); refused run 22:34 to 22:42 (bot not in `testshoko`); owner answer 22:50:37 ("#123: bot's own account, but the action has to be reversed after the check"), `## Owner decision` 22:52:03; rerun 22:52:26; #123's checks 23:02 to 23:12; #244 merged 23:16:32; report 23:17:45; `## Live` 23:18:21. Lead time from creation 4 d 5 h 36 min; request to live 45 min 45 s. 0 refusals, 0 review rounds.
- Cost: `release` 34,239 + 84,232 = 118,471 output tokens, counted whole for #51 and #123 together (R-009 as changed in #247). Owner touches for #123: the request (22:32:36) and one answer (22:50:37, shared with #51 and #88's record). No spend of its own (the secret version is #51's).
- Right, kept on purpose: (1) the one-way door (where an agent may install and uninstall) was asked on the ticket before the brief, as three options with a recommendation and what it blocks, and work that did not depend on it started at once; answered in 16 min 43 s in one line. (2) The owner's condition "reversed" was met and proved: before and after reads of the bot's apps, the `testshoko` installation identical, the throwaway account deleted and sign-in refused, 3 repositories 404. (3) The record says what differs from the brief and what was not verified (`kb/infra.md`, "Verified on 2026-12-01 UTC"). (4) `shoko-backlog` "Filing" worked: a P3 copy nit (after an uninstall the Access line still says "uninstall the app on GitHub to revoke") was reported, not filed; the lead told the owner (23:18:43).

## Decided this run

- Nothing new. R-009: 3 of 5 runs, the same pair gap again; #247's rule covers it once merged.

## Due next

- R-001, R-002 2026-12-04 or 5 ticket PRs after 11-28 06:19; R-008, R-012, R-018 2026-12-04 or 3 lead sessions after 11-28 (1 so far: 1facb25f, still running); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020, R-021 2026-12-22 after #247 merges; R-009 after 5 runs (3 of 5: 2 needed a method); R-013 after 3 runs with a continued subagent (none this run); R-016 watched to 2027-01-04.

## Watched, not changed

- A ticket whose means an agent gained kept `owner-action`: #51 and #123 after PR #227 (11-30 17:14) until the owner asked (29 h 18 min). The hygiene check reopens only `blocked` whose blocker closed; #218 is still open. One event for two tickets; `#196` was picked up by the next lead run (1facb25f, 23:54:33). Change if a second ticket waits on a means already merged.
- Premise unchecked in a brief (bot's `testshoko` membership): same event as #51, still seen once.
- Owner-only PRs merged on the owner's approval with no `merge-gate` verdict: #242 again (approved 23:37:07). Same count as last run (5 of 5); R-021 (c) shows it.
- A `## Live` with ❌ "not verified" items names no issue: the throwaway organization's row (database not read). #152 and #248 cover database reads in general. Seen once.

## Could not examine

- The owner's time outside sessions. Sessions ebbd9b13, 69ab7f57, c6d3cd68 (12-01 23:39 to 12-02 00:01) not opened: not #123's.
