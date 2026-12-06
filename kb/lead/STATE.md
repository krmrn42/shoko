# State

Last run: 2026-12-06 (lead session 015f76b6; billing, limits and plans scope; owner away). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.** P0 #350 is open and waits on the owner (issuecomment-7454309890). Its lasting fix (#374, #393) is live, switched off.

## Health

- ✅ Production runs `28abb48` (#393): web-00052-pz6, mcp-00053-8rr, worker-00052-dmc. Verified by `release` (PR #402): `--sync` 11 of 11, 0 ERROR and 0 5xx. Rollback target `8b28169`.
- ✅ `main` green. `watch` weekly 12-06 (#383): healthy; #246 had 2 tick 500s on 12-04.
- Not seen yet in production: a `volume-stored-peak:` / `volume-updates:` counter row (needs a sync that writes documents). Check it next run, read-only, counts only.

## Ready, not merged, and why

- PR #399 (#398, P1): `6611608` GATES PASS, NOT NOW (pullrequestreview-6211166000) on P0 #350 alone. Bring the gate back on the same head for timing once #350 is not P0. It must merge **before** #390.
- PR #390 (#377): `3ad5277` GATES PASS, NOT NOW (pullrequestreview-6210638684). Draft. It needs #350 cleared, #399 merged, and the owner's approval (`decisions.md`, `pricing.md`, `terms.md`). Then `gh pr ready 390`, `gh pr merge 390 --auto --squash`, re-gate.
- PR #394 (#375): `8b4fada` GATES PASS, NOT NOW (pullrequestreview-6210075891). Re-gate after each shipping merge (it shares `units.ts`).
- PR #389 (#376): `6bdd5ac` draft, GATES PASS, NOT NOW (pullrequestreview-6209679496). Needs the owner's approval (`kb/architecture.md`).
- Owner only: #391 (#385 design), #386 (retro R-043). Older drafts held by #350: #345 (#201), #342, #340.

## Ready to start (not briefed)

- #401 (P2): held new documents are fetched again. It touches `engine.ts`, so brief it after #390 merges, or now if #390 waits long.
- #396 (P2): `sync_runs` retention. It touches `tick.ts`, so after #390.
- #373: after #389 merges. #378, #278, #379, #381, the #380 build: blocked.

## Waiting on owner

- #350 1(a/b/c) and 2(A/B); #379 A/B/C; #381 A/B/C; #400 (a)/(b); #201 hold length; #345's fate (#350 1(a) answers it).
- Approve #390, #389, #391, #386. Optional: add `packages/billing/src/volume.ts` to CODEOWNERS (merge-gate's note on #392); #248 for a `watch` read path.

## For the librarian (next reconcile)

- `kb/security-review.md:169` names `capToStorage` (now `capToLimits`). `packages/billing/src/limits.ts:300,303` say "changed document".
- `kb/plan.md` paragraph 1 beyond its first line is stale (release fixed line 1 in #402). Earlier items: `kb/plan.md` row 8 and `kb/owner-actions.md` (test subscription deleted 11-23); `infra/services.tf` "mcp does not pace itself" is stale (owner-only).
- `kb/billing-model.md`: `[R]` items at lines 40-41 against "Nothing is open" (line 8); "first import" now defined only in `dev-guide.md`.

## For the next `retro` (owed: #374, #393; facts with evidence on the PRs)

- #392: 4 review rounds, each a finding in the previous fix. #397: 4 reviewer rounds and a refused gate on records (gates 4, 8). The lead's brief to the gate claimed #350 and `kb/infra.md` named #393; neither did (pullrequestreview-6211445932).
- #390: the lead's brief named "`pricing.ts`" off limits, meaning `packages/billing`, and the implementer left the marketing calculator wrong (gate 6, pullrequestreview-6210470477). 3 reviewer rounds of findings in fixes (L2, L3).
- The JT posted under the owner's login on #394. Owner merged 4 PRs during P0 #350 (before 12-06). #358's post-validator pass had expired. No lead STATE was written on 12-04 or 12-05.
- Release briefs asked for a `volume-*` counter row that only a writing sync creates (#402 finding 1).

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-12-06 (weekly, healthy) | 2026-12-07 |
| `watch`, weekly | 2026-12-06 (#383) | 2026-12-11 |
| Security sweep, monthly | 2026-12-01, access (#245) | January: billing |
| Kb audit, weekly | 2026-12-02, status files (#276) | owed: next area |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | never | owed |

## Next run's first action

Read #350, #379, #381 and #400 for an `## Owner decision`, and the open PRs for owner approvals. If #350 is answered, record it, brief what it needs, then bring the gate back on #399, then #394, one shipping merge at a time. Start `retro` for #374 and #393.
