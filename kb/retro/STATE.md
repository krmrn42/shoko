# Retro state

Last run: 2026-12-03 (UTC), the twenty-seventh: #327 (P1, failed deploy). PR #307 (`353f0d5`, #277) merged 07:16:52 before its IAM step; Deploy 47056654232 attempt 1 failed at its first Terraform step (07:16:57 to 07:23:54), nothing changed (record #328); binding applied 07:33:31; attempt 2 green 07:39:19; verified 07:51:45 (#329); #327 closed 07:52:15. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #331 (R-036, R-037 with a second commit, R-038; auto-merge armed) needs `merge-gate` again (this run's push dismissed its 08:06:53 approval), then the owner. Memory PR: the one carrying this file.

## Watermark

- Lead `1facb25f` to `2026-12-03T08:07:07`, read for #327 from 07:15 (and its ask of 00:54:53); its #327 `release` agents from the subagent list. No other session since `1596e40d`.

## Covered: #327

- Timeline: owner's approvals 07:15:00 to 07:16:49; lead read the merges 07:17:05 to 07:17:59 and predicted the failure, harmless, 5 min 55 s before it; owner's question that became #326's decision 07:21:36 (typed during a turn; the digest missed it: R-038); #326 filed 07:22:26; failure 07:23:54; #327 filed 07:24:25; read-only check 07:24:35 to 07:31:38; "go #307 IAM" 07:25:50; apply 07:32:00 to 07:34:29 (plan 1/0/0); re-run 07:34:31; green 07:39:19.
- Merge to green 22 min 27 s; failure to green 15 min 25 s (R-004's baseline: 75 min). Owner messages 3 (one a report, one the #326 decision, one "go"), against 4 on 2026-11-27. Users affected 0.
- Failed deploys: 12 Deploy runs, 13 attempts since 2026-12-01 22:26 (README's commands), 1 failed (47056654232 attempt 1). Escaped defects 0.
- Cost: 47,198 subagent output tokens described `#327` (`release` a1f0a56b 38,704, which also verified #302; a506a95c 8,494). This run apart. Lead 1facb25f 385,614 for the whole session.
- Brief's facts checked: all true. Added: #307's body named the step and predicted this failure, fail-closed (its lines 3 to 14); #302 changed only `.github/rulesets/main.json` and `kb/decisions.md` and still deployed (R-025).
- Right, kept: (1) Deploy's IAM-dependent apply runs first, so the failure changed nothing: R-039 keeps it in #326; (2) the lead read the merges within a minute and named the cause before the run failed; (3) P1 filed 31 s after the failure, two options with costs; (4) the apply waited for the read-only check (6 min) so the record was not of a moving target; (5) a plan guard (1/0/0) and an audit check of the one `SetIamPolicy`; (6) the owner's words recorded as `## Owner decision` on #326 and #327 within a minute; #326 triaged and split in 36 min.
- Wrong, by cost: (1) #307 merged before its step: R-037 (#331), refined for a step only the gate names (`merge-gate` finding 1 on #331). (2) #302's no-runtime Deploy queued ahead and needed verifying: R-025, #272 still open. (3) The digest drops messages typed during a turn: R-038. (4) The lead twice recommended a switch-off PR, which would have delayed #277 to #326's part 2; the owner chose the 15-min path: once, watched.

## Decided this run

- R-037 second commit (#331); R-038 (#331); R-039 (comment on #326, issuecomment-7371919989). No measure was due (R-001, R-002 due 2026-12-04). R-004: no new PR.

## Due next

- R-001, R-002 2026-12-04; R-008, R-012, R-018 2026-12-04 or 3 lead sessions; R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-032 2026-12-22; R-033 to R-035 2026-12-24; R-036 to R-038 2026-12-31 after #331; R-039 when #326 part 2 merges; R-009 after 3 more runs; R-016 to 2027-01-04.

## Watched, not changed

- Owner-login merges with no approval: #173, #213, #219, #235, #237, #243, #261, #287. Owner waits: #196, #113 6 h 35 min; #295 3 h 42 min; #277 6 h 22 min overnight.
- Once each: a ready ticket deferred while idle (#277); `reviewer` skipped on a last head (#306); in-app copy missing from the words lists (#295); a criterion contradicting a kb record (#145); the lead recommending the slower settlement (#327). Twice: smoke-account sessions left open (#279, #113); dropped push events (#314, #307). The registry keeps every tagged image (record #329). Queued agent messages (`<agent-message`, 14 in 1facb25f) are not checked against REPORT lines.

## Could not examine

- Why the owner approved all three at once; whether a draft would have changed it. Whether the 2026-11-27 failures (#93, #103) also failed before any change.
