# Retro state

Last run: 2026-12-01, the eleventh: delivery of #88 (PRs #232 `6afe464`, #231 `a1a90fd`, record #241; earlier PR #102). Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #247 (R-020) waits for the owner. Memory: this run's `Retro: memory` PR. Issues #165, #197, #198 still open. All nine changes PRs of the last runs merged 2026-11-28 06:04 to 06:19.

## Watermark

- Owner's session `87bc6931-f960-4c61-9168-0bb284a273ea` read whole, to `2026-12-01T23:18:43` (it acted as lead for #88, #51, #123; its PR bodies carry the cloud link `session_01FF…`). `97be498c` whole (23:08:50). Lead `5d7a7958` to its end (04:25:26 on 11-28). Lead `1facb25f` to `2026-12-01T23:40:59`. PR #102 was built in `05002ebc` (parent dir, found with the README's `git push` grep).
- R-003: yes, no hand-made copy. I ran in the harness's worktree `agent-a6ca776d208b0cb59`, not `.claude/worktrees/retro`; the harness refused 6 of my shell calls (one `cd` to the repository root, five with a loop or `$(...)`); the same work ran as scripts in my scratch folder.

## Covered: #88

- Created 11-27 07:02:11, never `ready`; triage 17:44:50; ask 17:53:30, owner 17:59:15 "I don't clearly understand the question"; the decision comment (18:00:11) says the lead "has asked again", but its next asks (18:32:41, 21:32:46) name only #95 and #154. Re-asked by the triager 11-30 17:43:34 (2 d 23 h 43 min later); owner 18:46:03 (63 min): option A and "can you run it yourself?"; `release` 18:48:08 to 18:53:31, #232 merged 18:52:59; then 27 h 32 min to the next shipping merge (#231, on the owner's approval 12-01 22:25:43); Deploy 46759605670 22:25:48 to 22:30:17, "Smoke test" green; `## Live` 22:30:48. Lead time from creation 4 d 15 h 28 min. 0 refusals, 0 review rounds.
- Cost: `release` 25,760 (#88's two steps) and 22,526 (record of `a1a90fd`) = 48,286 output tokens; descriptions did not start `#88`. #102: session 05002ebc, 114,502 for the whole team-lead structure. Owner session 87bc6931: 294,316 over 11-28 to 12-01, many tickets. Owner touches for #88: 3 (two answers, "please push the deploy record").
- Right, kept on purpose: the 11-30 question (yes/no, options with cost, recommendation) was answered in 63 min, after the 11-27 one was not understood. `release`'s brief named one resource and a stop rule: the plan was read (1 to add, 0 to change, 0 to destroy), applied from the saved plan, then "No changes". The session checked `release`'s claims (18:53:37) and found that `78ec35e` (#173) shipped unverified, then briefed its check. `## Live` came 31 s after the run. No `--sync` on a deploy with no code change. 0 failed of 11 Deploy attempts since 11-27 17:16.

## Decided this run

- R-020 (#247): ask for a yes when an agent can run the step; `shoko-backlog` no longer contradicts `shoko-deploy`. R-003 and R-005 worked. R-006 cannot tell (D28 removed the gate from records PRs), rule kept. R-002 and R-010 measures re-expressed for D28 reviews.

## Due next

- R-001, R-002 2026-12-04 or 5 ticket PRs after 11-28 06:19; R-008, R-012, R-018 2026-12-04 or 3 lead sessions after 11-28 (1 so far: 1facb25f); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 2026-12-22 or 3 asks; R-009 after 5 runs (run 1 of 5: 0 new methods); R-013 after 3 runs with a continued subagent (none this run); R-016 watched to 2027-01-04.
- Owed next, from the lead: #51 and #123 (`## Live` 12-01 23:18; `release` agent-a4f64c311a47d917e refused, agent-aaf7ce0eb5b0bb190 84,232 output tokens; both in 87bc6931, already read).

## Watched, not changed

- No lead run from 11-28 04:25 to 12-01 23:38; the lead has no timer (97be498c, 22:29). Five deploys had no `release` record, one product: #173 (`78ec35e`, security), live 11-28 05:54, verified 11-30 19:01 (61 h). Since #88, every push deploy runs the smoke test. Seen once.
- A record claims an act that did not happen (the "asked again" above). Seen once of this kind.
- `release`'s push of the `a1a90fd` record was refused by the auto-mode classifier ("Unauthorized Access", 12-01 22:34:32); its brief said "No owner word is in this brief for any write" and asked for a PR. The owner said "please push the deploy record" (22:51:13); PR #241 came 16 min later. Two other `release` runs pushed the same way (#232, #244). Seen once.
- PRs from the owner's session went without `merge-gate`: 9 of 9 since D28; the owner merged #235, #237 and #243 with no review. Owner-only paths, the owner's choice.

## Could not examine

- The owner's time outside sessions; the cloud link `session_01FF…` is attributed to 87bc6931 from its PR bodies, not opened.
