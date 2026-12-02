# Retro state

Last run: 2026-12-02 (UTC), the fifteenth: #147, closed by PR #213 (`f11db17`) through a closing keyword. Built and proven in the owner's session 87bc6931; `## Live` by lead 1facb25f. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 R-023 is on branch `retro/r023-live-checks` (`fce9462`), not in a PR: #247 (head `7709675`, approved by `merge-gate` 00:25:19, waits for the owner) must not be pushed to, so the lead adds R-023 to it. Issue #269 filed. This run's memory PR: see the lead's report. #240's memory PRs #265 and #266 merged 12-02 00:15 and 00:16.

## Watermark

- Lead `1facb25f` to `2026-12-02T00:22:00`. Owner's `87bc6931`: re-read 11-28 04:07:51 to 08:03:07 for #147 (read whole by earlier runs). `97be498c` unchanged.
- R-003: no hand-made copy. Harness worktree `agent-a8085e0890f6292bd`; 2 refusals (a `cd` to the root; a heredoc naming the transcript dirs), each redone as a script in my scratch folder (R-022).

## Covered: #147

- Filed 11-27 18:05:31 by the lead; triaged 18:18:59 (owner decision, P1, four options; never `ready`). The owner answered by filing #212 (11-28 04:12:39), not on #147. PR #213 opened 04:18:59, body NOT COMPLETE and "Will close #147 and #170 once…"; the owner merged it 05:45:42 with no review, and #147 closed 05:45:45. Ruleset applied 07:32; #220 showed a read-only app's approval does not count, #221 fixed it (owner approved 07:48:50); #222 to #225 proved the flow by 08:02:57. `require_last_push_approval` applied by hand 12-01 22:45:33 (in no transcript). Triager closed #212 23:49:20 and noted #147 had no `## Live`; lead posted it 23:53:36.
- Lead time from creation 4 d 5 h 48 min; proven after 13 h 57 min, then 3 d 15 h 51 min with no record. Round trips: 1 on GitHub (#220 to #221, 17 min). Cost: 87bc6931 294,316 output tokens in all (README); its #212/#147 turns 103,599 (04:07:51 turn 73,223, also #214's analysis; 07:26 to 08:03 27,878; web-fetch 2,498). Lead 1facb25f: no subagent for #147 (the triager's batch, 65,288, covered #212 among 11). Owner: 6 messages for #212, 2 hand steps outside sessions (the merge, the ruleset), and one "Where is that app?" (06:31:52) after a report called a not-yet-created app "new".
- Right, kept: (1) triage in 13 min with a live ruleset read and four costed options; it named the shared login and option (b)'s weakness. (2) The control was tested on GitHub with throwaway PRs before anyone relied on it; #220 caught a real defect. (3) #213's body said NOT COMPLETE, gave the owner steps in order, and said "do not arm auto-merge". (4) The triager's and lead's sweep for closed issues with no `## Live` found #147 in 4 min. (5) The `## Live` stated its limit.
- Wrong: (1) The `## Live` and #212's triage said the ruleset holds from reads that cannot see a bypass (apps get `bypass_actors: null`), while the owner's login had merged #235, #237, #243 with no review after the last ruleset change. Filed #269 (owner reads the bypass list; D28 or the ruleset changes). Second `## Live` whose check could not fail (#240): R-023. (2) The closing keyword in a NOT COMPLETE PR: `shoko-done` item 8 has said so since 11-23; the session loaded no skill. Evidence and measure (d) added to R-021, no new rule. (3) The owner's decision was never recorded on #147 (the triage asked for `## Owner decision`): once, watched.

## Decided this run

- R-023; #269; R-021 measure (d). R-009 measured: did not (2 of 5, baseline 2 of 5), kept, measured again after #247.

## Due next

- R-001, R-002 2026-12-04 or 5 ticket PRs after 11-28 06:19; R-008, R-012, R-018 2026-12-04 or 3 lead sessions after 11-28 (1facb25f the first); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020, R-021, R-022, R-023 2026-12-22 after merge; R-009 after 5 runs after #247 merges; R-013 after 3 runs with a continued subagent (none this run); R-016 watched to 2027-01-04.

## Watched, not changed

- PRs from the owner's own sessions merged with no review at all: #213, #235, #237, #243. R-002 counts them apart; #269 asks whether that login may bypass.
- A ticket whose means an agent gained kept `owner-action` (#51, #123): once. A premise unchecked in a brief: once. An owner answer given as a new issue instead of on the asking one (#147, #212): once. A report that called something done or new before it existed (87bc6931, 04:19:58): once.

## Could not examine

- The live bypass list, the ruleset's history and rule suites (403 to the apps); who applied the ruleset on 12-01 22:45:33; the owner's time outside sessions; sessions ebbd9b13, 69ab7f57, c6d3cd68 (not #147's); the original triage's cost on 11-27 (lead 5d7a7958).
