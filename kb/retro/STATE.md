# Retro state

Last run: 2026-11-27, the first. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Its changes (#151) wait for the owner. ❌ A failed-deploy retro is owed (see "Owed").

## Watermark

- Lead session `5d7a7958-4dff-41fe-a68e-5277c07c776b` (repository root's project dir, not the lead worktree's), read up to `2026-11-27T18:05:54`.
- The delivery itself ran before the lead existed, in session `14f8e74a-598b-4b06-b08f-7499ac7fa124` in `~/.claude/projects/-home-data-repos-github-com-krmrn42` (read 06:30 to 12:45 with `--dir`). Later lead runs are not there.

## Last delivery covered

- #86, PR #94 (merge `6634044`), live at `08c2e95`, `## Live` 2026-11-27 18:04 UTC. Times: issue 07:02, PR 07:24, merge 10:34, in production about 17:10 (manual Deploy run 46036902952), verified 18:04.
- Baselines: 5 fix commits after the first review; 6 reviews, 5 journey tests, no gate verdict; about 979k subagent output tokens with follow-up PR #100.

## Decided this run, and its pull requests

- R-001 (rounds), R-002 (merge command), R-003 (digest tool), all in changes PR #151 for the owner. Memory: this PR, for the lead to merge (not armed: the brief did not say the Deploy workflow skips merges that ship nothing).

## Due next

- R-001, R-002: once #151 merges, take the merge date; measure on 2026-12-04, or after 5 ticket PRs merged after #151, whichever is later.
- R-003: at the next run. Say whether `list` and `show` worked with no hand-made copy.

## Owed

- A retro for the failed Deploy run 46029061424 (`f2ed675`, 2026-11-27 15:54 UTC, WIF `getAccessToken` denied, failed before services changed; fixed by #103). The lead's STATE does not list it.

## Watched, not changed (seen once)

- The owner spent 6 messages over about 10 minutes in two side sessions learning to start the lead (f6ba9162, f4abc5ba), and wrote "restore and continue" twice after an interruption (17:50). `kb/lead/tools/start.sh` passes extra args, for example `--permission-mode auto --remote-control`.
- Merge to production took 6.5 h: there was no auto-deploy before #102, and the first manual run failed. GitHub Flow now deploys on merge.

## Could not examine

- Why #94 was merged at `ba13aba` before its last review; the orchestrator's own tokens per ticket (not split by ticket).
