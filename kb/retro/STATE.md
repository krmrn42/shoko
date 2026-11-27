# Retro state

Last run: 2026-11-27, the second: the failed Deploy run 46029061424. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Its changes (#157) and the first run's (#151) wait for the owner; the kb correction #158 is open.

## Watermark

- Lead session `5d7a7958-4dff-41fe-a68e-5277c07c776b` (repository root's project dir), read up to `2026-11-27T18:20:28`.
- The incident ran before the lead existed, in session `a1ca8f03-993f-4692-b824-8ce51e327f30` in `~/.claude/projects/-home-data-repos-github-com-krmrn42` (read whole, 16:28 to 17:14; `--dir`). `05002ebc` there (#102's author, 15:42 to 17:14) read for the incident only.

## Covered: failed Deploy run 46029061424

- Four failed attempts, none changed a service; production stayed on `b6ae7b2`. 15:54 run 46029061424 and 16:50, 16:54 attempts 1 and 2 of 46036902952: WIF subject binding (`getAccessToken` denied). 16:56 attempt 3: #93's accessor bindings (`getIamPolicy` denied). 17:06 attempt 4 green. 75 min failure to green; 4 owner messages.
- Corrected my first run's claim "fixed by #103": #103 needed a hand apply (16:53), and a second cause followed. `release` (#140, item 4) and `kb/infra.md` "Secrets" give the bindings as the cause of 46029061424: wrong, issue #158. `watch`'s account is right but omits attempts 1 to 3.
- Went right: the deployer's lack of IAM rights stopped #93's versionless secrets before any service mounted them; diagnosis in 100 s from the log; live services checked after green, recorded (#107); about 29k output tokens in all.

## Decided this run, and its pull requests

- R-004 (apply out-of-workflow infra before the merge), R-005 (count Deploy attempts): changes PR #157, for the owner. Memory: this PR.

## Due next

- R-001, R-002 (#151): once #151 merges, take the merge date; measure on 2026-12-04, or after 5 ticket PRs merged after #151, whichever is later.
- R-003 (#151): at the next run after #151 merges. Seen this run, not the measure: `main`'s tool still fails ("no such project dir"); #151's version, run from its branch, listed and digested the repo root's sessions with no hand copy, and the parent dir's with `--dir`.
- R-004: 2026-12-18, or after 3 qualifying infra PRs merged after #157. R-005: the next run after #157 that reports failed deploys.

## Owed

- Possibly a delivery retro for #112 (PR #142, `## Live` about 18:11): the lead decides whether research counts as a delivered ticket.

## Watched, not changed (seen once)

- The incident session's 16:30 report put "apply by hand" last and offered to do it only after the owner merged #103, re-ran and asked "So, is this fixed or not?" (16:52). R-004 removes the occasion; `team-lead.md` already says ask once with the exact step.
- Attempt 2 started about a minute after the IAM apply and failed on propagation (about 4 min lost).
- The Deploy workflow existed from 2026-11-22 and first ran during a delivery; `shoko-deploy` now has the lead check it before the first merge. Kept.
- The gate's 18:18 report on #140 still gave `--merge`; the lead used `--squash` (R-002 waits on #151).
- From the first run: the owner learning to start the lead (6 messages); 6.5 h merge to production for #94.

## Could not examine

- When the repository's immutable OIDC subject was switched on; who decided to merge #93 before its precondition, and why (no gate comment, no session found).
