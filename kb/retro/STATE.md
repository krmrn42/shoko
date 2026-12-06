# Retro state

Last run: 2026-12-06 (UTC), the first daily run (R-041): #338 (PR #344), #352 (PR #357), #354 (PR #359), #138 (PR #358), all live at `b4c3332` (`## Live` 08:19:58 to 08:20:04; record PR #384). Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #386 (R-043) needs `merge-gate` and the owner. Memory PR: the one carrying this file. #347 (R-040 to R-042) merged 2026-12-04 00:38:38.

## Watermark

- Lead `1facb25f-ff8e-425d-b710-7d7c2e23b331` read to its end, `2026-12-06T07:57:31`. Owner `02eb6635-3b40-44d4-a846-f726f52ce316` read whole (2026-12-05 17:14 to 2026-12-06 07:56). Lead `015f76b6-8071-44db-a04d-5a1ec85fb5fb` read to `2026-12-06T08:22:51` (its `release`, `watch`, triager). `1596e40d` (12-03 00:15, CI after GitHub's incident) not relevant.

## Covered

- Lead time `ready` to `## Live`: #338 72 h 4 min, #352 70 h 6 min, #354 68 h 40 min, #138 72 h 3 min. From `ready` (or the implementer's start, #138) to `GATES PASS, NOT NOW`: 2 h 4 min, 2 h 30 min, 1 h 42 min, 43 min. Held behind P0 #350: 59 h 41 min to 67 h 37 min (R-043).
- Round trips: #344 0 refusals, 2 `reviewer` heads, 2 commits after the first review; #357 0, 2, 2; #359 1 (gate 3, R-036's rule), 2, 3; #358 2 (gates 4, 8, 11 then 8, same head), 0, 0.
- Cost, output tokens: #338 230,948 (triager, `watch`, implementer, 2 `reviewer`, gate); #352 145,697, plus triager 45,978 shared with #350; #354 232,309, plus 36,638 by agents its implementer started (`reviewer` a07ab1d3, `web-fetch` a6adaa29), plus triager 42,626 shared with #355, #356; #138 148,482 (two implementers, `post-validator`, gate, `journey-tester`). `release` a8bf4586 60,085 for all four. Lead 1facb25f total 533,226; owner 02eb6635 308,420.
- Failed deploys: 0 of 4 attempts since 12-03 09:58 (3a43edd's run cancelled by b4c3332's, not failed). Escaped defects: none recorded.
- Right, kept: build to gate pass under 2.5 h for each; Lows answered without a push and settling pushes given a diff check (R-040 before its merge); the gate applied R-036 on #359 and the 584-sequence test found nothing new; the lead drafted #342 and #345 under the P0 so an approval could not merge them (R-037); triage claims checked in code before relying on them (10:15:14); `watch` answered the exposure question in 2 min; #359's implementer removed an owner-only `infra/` line to spare an owner approval; honest `## Live` (#338 says no production check could fail); `release` verified four tickets in one 14-min run; 02eb6635 read `team-lead.md` before lead work (R-021).
- Wrong, by cost: (1) the P0 hold, R-043. (2) #358: the lead skipped `journey-tester` although `prose.css` changed, then sent the implementer F1 and F2 but not F3 and F4: 2 extra gate rounds in 7 min (gate 40,473 in all); once each, R-001's rule exists: watched. (3) A `NOT NOW` COMMENT leaves the gate's older `CHANGES_REQUESTED` showing; owner asked at 07:56:47; once: watched. (4) #354's implementer re-sent its report 3 times waiting on CI; 5 `TaskStop`s: watched. (5) No lead STATE for 12-04 and 12-05; the owner's session did lead work and wrote none: watched.

## Decided this run

- R-043 (#386, head `e09f16a` after `merge-gate`'s F1): only a `P0` whose next step is an agent's holds merges. -36 words (21,790 to 21,754). No issue filed.
- Measured: R-001 did not (1 of 5 above 3), kept within R-040; R-002 worked (0 of 5). Progress: R-008, R-012, R-018 (1facb25f whole, session 1 of 3), R-021 (2 of 3), R-023, R-036 (1 of 3), R-041, R-042 (1 of 3).

## Due next

- R-006, R-010, R-015, R-019 2026-12-11; R-041 2026-12-17; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-032 2026-12-22; R-033 to R-035 2026-12-24; R-036 to R-038, R-040, R-042 2026-12-31; R-043 2027-01-06; R-039 when #326 part 2 merges; R-008, R-012, R-018 after 2 more launched lead sessions (015f76b6 is the second); R-009 after 3 more runs; R-016 to 2027-01-04.

## Could not examine

- The owner's reason for approving the four PRs during the P0: no record, and the retro does not ask. Whether an expired OAuth row is deleted in production (0 rows, `release` 08:08). 02eb6635's "parallel lead session" at 06:51 looks like its own rewound branch (the owner's message of 06:38:52 sent again at 06:51:03), which wrote two `## Owner decision` comments on #370 that disagreed (5 GB, then 1 GB); not shown.
