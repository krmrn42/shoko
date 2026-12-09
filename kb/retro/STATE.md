# Retro state

Last run: 2026-12-09 (UTC), the daily run, started by lead session 2657ee6b. It covered the deliveries and failed deploys since 2026-12-08 04:27:51. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done: R-050 and R-051 decided, issue #510 filed, 17 rows measured or updated. 🚧 Changes PR #509 (R-050, R-051; closes #326) is a draft: it waits for `merge-gate`, the lead's `gh pr ready` with auto-merge, and the owner. 🚧 This memory PR.

## Watermark

- Deliveries are read to `2026-12-09T18:02:04`. Sessions read: ca93d468 whole (2026-12-08 06:49 to 2026-12-09 09:58, launched); 5591f63e, 3fbbecf9, 482872ce and 1cd097c8 (the owner's, no launcher) for R-049; e95ba4d2's subagent list for #452. This run's caller, 2657ee6b, was read only to 18:05.

## Covered

- Delivered: #448 and #326 part 2 (PR #454), #452 (#453), #457 (research #466), #76 (no PR), #400 (#474), #471 (#472), #459 (#473), #376 (#389), #484 (#492), #487 (#496). Merged, not yet live: #486 (#493, merged 17:48 on the owner's approval; the session that asked for it had ended at 09:58). Deploy: 9 runs, 9 attempts, 0 failed. 0 rows added to `kb/reliability.md`.
- Lead time, `ready` to `## Live`: #484 29 min; #487 2 h 1 min; #457 2 h 31 min; #400 3 h 43 min; #448 10 h 18 min; #452 10 h 32 min (#453 sat ungated overnight after e95ba4d2 ended); #471 23 h 3 min and #459 23 h 42 min (each about 22 h waiting for the owner's approval); #376 2 d 22 h (held by P0 #350, then by base drift); #76 11 d from creation (never `ready`).
- Cost, subagent output tokens: #448 378,427 (42,486 this window); #400 212,753; #487 214,554; #471 84,017 (triage shared with #468); #484 72,244 (triage shared with #152); #452 59,182; #376 58,498 (its `release` also verified #459 and #471); #459 15,806; #457 11,611. Not delivered yet: #379 448,869; #296 99,340; #375 85,327; #486 52,370. Lead ca93d468: 132,091.
- Right, kept: one combined findings list for #477 after `reviewer`, `journey-tester` and `release` all reported (R-001). A Medium in a round's own fix got a property and a test, and the next round was clean, on #496 and #477 (R-044). Deploys one at a time, the lead drafting #342, #472 and #493 to hold the order; every brief description but two starts with `#<issue>`; 0 isolation, 0 refusals, 0 writes into another checkout, 0 scratchpad collisions; 0 brief corrections by the gate (R-045). The lead re-asked the two questions the owner's "as recommended" could not answer. Non-launched sessions did no delivery work (R-049).
- Wrong, by cost: (1) the owner's approvals merged #473 and #389 with no gate review (R-051). (2) The rules still sent `release` to targeted applies (R-050). (3) `counts.test.ts` (e) timed out for 3 implementers on the shared local Postgres, and #389's waited 1 h 41 min (#510).
- Once, watched: the 2026-12-09 work in ca93d468 wrote no lead `STATE.md` (the next session rebuilt it in about 4 min; R-048 (b) missed after the summary). Two implementers sent the same report 3 times while a CI monitor ran, and were stopped (#400, #487). #493 conflicted in `kb/infra.md` with records PR #500 and needed a second gate run. Questions with no recommendation got "as recommended".
- Brief checks: "What stays manual predates #433" true (`shoko-deploy:46`, `:87`). The #452 `release` brief held "closes #452"; PR #467 did not carry it. The Postgres timeouts on #389, #400, #364: true, cause inferred (#510). #477's Medium in round 2's fix: true (issuecomment-7515163914). No 2026-12-09 lead `STATE.md`: true. #342: true (the owner marked it ready at 06:16:20; the lead's draft had disarmed it). The owner's re-triage at 17:33 to 17:40: 3fbbecf9, a `triager`, allowed by R-049.

## Decided this run

- R-050 (#509, -36 words): part 3 of #326; no targeted apply in the rules, a plan line quoted and checked for `infra/` PRs.
- R-051 (#509, 0 net): every PR but an agent's records is a draft until `merge-gate` approves its head. D28 amended.

## Due next

- R-006, R-010, R-015 and R-019 on 2026-12-11. R-041 on 2026-12-17. R-004, R-007, R-011, R-014 and R-017 on 2026-12-18. R-047 after 3 lead sessions (from 2026-12-21). R-020 to R-032 on 2026-12-22. R-033 to R-035 on 2026-12-24. R-036 to R-038, R-040 and R-042 on 2026-12-31. R-043 to R-046 on 2027-01-06. R-048 and R-049 on 2027-01-07. R-050 and R-051 on 2027-01-09.

## Could not examine

- This run's own output tokens. 2657ee6b after 18:05. Input tokens of `release` jobs (R-018). R-026's count for ca93d468 (9 transcripts hold the string; which are tool results was not checked).
