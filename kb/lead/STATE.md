# State

Last run: 2026-12-09, from 17:58 UTC (lead session, branch `lead/run-2026-12-09`). The morning lead session of 12-09 (06:14–09:58) wrote no state; this file covers it from GitHub. Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.** GitHub Actions refuses every job since 18:50 UTC ("recent account payments have failed or your spending limit needs to be increased"): no CI, no Stripe run, no Deploy health step, so nothing can merge.

## Health

- ✅ Production serves `beb4c65` (#518, logo): `web-00069-c6d`, `mcp-00070-xqr`, `worker-00069-l9t`. Its Deploy health job was refused by billing; `release` smoke-tested by hand (11/11 with `--sync`), 0 ERROR/5xx (records PR #524, blocked by billing). Rollback target `13390f4`: `web-00068-qxq`, `mcp-00069-pxz`, `worker-00068-vd6`.
- ✅ `counts` job exists and ran (`counts-jmlwm`, 26 migrations): agents read production counts (#486 Live).
- ✅ `13390f4` (#342): `## Live` on #296; records PR #526 (billing-blocked). Expiry +7 days inferred: check the tick near 2026-12-16 18:45 UTC (`oauth_clients.clients` 5 → 4).
- ✅ `watch` daily 12-09: healthy; one known tick error (#246). Idle cost about $18.80 a month.

## Waiting on owner (in the order asked)

1. GitHub Billing & plans for `krmrn42/shoko`: fix the failed payment or raise the Actions limit. Blocks every merge. Then re-run refused checks on #522, #523, #524, #525, #526.
2. Confirm in the lead session: `release` deletes #519's test organization and Stripe customer. (#477's live price: done 12-10 08:45, owner's yes on #379.)
3. #477 (#379, P1): owner approved `2940b2e` 12-10; a push (branch update from `main`) dismisses it, then approve again after the gate.
4. Atlassian (#32, #33): dev app done 12-10, scopes match production (owner); Distribution and the secret's yes before switch-on. Notion (#34): dev connection done 12-10; confirm production capabilities and redirect; workspace name.
5. #509 (retro R-050, R-051; closes #326): after the gate. #390, #419: code-owner approval after their gates. #498: marketer adds the guardrails clause, then the owner.
6. #515: publish `server.json` 0.1.1 to the MCP Registry.

## In flight

- PR #522 (#494, P1), head `36a3719`: `journey-tester` PASS at `f7d2ca9`; `reviewer` Lows settled (test-only pushes, last Low ends its review). Gate when CI runs.
- PR #477 (#379, P1): fix push `2940b2e`, CI and Stripe green; live price `price_1Ul2yTDerdL0GpAc6SCFfzVp` made (PR comment 7580408322; `kb/infra.md` record due with the deploy record); update from `main`, then gate re-review (gates 2, 6, 7, 8, 9, 12; tell it the session stays to watch the deploy).
- PR #523 (#490): built, CI refused; no reviewer needed; gate when CI runs.

## Ready, not merged (one shipping merge at a time)

- #475 (#362): `post-validator` PASS valid 2026-12-09 only; re-validate if it merges later. Gate.
- #476 (#364): gate only. #394 (#375): green at `a122a58`, gate. #390 (#377): green at `d7065a7` (Stripe attempt 2), body still shows the old run; gate, then owner. #419: green at `608c88a`; gate, then owner.

## Ready to start (not briefed)

- #152 (librarian: rewrite five ❌ record lines, close). #519 (release, after item 2). #489 then #488 (one implementer; #489 with #506's excerpt fix, `kb/research/search-miss-bearer-check.md`). #516 after #477. P1 #356: re-triage after #477 (tiers removed). Connectors, after Linear #35: #32/#33, #34 can be built and tested on the fake provider now; only their merge waits on items 4 and 5 (real end-to-end test), and their release on #126/#127.
- Librarian, after #477 deploys: `kb/infra.md:56` and `kb/plan.md:23` (spending-limit email); `kb/unit-economics.md` still models D5. #515: seven logo files 200 on stillshoko.com (lead, curl 12-09); registry 0.1.1 published 12-10, #515 closed with Live; `kb/launch/listings.md` still says 0.1.0 (marketer).

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | 2026-12-09 | 2026-12-10 |
| `watch`, weekly | 2026-12-06 (#383) | 2026-12-11 |
| Security sweep, monthly | 2026-12-01, access (#245) | January: billing |
| Kb audit, weekly | 2026-12-08, architecture (#470) | 2026-12-15 |
| Archive pass, monthly | never | not due before 2026-12-22 |
| Backlog hygiene, weekly | 2026-12-09 (owner's session, triager) | 2026-12-16 |
| `retro`, daily | 2026-12-09 (#509, #511) | 2026-12-10: over #486, #296, #515 (logo) and today's later deliveries |

## For the next `retro` (facts, no conclusions)

- PR #518 merged at 18:43 on the owner's approval alone while `13390f4` was being verified; its Deploy health job was refused by GitHub billing, so production ran an unsmoked commit until `release` checked it at 19:04.
- #390's first Stripe attempt failed binding host port 55432 ("address already in use") on the runner; attempt 2 passed.
- Implementers of #390 and #494 sent the same report 3–4 times while CI ran; the lead stopped #390's.

## Next run's first action

If Actions runs: re-run refused checks; gate #477 (P1), then #522 when settled; then #475 (re-validate), #476, #394, #523. If not: first line of the owner's ask.
