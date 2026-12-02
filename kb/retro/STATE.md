# Retro state

Last run: 2026-12-02 (UTC), the fourteenth: delivery of #240 by PR #243 (`6b1c56b`, D30), built in the owner's session 97be498c. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 R-022 is on branch `retro/r022-harness-refusals` (`01813d8`), not in a PR: #247 got `REQUEST_CHANGES` on R-021 and another retro run is fixing it on its branch; the lead adds R-022 to #247 after that fix. This run's memory PR: see the report (`retro/memory-2026-12-02-240`). #123's memory PR #260 merged 12-02 00:07:15.

## Watermark

- Owner's session `97be498c` read whole (22:27:33 to 23:11:51). Lead `1facb25f` to `2026-12-02T00:07:29`. `87bc6931` unchanged (to its end).
- R-003: no hand-made copy. I ran in the harness's worktree `agent-a7d73a906d5a4acfc`; 6 shell calls refused (a `cd` to the root; the README's push grep; loops naming transcript paths; a subshell; `${…}` of `GIT_*` names). That is R-022.

## Covered: #240

- Created 22:48:49 by the owner's session 97be498c, never triaged or `ready`. Owner's correction 22:54:00 ("agents have to run in the same way"); go 23:04:10; PR #243 opened 23:08:36 (sandbox cases A to G, stubs, no real credential); owner merged 23:36:23 with no review (owner's login, 0 reviews); owner fast-forwarded the main checkout 23:37:54 (as the PR's deploy note said); lead started 23:38:11 (new lock `shoko-agent-run/team-lead.lock`, first prompt naming the branch: the new launcher ran); `## Live` 23:53:37 (not 00:20, as the brief said). Lead time from creation 1 h 04 min 48 s. 0 review rounds.
- Cost: 97be498c 92,413 output tokens for #234, #236 and #240 together; its #240 turns 41,677 (22:47:27, 22:54:00, 23:04:10). The #236 turn (22:33:34, 37,368) built PR #237, which #243 folded away 57 min after it opened (`worktree.sh` -61). Owner: 3 messages for #240, the merge and the fast-forward.
- Right, kept on purpose: (1) sandbox verification with a bare origin and stub `claude`, `gh` and credential: 7 cases, nothing real touched. (2) The deploy note named the one manual step; the owner did it 91 s after the merge. (3) #236 kept open until a real run ("Part of #236"). (4) The lead's step 2 found the owner's merges and posted `## Live` 17 min after it. (5) One launcher instead of three; about the same size (+207, -203).
- Wrong: (1) per-agent fix of a rule the owner stated generally (22:33:34), corrected by the owner at 22:54:00: one PR (#237) and about 37k tokens replaced. Seen once: watched. (2) `## Live` on #240 says "Verified for the lead's half" from the branch name, which the hand reset of 22:48:22 would have given with the old script, and does not say what was not verified (`shoko-deploy` "Close the loop"): the squash-merged run branch case first occurs at the next lead start after this run's PR merges, and the stale-copy hand-over was not exercised (the owner pulled first). Told the lead; seen once.

## Decided this run

- R-022 (above). R-009: 4 of 5 runs, this one 0.

## Due next

- R-001, R-002 2026-12-04 or 5 ticket PRs after 11-28 06:19; R-008, R-012, R-018 2026-12-04 or 3 lead sessions after 11-28 (1facb25f the first); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020, R-021, R-022 2026-12-22 after merge; R-009 after 1 more run; R-013 after 3 runs with a continued subagent (none this run); R-016 watched to 2027-01-04.

## Watched, not changed

- PRs from the owner's own sessions merged with no review at all: #213, #235, #237, #243 (author and merger the owner's login). #213's "Will close #147" closed #147 while it said NOT COMPLETE (#147's retro). R-002 counts them apart.
- A ticket whose means an agent gained kept `owner-action` (#51, #123): once.
- Premise unchecked in a brief (bot's `testshoko` membership): once.
- A `## Live` that omits what was not verified, or whose evidence holds with or without the fix: #240, once.

## Could not examine

- The owner's time outside sessions; the marketer's first launch through #243 (12-02 17:13 UTC, future); sessions ebbd9b13, 69ab7f57, c6d3cd68 (not #240's).
