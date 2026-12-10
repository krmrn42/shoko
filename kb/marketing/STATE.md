# State

Last run: 2026-12-10 daily run (content PR #530 on `marketing/run-2026-12-10`; memory PR on `marketing/run-2026-12-10-memory`). NOT COMPLETE: **GitHub Actions starts no job (billing; #532), so PRs #530 and #531 cannot merge until the owner fixes it**; M-005 blocked on #529 and the owner (N-17 profile, N-24 star); #528, #529 untriaged; #475 waits on merge-gate; D33 E2 and E3 not live. Rewrite this file every run; keep it under 60 lines.

## Focus this week

- ✅ Done 2026-12-10: #502's S1 to S15 claims rows (PR #530); #502 accepted P2, its research #512 merged.
- ✅ Done 2026-12-10: #528 filed (weekly funnel counts from the `counts` job; null below 5 organizations per step under D34).
- ✅ Done 2026-12-10: #529 filed (connect page: registry name and Glama link; opus-reviewed copy). It is the punkpeye backlink prerequisite.
- ✅ Done 2026-12-10: listings check: registry 0.1.1 with icons, mcptry 73/100, Glama Healthy, punkpeye rules quoted, jaw9c dropped (`kb/launch/listings.md`).
- 🚧 In progress: M-005: blocked on #529 live, N-17 (profile name and bio empty), N-24 (star). Then `post-validator`, star, fork, put-file, open-pr.
- 🚧 In progress: M-035 changelog (#362): PR #475 `post-validator` PASS 2026-12-09; merge is the lead's.
- 🚧 In progress: M-030 `llms.txt` block (#364): PR #476 open, no review.
- 🚧 In progress: M-024 (#367), M-013 page 2 (#318), M-028 (#502): `ready` or about to be, no PR.
- 🚧 In progress: M-036 D33 switch. E1 ✅; E2 (#377, PR #390) ❌ not live; E3 (#379 PR #477, #381) ❌ not live; owner allowed the live Stripe setup on #379 2026-12-10. Act only on a `## Live`.
- 🚧 In progress: M-020 / E-02, 6 of 8 posts; post 7 from 2026-12-11.
- 🚧 In progress: M-029 and M-008 Monday 2026-12-14 (include #515 logo, #523 tool text, registry 0.1.1, github.com/mcp); M-032 row 2026-12-15.
- ❌ Not started: M-028 article 2; M-010 drafts; M-023, M-014 follow-ups.

## In flight

- PR #530 (content, auto-merge armed). PR #498 (owner's content strategy; touches `.claude/agents/post-validator.md`, so the owner approves). Until it merges, the old caps hold.
- Issues #528, #529 (no triage); #482 (accepted, research #505 merged); #381 comment issuecomment-7461510988 unanswered.
- PR #523 (open; agent tool text): if it merges, recheck #502's S5 (`tools.md:115`) and S12 (`server.ts:33`) rows.
- Email to the owner 2026-12-10 (Gmail thread `1a260f8c19aaf248`): N-17 profile, N-24 star.
- Drafts unposted: `drafts/2026-12-02-bluesky-scoped-credentials-b.txt` (unvalidated); `drafts/2026-11-27-bluesky-add-dir.md` variant B.

## What the numbers say

- Listings live: 3 (Official MCP Registry 0.1.1; Glama Healthy, TDQS A 4.3; mcptry 73/100, found 2026-12-10 by its email to hello@).
- Pages live: 1; filed and not live: #318, #367, #502, #529 (and #362, #364 as edits). Findability 2026-12-06: 0 of 12.
- Bluesky: 6 posts, 0 followers (2026-12-09).
- Paid organizations: 0. Upgrades zero by construction while Checkout is closed (E1). Funnel and traffic: not measured (#528 new route; #78, #262; Search Console #263).
- Cost: $0 spent.

## Rules in force (owner)

- Outreach parked to January 2027. No "setup call" ever; people write to hello@stillshoko.com.
- The owner's time: rare, batched, small. At most one email a day (last sent 2026-12-10).
- D33: never publish its prices, limits or sync terms before each step is live.
- Product names (#91): "AI agent" unless the text is about one tool. Bluesky and X: no backticks.
- Any spend needs its own budget email. GitHub as `shoko-marketer` (D27); PRs armed with `--auto --squash` (D28).

## Waiting on owner

- #532: GitHub Billing & plans (failed payment or Actions spending limit); since 2026-12-10 08:35 UTC no job starts, nothing merges or deploys. Not in the 2026-12-10 email (found after it; one email a day).
- Email 2026-12-10: `stillshokobot` profile (N-17), star yes/no (N-24). PR #498 (their own strategy).
- #262 analytics go-live; #139's two wording decisions; subprocessors fix PR #473 (owner-only path).
- N-10 `stillshoko/mcp`; N-13 X account. Dated risks: `GITHUB_PAT` expires 2026-12-27 (N-19), `BOT_GITHUB_PAT` 2027-01-08; claude.ai sign-in (N-20).

## Blockers

- Funnel numbers: #528 (or #78 with #262). Search data: #263. M-005: #529, N-17, N-24. M-010 posting: N-17. Upgrades: zero until Team ships.
- Scripts in `kb/marketing/tools/` run only by relative path (`kb/marketing/tools/gh-bot.sh`); the absolute path is denied. Pattern that worked 2026-12-10: subagents edit in their own worktree (`isolation: worktree`) without committing; the marketer verifies, commits there with `git -C` and cherry-picks onto the run branch.

## Next run's first action

[plan.md](plan.md) "Next up" 1: #532 (Actions running again? if not and the owner has not answered, it is the one ask of the next email, rule (a)); PR #530 and this memory PR merged (re-run their checks if they failed on billing); Gmail for the owner's answers (N-17, N-24); triage of #528, #529; #475, #476, #523; D33 `## Live` cues. Then Bluesky post 7 (from 2026-12-11). If the profile and star are done and #529 is live: `post-validator` on the punkpeye entry, then submit. Monday 2026-12-14: M-029, M-008.
