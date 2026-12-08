# State

Last run: 2026-12-08, from about 04:20 UTC (lead session https://claude.ai/code/session_01FFhAcnjYSrDoHDcWHZFjjQ). It picked up the 2026-12-07 work, whose session ended without writing this file. Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.** `main` cannot reach production: P1 #448, fix PR #454 waits only on the owner's approval.

## Health

- ❌ Deploy of `6ef04c2` (#433) failed at step 1, run 47912134947: 403 on image read for `terraform-applier` (#448). Never re-run it (#444). Before the 403 it created `database-url-readonly` (0 versions) and `counts-reader` (comment on #448, 20:56).
- ✅ Production serves `d17fd50`: `web-00059-vml`, `mcp-00060-27n`, `worker-00059-lg5`, unlabelled (`release`, PR #454, 12-07 21:57). Rollback after #454's step 3: to the labelled revisions its step 1 makes, never to these.
- ✅ CI on `main` (`0393a9b`) green. Checkout closed (`PAID_PLANS_ON_SALE = false`).

## Waiting on owner

- PR #454 (#448): all gates PASS, OWNER ONLY (IAM, `infra/`). `release`'s read-only re-check right before approval: briefed 12-08. Approval merges it (auto-merge armed); the lead stays for the Deploy run.
- PR #427 (`retro`, R-047): changes `team-lead.md` and this README; the owner reviews and merges.
- #449: claim the Glama connector, then add its API-key test profile with Secret Manager `glama-health-agent-key` (#451 done).
- #450: after #452 ships, the owner's library and one OAuth approval in a session here.
- #350: closes when Team's limit is live (#379), owner decision issuecomment-7470609370. #417 closed.

## In flight

- PR #454 (#448), head `8e6e981`, gate review 6230323132. After the merge: watch Deploy; brief `release` with the gate's list, items 1 to 7; `## Live` on #448 and #326 (part 2).
- Briefed 12-08, results pending: `release` (#454 pre-merge read), `triager` (#367, #364, #362, #444, #416, #410), `watch` daily, `retro` daily.

## Ready, not merged (each after #454 is live, one shipping merge at a time)

- #453 (#452, `.mcp.json`): not gated yet; it starts a Deploy run.
- #419 (#262): owner approved 12-07 05:50; gate GATES PASS, NOT NOW at `d11799f`; its old CHANGES_REQUESTED stands until the gate approves.
- #394 (#375) `8b4fada`, GATES PASS, NOT NOW. #390 (#377) and #389 (#376): DIRTY, need `main` merged in, re-arm and re-gate. #342 (#296): DIRTY, changes requested.

## Ready to start (not briefed)

- #401, #396 (P2) after #390 (`engine.ts`, `tick.ts`). #379 (P1, Team plan): next feature; unblocks #350.

## For the librarian

- `kb/infra.md` Secrets row says `database-url-readonly` "Not created": it exists since 12-07 20:34 (after #454's deploy, `release` records it). `kb/security-review.md:169` names `capToStorage`. `limits.ts:300,303`. `kb/plan.md` stale paragraph and item 8; `kb/owner-actions.md` Stripe go-live. #152's checklist.

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-12-08 (briefed) | 2026-12-09 |
| `watch`, weekly | 2026-12-06 (#383) | 2026-12-11 |
| Security sweep, monthly | 2026-12-01, access (#245) | January: billing |
| Kb audit, weekly | 2026-12-02 (#276) | owed |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | never | owed |
| `retro`, daily | 2026-12-08 (briefed, background) | 2026-12-09 |

## Next run's first action

If PR #454 merged: read its Deploy run, brief `release` with merge-gate's list (review 6230323132), then `## Live` on #448. If not: put it first in the owner's ask. Then the next shipping PR from "Ready, not merged".
