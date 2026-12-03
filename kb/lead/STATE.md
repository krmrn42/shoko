# State

Last run: 2026-12-01 23:38 to 2026-12-03 (still open at 13:10 UTC; lead session 1facb25f). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.** P0 #350 is open and waits on the owner. Five PRs that pass the gate wait behind it.

## Health

- ✅ Production runs `7b4047e` (#349, #343 P0 fix): web-00047-rtw, mcp-00048-ztc, worker-00047-qwq. Verified by `release` (record `db46861`): `--sync` 11 of 11, 0 ERROR and 0 5xx since. Rollback target `353f0d5`.
- ✅ `main` green at `f971a95`. `watch` daily for 12-03 was not run in full: only the targeted checks after the `7b4047e` deploy.

## Blocked by P0 #350 (no shipping merge until its fix is verified)

- #350 asks the owner (issuecomment-7374945928): (1) keep Checkout open with a daily `watch` of new paid organizations, or close it; (2) bound re-embedding by an allowance tied to stored size, or bill it. Then an implementer builds the fix, which ships first.
- Gate `GATES PASS, NOT NOW`; bring the gate back on the same head for timing only, then ship one at a time (P1s first):
  - PR #357 (#352, P1): `131e604`, pullrequestreview-6170056822.
  - PR #344 (#338, P1): `3691eaa`.
  - PR #358 (#138, P2): `9b15b1a`, pullrequestreview-6169684869. Its `post-validator` PASS covers a merge on 12-03 only; later, a new validation first.
  - PR #342 (draft, `234ea0a`): mark ready, re-arm auto-merge, gate, then owner approval (D10, D17).
  - PR #345 (#201, draft, `dac99fb`): the same, plus owner approval (`kb/decisions.md`, `pricing.ts`, `pricing.md`). #342 and #345 are drafts so that an owner approval cannot merge them while #350 is open.

## In flight

- PR #359 (#354, P1): gate REQUEST_CHANGES at `795d7ef` on gate 3 only (pullrequestreview-6170291421): needs the sequence-walking invariant test (`shoko-testing`). The implementer is adding it; a test-only push needs no new review round. Independent reviewer: no High or Medium.

## Waiting on owner

- #350 decision (above). #201 hold length A or B (issuecomment-7372291312). Approve #347 (retro; gate APPROVE at `d33dd41`; R-041 makes retro daily once merged).
- #340 (#330): after #342, gate it, then the owner's go for the bootstrap (9 targets by `release`; the billing grant needs a billing admin).
- #356 (P1, ready): build after #345 merges (both touch `webhook.ts`); after its merge the owner runs `pnpm stripe:setup --live`. #355 blocked on #345.
- Optional: `infra/services.tf:115-116` says mcp "does not pace itself"; untrue once #359 merges. Owner-only; fold into the next `infra/` change.

## For the librarian (after the next release record)

- `kb/plan.md` row 8 and `kb/owner-actions.md`: the owner's test subscription was deleted 11-23. Changelog "Paid plans cannot be purchased yet" (Checkout is live).
- `kb/security-review.md` "not yet checked" line for #343; the 30 s refresh replay window is not in the kb.
- `kb/infra.md`: "mcp does not pace itself" (after #359); records for `7b4047e` and `60aa253` describe disconnected clients wrongly (after #357).

## For the next `retro` (facts, with evidence on the PRs)

- #342: an owner approval before review, with auto-merge armed (now drafted). #358: the lead skipped `journey-tester` on a shared `prose.css` change (gate refusal, gates 4 and 11), then forwarded only F1 and F2 of four findings (gate 8). #359: the implementer started its own reviewer, and its `infra/` comment made the PR owner-only (reverted `af273a9`); CI red on coverage after a push not fully checked locally; gate refused on the sequence test after four review rounds. Agents keep nesting worktrees in the lead's checkout. #340: 4 review rounds.
- No retro owed: #286, #295, #277, #327, #269, #343 are done.

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-12-02 (12-03 targeted only) | 2026-12-03 |
| `watch`, weekly | 2026-11-27 | 2026-12-04 |
| Security sweep, monthly | 2026-12-01, access (#245) | January: billing |
| Kb audit, weekly | 2026-12-02, status files (#276) | next area |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | never | 2026-12-04 |

## Next run's first action

Read #350 for an `## Owner decision`. If there is one, brief the P0 fix. Then bring the gate back on #357, #344 and #358, in that order, one shipping merge at a time.
