# Retro state

Last run: 2026-12-03 (UTC), the twenty-sixth: #277 (P1: the spending-limit email to owners of paid organizations). PR #306 built it switched off (`5e4c236`, live 12-02 15:29, record #313); PR #307 switched it on (`353f0d5`, merged 12-03 07:16:52; Deploy 47056654232 attempt 1 failed, #327; attempt 2 green 07:39:19; records #328, #329); `## Live` 07:52:13. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #331 (R-036, R-037; auto-merge armed) needs `merge-gate`, then the owner. Memory PR: the one carrying this file.

## Watermark

- Lead `1facb25f` to `2026-12-03T07:52:49` (its last record), read for #277 from 07:24:52 on 12-02; its #277 implementer, `reviewer`, `journey-tester`, gate and `release` agents from the subagent list, the implementer's transcript in full. No other session since `1596e40d`.
- The #327 failure itself is the next run's (its own retro): this run took only what belongs to #277.

## Covered: #277

- Timeline: `ready` 12-02 00:58:13 (split of #201); the lead's 04:48:50 report said "everything an agent could move is done" and put #277 in the next run; brief 07:25:24; #306 07:46:01; `reviewer` 08:07 to 10:10 (5 heads); gate refused 10:08:15 (gate 5, reviewer skipped on the last head; #308 first); owner approved 14:58:57; merged 15:18:27. #307 ready 15:51:12; `reviewer` 16:02 to 00:45 (7 heads); Actions outage, CI 19:16 after close and reopen at 19:13; owner wording decision 23:40:32 to 00:09:26; gate `OWNER ONLY` 00:52:01; count of recipients 00:54:44 (0); ask 00:54:53; owner approved 07:16:49, merged 07:16:52 before the IAM step; apply 07:33:31; verified 07:51:45.
- Lead time 30 h 54 min 0 s from `ready`: 6 h 27 min before the brief, 6 h 22 min waiting for the owner's approval overnight, about 2 h 20 min of outage. Round trips: #306 5 `reviewer` rounds (findings on 4) and 1 refusal; #307 7 rounds (findings on 5), 4 `journey-tester` runs. Commits after the first review: 4 and 8. Owner touches: 1 wording decision, 2 approvals, 1 settings edit (shared with #295), 1 "go" (#327's). Failed deploys 1 of 3 attempts. Escaped defects 0.
- Cost: 934,679 subagent output tokens for #277 (implementer 437,745, of which fix rounds 324,053; `reviewer` 107,332 and 132,854; `journey-tester` 13,271 and 73,953; gate 45,125 and 29,820; `release` 39,038, 40,524 and the count 10,495; the implementer's `web-fetch` 4,522, apart). #327's `release` agents (47,198) left to its retro. Lead apart: 1facb25f 374,169 for the whole session.
- Brief's facts checked: all true. Added: #307's gate review set the order as steps 1 to 4 with auto-merge armed; the lead's ask nested the approval under "go #307"; #307's 19:31 brief is R-033's baseline, not a repeat after it; three summaries during the delivery (11:06, 18:05, 01:49), the lead re-read `team-lead.md` after the third.
- Right, kept: (1) shipping it switched off first: criteria 1 to 5 and 7 in production 16 h before the switch, verified; (2) the invariant and the sequence test once asked (D32, 259 sequences), which ended the rounds: R-036 moves it to the start; (3) the gate refused the unreviewed head and named the exact order and failure mode, which failed closed as it said; (4) a read-only count of recipients (0) before an email that cannot be taken back; (5) one combined list of `reviewer` and `journey-tester` each round; (6) the Stripe test-mode run passed on both merged heads (R-007); (7) close and reopen to restart dropped push events, found on #314 and reused within 3 min.
- Wrong, by cost: (1) review rounds patching one case at a time, about half of the ticket's tokens: R-036. (2) #307 merged before its pre-merge step: R-037; R-004 did not hold, and #326 replaces it for IAM. (3) A ready P1 deferred "to the next run" while nothing ran (04:48 to 07:25, 2 h 37 min): once, watched. (4) `reviewer` skipped on #306's last head: once, the gate caught it in 5 min.

## Decided this run

- R-036 (`shoko-testing`), R-037 (`shoko-deploy` item 4), both in #331. R-004: did not (1 failed attempt), changed by R-037, superseded for IAM by #326. R-033 to R-035 merged 07:15:00 (#321). Progress: R-001, R-002 (outside the five), R-007 (2 of 3), R-023, R-024, R-033, R-034.

## Due next

- R-001, R-002 2026-12-04; R-008, R-012, R-018 2026-12-04 or 3 lead sessions; R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-032 2026-12-22; R-033 to R-035 2026-12-24 (merged 12-03); R-036, R-037 2026-12-31 after #331; R-009 after 3 more runs; R-016 to 2027-01-04.

## Watched, not changed

- Owner-login merges with no approval: #173, #213, #219, #235, #237, #243, #261, #287. Owner waits: #196, #113 6 h 35 min; #295 3 h 42 min; #277 6 h 22 min overnight.
- Once each: a ready ticket deferred while idle (#277); the lead skipping `reviewer` on a last head (#306); in-app copy missing from the words lists (#295); a criterion contradicting a kb record (#145). Twice: smoke-account sessions left open (#279, #113); dropped push events restarted by close and reopen (#314, #307; cheap, not written down). The registry keeps every tagged image (record #329, about $0.09 a month and growing; no issue filed).

## Could not examine

- When GitHub declared the outage over against the lead's 19:13 restart. Why the owner approved when he did. The owner's time outside sessions. Whether a draft would have changed what the owner clicked.
