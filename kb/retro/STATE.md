# Retro state

Last run: 2026-12-02 (UTC), the eighteenth: #158, kb only, PR #162 (`bc924eb`, merged 11-27 18:30:00 in lead session 5d7a7958); `## Live` by lead 1facb25f 12-02 00:35:58, after the #144 retro found it missing. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 R-023 (`fce9462`) and R-024 (`c08226a`) still wait on their branches for #247; #272 (R-025) is not triaged. No change to how we work this run. This run's memory PR: see the lead's report. #146's memory PR #273 merged 12-02 00:43:45.

## Watermark

- Lead `1facb25f` to `2026-12-02T00:44:09` (my own start). Re-read for #158: `5d7a7958` 11-27 18:10 to 18:33, and `release` agent-a04af4475906266de 18:24 to 18:27.
- R-003: no hand-made copy. Harness worktree `agent-a57f294494cc0dd46`. Refusals: 2, both a command naming the env variable holding `GITHUB` (as the #146 run), redone as plain `git config` and `gh auth status`.

## Covered: #158

- Filed by retro agent-a0c8416489ebaad44 18:22:05 (failed-deploy retro, from the run logs, with its check commands and "Done when"); never `ready`, never triaged. Lead checked the attempts 18:23:50, briefed `release` by `SendMessage` 18:24:18 together with an untracked budgets read; `release` read the logs itself (18:24:55, 18:25:00), PR #162 18:26:21 (1 commit `d2b2fab`); gate brief 18:26:41, `MERGE` 18:29:37 (re-read logs and attempts API itself; `--squash`); merged 18:30:00 at the judged head; closed 18:30:03. `## Live` 12-02 00:35:58.
- Lead time (from creation, never `ready`): 4 d 6 h 13 min 53 s; filed to merged 7 min 55 s, close to `## Live` 102.1 h. Round trips 0; commits after the gate 0. Owner touches 0. Deploys 0 (kb only).
- Cost (README): 29,850 output tokens: `release` window 12,588 (`subagent-stats.py tokens`, R-013), gate agent-a2fb4877df2d27055 17,262. Lead 1facb25f 61,412 by 00:44 (per session).
- Checked: attempts 1 to 3 of 46036902952 failure, 4 success, 46029061424 failure (attempts API); `kb/infra.md:105`, `:145`, `:661` on `main` `0fafa9e` give the log causes and four attempts. The lead's `## Live` check would fail with the old wording, and it says the logs were not re-read (R-023: no).
- Right, kept: (1) An issue that carries its own check (`gh run view … --log-failed` per attempt) and a "Done when" a reader can test: filed to merged in 8 min, 0 round trips, two independent re-reads of the logs (`release`, gate). (2) The brief told `release` to verify the retro's claim from the logs, not copy it. (3) The gate judged against the moved `main` and named the exact head. (4) The 12-02 `## Live` named what was not verified and why it was late.
- Wrong, by cost: (1) No `## Live` for 102.1 h (R-024's baseline, now posted; the kb was right from 11-27, so the cost was the record and a retro run owed 4 days late). (2) The brief bundled a budgets read with no issue into #158's PR, against `CLAUDE.md` ("Backlog", on `main` since `08c2e95`): cost 0, the gate passed both; once, watched (R-010 covers bundling since #190). (3) `release` continued for a new job (R-018's baseline) and wrote `pr3-body.md` at the scratchpad top level (R-012's baseline): data, not new.

## Decided this run

- R-013: worked, 3 of 3 runs, kept. R-024's row gains #158's 102.1 h. No new suggestion: nothing new seen twice; the rest is covered by R-010, R-012, R-018, R-024.

## Due next

- R-001, R-002 2026-12-04 or 5 ticket PRs after 11-28 06:19 (#254 the first: 0 commits after review, merged at the approved head); R-008, R-012, R-018 2026-12-04 or 3 lead sessions after 11-28 (1facb25f the first); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-025 2026-12-22 after merge; R-009 after 5 runs after #247 merges; R-016 watched to 2027-01-04.

## Watched, not changed

- PRs merged by the owner's login with no approval: #213, #235, #237, #243 (#269), and #173 past a refusal. Days with no lead run while an agent's check was ready: #51/#123 ~29 h, #146 30 h.
- Once each: `owner-action` kept after an agent gained the means (#51, #123); an unchecked premise in a brief; an owner answer given as a new issue (#147, #212); two PRs on one status file merged out of gate order (#177, #168); a triage restating frozen criteria narrower (#146); work briefed with no issue (#158's budgets half). `shoko-deploy:41` says records PRs open without auto-merge, against D28 and its line 14 (in #272).

## Could not examine

- The owner's time outside sessions; sessions ebbd9b13, 69ab7f57, c6d3cd68 (not the lead's, not needed for #158).
