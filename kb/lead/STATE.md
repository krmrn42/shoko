# State

Last run: 2026-12-08, from 06:49 UTC (lead session, branch `lead/run-2026-12-08-064929`). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.** Delivered today: #448, #326 part 2, #452, #457, #76, #400. Every other ready PR waits on the owner or on #472.

## Health

- ✅ Production serves `3c5b266`: `web-00063-zhn`, `mcp-00064-fc2`, `worker-00063-58r` (`release`, PR #478; lead, gcloud). Rollback target `d1f5328`: `web-00062-2tp`, `mcp-00063-grf`, `worker-00062-p8n`.
- ✅ Deploy path fixed (#448, `f49b7bf`): a merge applies all of `infra/` from Actions, 0 image-read waits.
- ❌ "Stripe test mode" fails on `main` at the portal step: Stripe renamed cancel to "Cancel plan" (P1 #471, fix PR #472). It blocks every billing PR (item 6).
- ✅ CI on `main` green; `watch` daily 12-08 clean; Checkout closed. Idle cost about $18.77 a month.

## Waiting on owner (in the order asked)

1. PR #472 (#471): gate APPROVE `a31ac97` (review 6236669256), owner-only `.github/`. Approval merges it; then Deploy, `release` with the gate's list, `## Live` on #471, dispatch "Stripe test mode" on `main`, re-run it on #390, #394, #477.
2. PR #473 (#459, subprocessors page): not gated yet; owner-only. After #472 is verified.
3. PR #342 (#296): DRAFT by the lead; gate APPROVE `9e660a8` is stale once `main` moved. After #472: `gh pr ready 342`, re-arm, re-gate (gates 2, 7, 9, 12), then the owner. Owner question: error text "session not found" after the tick.
4. PR #389 (#376), `7737c0a`: gate, then owner (`architecture.md`). Adds `0024_plan_limits`.
5. PR #470 (architecture audit, librarian): owner-only.
6. Secret `database-url-readonly` version 1 (`kb/infra.md`, "Read production counts" 2–3): unblocks the `counts` job; without it no agent reads a database count (#477 criterion 5, `chunk_count`).
7. #449 Glama: second healthy check pending; #450 owner's library and OAuth approval.

## In flight

- PR #477 (#379, Team plan; Part of #350), implementer settling round 2 at `e429dbb`: `reviewer` Medium (a Team subscription that stops matching is ignored for good; property and sequence test asked) + Low (billing loads the Stripe SDK) + `journey-tester` N1. Then `reviewer` re-checks; Stripe run needs #472 merged and `main` merged in; then gate; then owner (pricing.ts, volume.ts, decisions.md, architecture.md, one bullet of pricing.md) and owner steps: live price (`pnpm stripe:setup --live --base-url https://stillshoko.com`, which also rewrites the live portal configuration), `var.stripe_price_id`. Stripe live: 0 subscriptions not cancelled (issuecomment-7514218852).
- PR #476 (#364, llms.txt "When to use"), CI green: gate only. #367 and #318 edit the same route, after it.
- PR #475 (#362, changelog): DRAFT; post-validator FAIL gate 3 until the marketer adds claim rows (#362 comment 7511650032).

## Ready, not merged (one shipping merge at a time; order after #472)

- #473 → #476 → #342 → #389 → #394 (#375, `e7491ac`, reviewer clean; needs Stripe pass, gate) → #390 (#377; Stripe pass, gate, owner) → #477.
- #419 (#262): needs `main` merged in (missing ifttt-lint), which dismisses the owner's approval; shares its file with #473.

## Ready to start (not briefed)

- P1 #356 (billing, likely migration; after #389 and #477). P2 #367 (after #476), #458, #444, #464, #465, #468 (kb). #401, #396 after #390.

## For the librarian

- `kb/owner-actions.md:49` says "Cancel subscription"; owner-actions has no History. `kb/plan.md:3`, `kb/launch-checklist.md:3` say `d1f5328` (now `3c5b266`). D18 lacks the member limit; decisions.md:38 lacks #400's option (a). `merge-gate`'s template and `kb/infra.md` ask for `chunk_count`/`indexed_at`, which no surface shows.

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-12-08 | 2026-12-09 |
| `watch`, weekly | 2026-12-06 (#383) | 2026-12-11 |
| Security sweep, monthly | 2026-12-01, access (#245) | January: billing |
| Kb audit, weekly | 2026-12-08, architecture (#470) | 2026-12-15 |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | 2026-12-08 (triager) | 2026-12-15 |
| `retro`, daily | 2026-12-08 (#460) | 2026-12-09: owed over #448, #452, #457, #76, #400, #326 part 2; facts in the next section |

## For the next `retro` (facts, no conclusions)

- "What stays manual" in `shoko-deploy` predates #433 (#326 part 3). My #452 `release` brief held a closing keyword (PR #467). Shared local Postgres: `counts_reader` and 30 s `migrations.test.ts` timeouts (#389, #400, #364). #477: Medium in round 2's fix (issuecomment-7515163914).

## Next run's first action

If #472 merged: watch its Deploy, brief `release` (review 6236669256), `## Live` on #471, then Stripe test mode on `main` and on #477, #394, #390. If not: first in the owner's ask. Then #477's round 2 and the queue above.
