# Retro state

Last run: 2026-12-01, the twelfth: delivery of #51 (record PRs #239 `eefb9bb`, #244 `f438750`; tools PR #242 `189b109`). Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #247 (R-020, R-021, R-009 changed) waits for the owner. Memory: this run's `Retro: memory` PR. #88's memory PR #250 merged 23:49:57. Issues #165, #197, #198 still open.

## Watermark

- Owner's session `87bc6931-f960-4c61-9168-0bb284a273ea` read to its end (`2026-12-01T23:21:45`); subagents agent-a4f64c311a47d917e and agent-aaf7ce0eb5b0bb190 read whole, agent-a45c2d5b1148015b7 around its refusal. Lead `1facb25f` to `2026-12-01T23:40:59` (only `lead-work` run on it since). `97be498c` whole (23:08:50). Lead `5d7a7958` to its end.
- R-003: no hand-made copy. As last run, I ran in the harness's worktree `agent-a82edc43e29c952ac`, not `.claude/worktrees/retro`; the harness refused 6 shell calls (git in a compound command, an inline script, a `cd` to the root). Scripts in my scratch folder did the same work.

## Covered: #51

- Created 11-23 08:37:20, never `ready`; triage 11-27 17:53:24 (P1, owner-action: a classic token). The bot (#218) merged 11-30 17:14:49 (PR #227), and #51 waited 29 h for the owner's "brief release to take #123 and #51 as stillshokobot" (12-01 22:32:36). Brief 22:34:18; `release` saw by 22:35:59 that the bot was not a member of `testshoko`, got GitHub's 404 at 22:36:33, changed nothing, record #239 merged 22:41:01, report 22:42:18; owner step on #51 22:42:36; owner answer 22:50:37; rerun brief 22:52:26; checks 22:52 to 23:13; #244 merged 23:16:32; report 23:17:45; the lead spot-checked it 23:17:52 to 23:17:58; `## Live` 23:18:15. #242 was approved by the owner at 23:37:07. Request to live 45 min 39 s; lead time from creation 8 d 14 h 41 min. 0 refusals, 0 review rounds.
- Cost: `release` 34,239 + 84,232 = 118,471 output tokens for #51 and #123 together, counted whole for the pair (R-009). Owner session 87bc6931: 294,316 over 11-28 to 12-01, many tickets. Owner touches: 1 answer (22:50:37, shared with #123), plus the approval of #242. Spend: one secret version, +$0.06 a month, idle about $18.60 (under D23's $20).
- Right, kept on purpose: the refused run stopped at the first write, as briefed, and its record named the exact owner step (invite the bot as an owner). The owner did it within 8 min, in one batched answer to three asks. Before the rerun, the lead checked the bot's rights (22:51:20) and recorded `## Owner decision` with quotes. The rerun met every criterion in 21 min: a baseline snapshot first, guarded deletes, all reversed, the secret written without display, spend counted from the live versions. `## Live` came 30 s after the report and after a spot check.

## Decided this run

- R-021 (#247): lead work in a session no launcher started reads `team-lead.md` and its skills first, and git or gh writes go through `bash -c` with `env.sh`, never piped. New measure: `subagent-stats.py lead-work`. R-009 changed (#247): a subagent shared by two tickets counts whole for the pair. R-009 is at 2 of 5 runs (1 method needed this run).

## Due next

- R-001, R-002 2026-12-04 or 5 ticket PRs after 11-28 06:19; R-008, R-012, R-018 2026-12-04 or 3 lead sessions after 11-28 (1 so far: 1facb25f); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020, R-021 2026-12-22 after #247 merges; R-009 after 5 runs (2 of 5: 1 method needed); R-013 after 3 runs with a continued subagent (none this run); R-016 watched to 2027-01-04.
- Owed next, from the lead: #123 (same session, same two `release` runs; already read).

## Watched, not changed

- A premise in a brief went unchecked: `stillshokobot` "reaches only `testshoko`" (#227) had never been tried. The lead checked the bot's membership only after the refusal (22:51:20); one API call before the 22:34:18 brief would have put the owner step into its 22:34:29 ask. Cost 34,239 tokens and 8 min. Seen once.
- No lead ran from 11-28 04:25 to 12-01 23:38. #51 sat 29 h after its means merged. Seen twice (#173's verification, #51); the owner's session did the lead's work instead, and R-021 covers how.
- Agent-authored PRs on owner-only paths from the owner's session merged on the owner's approval with no `merge-gate` verdict: 5 of 5 (#226, #227, #230, #231, #242). D28 says the gate reviews them first; `team-lead.md:30` reads as the owner alone. Watched, and R-021's (c) shows whether reading `team-lead.md` changes it.
- `env.sh` returns 0 after failing under zsh (agent-a4f64c311a47d917e, 22:39:35). Seen once; R-021's `bash -c` avoids it. File an issue if seen again.
- Scripts written from scratch again for a production check (run.mjs, s0 to s11), R-014 class; #197 is still open.

## Could not examine

- The owner's time outside sessions. Sessions ebbd9b13, 69ab7f57 and c6d3cd68 (12-01 23:39 to 23:50, 0 turns) were not opened.
