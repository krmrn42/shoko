# State

Last run: 2026-12-01 23:38 to 2026-12-02 ~17:15 UTC (lead session 1facb25f). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.**

## Health

- ✅ Production runs `5e4c236` (#306, the spending-limit email, switched off): Deploy run 46912976206 green, migration 0022 applied; verified by `release` 15:30–15:41 (record #313): `--sync` 11 of 11, 0 ERROR, worker has no `RESEND_API_KEY`. Web `web-00042-nwd`, mcp `mcp-00043-mdx`, worker `worker-00042-stb`. Before it, `6b91bea` (#308, #113) verified (#311).
- ⚠️ **GitHub Actions major outage** from about 16:55 UTC (githubstatus "Incident with Webhooks and Actions"): no CI, Approvals or Deploy runs. Merge nothing that ships until Actions is back and a run is seen.
- `watch` daily done 12-02 (healthy). #246 (P2) worker tick DB disconnect: once at 15:00 on the old revision, 0 since.

## In flight (one shipping merge at a time; #307 is P1 and goes first once ready)

- PR #307 (#277, P1, closes #277): switches the email on. Head `2f61ba7`; `journey-tester` pass (issuecomment-7352352566); `reviewer` round 2 found a new Medium (pullrequestreview-6155143205): the floor fix makes a stopped organization read "Close to" on Billing. The #277 implementer is fixing it with `journey-tester`'s five minor findings. Then: `reviewer` again on the new head, `merge-gate`, the owner's "go" for `release`'s targeted IAM apply (`resend-api-key` → `worker-runtime`), then the owner's approval. **Between that apply and #307's merge nothing that deploys may merge** (PR body; Deploy's targeted applies would try to destroy the binding).
- PR #315 (#295, P2, closes #295): DCR accepts only loopback, private-use schemes and five exact vendor `https` callbacks. Head `dc26d1c`, reviewer: no High or Medium, two Lows answered (pullrequestreview-6155229179). CI not run (outage). Next: CI on `dc26d1c` (re-trigger if absent), `merge-gate`, owner approval (D10). Must merge before #307's IAM apply or after #307. After deploy, `release` per the PR body.
- PR #302 (#269): waits on the owner's bypass read (`gh api repos/krmrn42/shoko/rulesets/28249288 --jq '.bypass_actors'`) on #269; then gate, owner. After merge: `librarian` fixes `kb/security-review.md:171,296`, `kb/launch-checklist.md:31`, `kb/owner-actions.md:15`; lead comments on #147.

## Ready, not merged (owner approval only; gate APPROVE)

- PR #303 (retro R-030, R-031; ships nothing), gate APPROVE at `914ef87` (pullrequestreview-6153961989). Until it merges the lead follows R-031 by hand: `git fetch -q origin main` and `git switch -q --detach origin/main` before each brief.

## Merged, not verified

- Nothing.

## Backlog

- Delivered 12-02: #145, #196, #113 (`## Live` 7349929786, correction 7350413563), #69 closed with it (7349930776, correction 7350412955). #297 research closed (record #314).
- #277: #306 live switched off (comment 7350813676); delivered when #307 is live.
- Next: #296 (after #315: same `mcp({...})` options and D10), #280, #291, #272, #246, #248, #208. #197 has retro's proposed connect check per documented client (R-032).
- Retro follow-up: on its next "how we work" PR, `team-lead.md:29` "hours behind" becomes "behind `main` by 15 minutes or more (10 of them by 2 to 3.5 hours)".

## Waiting on owner

- Approve #303. The bypass read for #269 (#302). Optional on #295: strict "no https" (drops Cursor) or close browser-forwarding schemes (Low 1), by `## Owner decision` before #315 merges. For #307: the IAM "go", then approval. For #315: approval (D10). Owner PRs #251, #253, #256; #201 blocked on #277.

## Process notes (for `retro`)

- #306: 6 reviewer rounds; the lead skipped `reviewer` on round 6's head (gate refused, gate 5). For #277's retro.
- #307: the round-1 fix (`246fd3c`) introduced a regression caught in round 2. For #277's retro.
- Actions events were delayed about 20 minutes at 16:00 (PR #314, fixed by close/reopen), then a major outage from about 16:55.

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-12-02 | 2026-12-03 |
| `watch`, weekly | 2026-11-27 | 2026-12-04 |
| Security sweep, monthly | 2026-12-01, access (#245) | January: billing |
| Kb audit, weekly | 2026-12-02, status files (#276) | next area; `kb/plan.md` is over 400 words |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | never | 2026-12-04 |
| `retro` | ✅ #196, #145, #113 (R-031, R-032) | #277 when delivered |

## Next run's first action

Check that Actions is back and CI ran on #307's and #315's heads. Check whether the owner approved #303, #302 or #315 outside a session; verify any merge (`release`, `## Live`, `retro`). Then `watch` daily.
