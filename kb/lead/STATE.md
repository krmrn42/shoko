# State

Last run: 2026-12-06, until about 23:35 UTC (lead session 015f76b6; billing, limits and plans scope). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.** P0 #350 is open. Its last PR (#417) is held on one owner question (issuecomment-7466459854).

## Health

- ✅ Production runs `1e6de2b` (#399): web-00054-hwt, mcp-00055-kqh, worker-00054-hdm. Verified by `release` (PRs #415, #421). A real write ran on it: 1 document updated, `volume-*` counters written. Rollback target `5152ee2`; never redeploy anything older (it reopens Checkout).
- ✅ Checkout closed since `5152ee2` (#406). Live Stripe at 20:45: 0 open sessions, 0 subscriptions since 12-06, 0 paid organizations.
- ✅ `main` green.

## Waiting on owner

- #350: approve the updates rule for #417, `max(1 GB, GB-months billed last period, GB-months so far)`, integral cut at renewal. Also: capped or uncapped draw for Team (can wait for #380).
- #409 (#248): owner only. When #350 closes: `gh pr ready 409`, arm auto-merge. The owner dismisses review 6212667200, then approves at `63b4f8f`. Then the six owner and `release` steps in the PR.
- #390, #389: approved by the owner earlier; each needs re-arm and a re-gate after #417. #405 (CODEOWNERS for `volume.ts`): draft; ready, re-arm and re-gate after #417, then the owner merges.

## In flight

- PR #417 (closes #350), draft, `0921731`. CI and the Stripe run are green. Round 1: the `reviewer` High is held on the owner; L1–L3 and the journey Lows are fixed or answered (issuecomment-7466021294). The implementer's worktree is `.claude/worktrees/350-paid-bound-on`. Once the owner answers, rework S per the answer and test the reviewer's three cases (`.claude/worktrees/review-417/apps/worker/test/review417.poc.test.ts`). Then `reviewer`: check of the diff; `journey-tester`: if UI text changed; gate; ready; owner approval.
- PR #419 (#262, PostHog pages): not briefed by this session. Find its owner before acting.

## Ready, not merged

- #394 (#375): `8b4fada` GATES PASS, NOT NOW. Re-gate after each shipping merge.
- One shipping merge at a time, after #417: #390 (touches `engine.ts`; its gate must judge against `main` ≥ `1e6de2b`), #394, #389 (renumber its migration if #409 lands first), #405.

## Ready to start (not briefed)

- #401 and #396 (P2): after #390 (`engine.ts`, `tick.ts`). #410 (rotation of the read-only credential, `security`): untriaged; triager. #416 (R-046): `release` did its criterion 1 in #421; triage and close or finish. #201: re-triage (superseded by D33; #345 closed).

## For the librarian

- `kb/security-review.md:169` names `capToStorage`. `limits.ts:300,303` say "changed document". The `kb/plan.md` stale paragraph. `billing-model.md` `[R]` items. `kb/plan.md` item 8 and `kb/owner-actions.md` Stripe go-live (Checkout closed 12-06). #152's checklist ("Neon console", "the permission rule") once #409 merges.

## For the next `retro` (facts with evidence on the PRs)

- #409: 8 review rounds, each finding new persistent state from a leaked login. The lead split out rotation (#410) at round 5; two more rounds followed on the first-creation path and the runbook.
- #417: the `reviewer`'s High came from the owner's rule as worded. The lead's question (issuecomment-7454309890) quoted a cost figure that did not hold.
- Retro owed: #350 when #417 ships; #248 when #409 ships. Done today: #374, #393 (#412, #413, #414), #398 (#414).

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-12-06 (weekly, healthy) | 2026-12-07 |
| `watch`, weekly | 2026-12-06 (#383) | 2026-12-11 |
| Security sweep, monthly | 2026-12-01, access (#245) | January: billing |
| Kb audit, weekly | 2026-12-02 (#276) | owed |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | never | owed |

## Next run's first action

Read #350 for an `## Owner decision` on issuecomment-7466459854. If there is one, send it to #417's implementer, and run the checks and the gate. Otherwise: daily `watch`, then triage #410, #416 and #201.
