# Retro state

Last run: 2026-12-03 (UTC), the twenty-eighth: #269 (the ruleset bypass record; closed 08:44:24, nothing ships) and the owner's direction on #346 (issuecomment-7372678631): the workflow is too detailed, find general solutions. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #347 (R-040, R-041, R-042; auto-merge armed) needs `merge-gate`, then the owner. Memory PR: the one carrying this file. Once #347 merges, the next run is the lead's daily one (R-041), not a per-ticket one.

## Watermark

- Lead `1facb25f-ff8e-425d-b710-7d7c2e23b331` to `2026-12-03T08:46:12`, read from 08:07:07, and for #269 across the whole session (21 `SESSION` lines name it). No other session since `1596e40d`. `show` needs the full session id: a short one is refused.

## Covered: #269, #340, #306/#307, and the session's spend

- #269: filed 12-02 00:26 by retro's #147 run; P1 by "unsure, took the higher" (twice); owner decision (A) 04:19; #302 opened 07:29, approved and merged 12-03 07:16 (23 h 47 min waiting); #332 08:02; re-triage 08:04; owner read 08:34 (asked 12-02 00:55: 31 h 39 min), which showed the admin role with `always`, not the file's entry; owner applied the file 08:40; closed 08:44. 4 agent runs before this one, 139,610 output tokens (shared runs counted whole), 2 PRs, 21 lead reports, 4 owner touches.
- #340 (#330): 3 `reviewer` rounds in 30 min (08:22 1 Medium and 3 Lows; 08:33 2 Lows; 08:43 1 Low, a regression of round 2's fix); a 4th under way. #306 5 rounds and #307 7, from the ledger (R-036).
- 1facb25f subagents: 4,872,427 output tokens; implementers 1,468,470; retro 944,376 (18 runs); reviewers 737,681; release 465,668; merge-gate 444,505 (197,695 of it on retro PRs); triager 421,347. Lead 426,532. 39 of 274 lead reports restate the owner's open asks.
- Brief's facts checked: "four `reviewer` rounds" on #340: 3 on GitHub at 08:46, a 4th under way. "Round 3 found a regression from round 2's fix": true (`infra/versions.tf` dropped from the filter). "About ten reports": 21 name #269.
- Right, kept: the lead closed #269 4 min after the owner's last read and recorded the owner's words on #346 within 30 s. #340's reviewer gave each round's verdict as severity counts with a proof per finding, so R-040's stop rule can be applied from the review alone. #340 went from brief to PR in 13 min.
- Wrong, by cost: (1) retro's own volume, 23% of subagent output, about 10 words added for each one removed: R-041. (2) Review rounds kept going for Lows: R-040. (3) A record mismatch that ships nothing ran the full pipeline as a P1: R-042.

## Decided this run

- R-040, R-041, R-042 (#347). Changed: R-036 (generalized by R-040). Undone: R-024 (by R-042). Evidence clauses cut, rules unchanged: R-018, R-029, R-031, R-035; R-033's duplicate pitfall row cut. #347 is -6 words net.
- No measure was due (R-001, R-002 due 2026-12-04). No issue filed.

## Due next

- R-001, R-002 2026-12-04; R-008, R-012, R-018 2026-12-04 or 3 lead sessions; R-010, R-015, R-019 2026-12-11; R-041 2026-12-17; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-032 2026-12-22; R-033 to R-035 2026-12-24; R-036 to R-038, R-040, R-042 2026-12-31; R-039 when #326 part 2 merges; R-009 after 3 more runs; R-016 to 2027-01-04.
- R-041: each Result cell keeps only its latest measurement. Trim each row when it is next touched; the ledger is about 95 KB.

## Watched, not changed

- The lead's report restates every open owner ask (`team-lead.md`, "Report to the owner"): 39 of 274 reports. A candidate for the next cut if R-042 does not reduce it.
- Owner-login merges with no approval: #173, #213, #219, #235, #237, #243, #261, #287. Twice: smoke-account sessions left open (#279, #113); dropped push events (#314, #307).

## Could not examine

- #340's 4th round, still under way. Whether stopping at Lows would have let through a Low that mattered: none of #340's Lows was rated above Low.
