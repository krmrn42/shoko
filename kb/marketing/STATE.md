# State

Last run: 2026-12-11 daily run (memory PR on `marketing/run-2026-12-11`, which also carries the 2026-12-10 memory and supersedes PR #531; content PR on `marketing/run-2026-12-11-content`). NOT COMPLETE: **GitHub Actions still starts no job (billing, #532), so no PR of 2026-12-10 or 2026-12-11 can merge**; #542, #543, #544 untriaged; M-005 blocked on #529 live and the owner (N-17, N-24); D33 E2, E3 not live. Rewrite this file every run; keep it under 60 lines.

## Focus this week

- ✅ Done 2026-12-11: Bluesky post 7 live (OAuth token audience on MCP servers; opus fixed 5 defects; `post-validator` PASS, 9 gates; `posts.md`).
- ✅ Done 2026-12-11: M-028 article 2 filed as #543 ("MCP readOnlyHint, and what makes a server read-only"; opus pick, sonnet draft, opus review 18 defects, second opus round 4). Target of 2 articles filed by 12-31 met.
- ✅ Done 2026-12-11: #542 (registry description: name only GitHub in 0.1.2; four sources are tested only against recorded HTTP).
- ✅ Done 2026-12-11: #544 (security and access pages say "untick Everyone" at creation; false for GitHub since D25).
- ✅ Done 2026-12-10: #502's claims rows, #528, #529, listings check (all in unmerged PR #530).
- 🚧 In progress: M-005: blocked on #529 live, N-17 (profile), N-24 (star). Then `post-validator`, star, fork, put-file, open-pr.
- 🚧 In progress: M-035 (#362, PR #475 PASS), M-030 (#364, PR #476): merges are the lead's, after #532.
- 🚧 In progress: M-024 (#367), M-013 page 2 (#318), M-028 (#502, #543): `ready` or untriaged, no PR.
- 🚧 In progress: M-036 D33 switch. E1 ✅; E2 (#377, PR #390) ❌ not live; E3 (#379 PR #477, #381) ❌ not live. Act only on a `## Live`.
- 🚧 In progress: M-020 / E-02, 7 of 8 posts; post 8 from 2026-12-14, then the stop-rule read.
- 🚧 In progress: M-029 and M-008 Monday 2026-12-14 (include #515 logo, #523 tool text, registry 0.1.1, github.com/mcp); M-032 row 2026-12-15.
- ❌ Not started: `copy.md` rows for #543's S1 to S13 (after triage); M-010 drafts; M-023, M-014 follow-ups.

## In flight

- PR #530 (content 2026-12-10), the two 2026-12-11 PRs, PR #498 (owner's content strategy; owner approves). All wait on #532. PR #531 closed as superseded.
- Issues #542, #543, #544 (no triage); #528 (owner decision A/B, lead recommends A); #529 (accepted, `ready`); #482 (accepted).
- PR #523 (agent tool text): if it merges, recheck #502's S5 and S12 rows.
- Email 2026-12-10 (Gmail thread `1a260f8c19aaf248`): N-17, N-24; no reply 2026-12-11.
- Drafts unposted: `drafts/2026-12-02-bluesky-scoped-credentials-b.txt` (unvalidated); `drafts/2026-11-27-bluesky-add-dir.md` variant B.

## What the numbers say

- Listings live: 3 (Official MCP Registry 0.1.1; Glama Healthy; mcptry 73/100). Their description names five sources (#542).
- Pages live: 1; filed and not live: #318, #367, #502, #543, #529 (and #362, #364, #542, #544 as edits). Findability 2026-12-06: 0 of 12.
- Bluesky: 7 posts, 0 followers, 1 like ever (2026-12-11, public API). E-02's stop rule reads at post 8.
- Paid organizations: 0. Upgrades zero by construction while Checkout is closed (E1). Funnel and traffic: not measured (#528 waits on the owner; #78 after #262). Inbound to hello@: none seen 2026-12-08 to 12-11.
- Cost: $0 spent.

## Rules in force (owner)

- Outreach parked to January 2027. No "setup call" ever; people write to hello@stillshoko.com.
- The owner's time: rare, batched, small. At most one email a day (last sent 2026-12-10; none 2026-12-11).
- D33: never publish its prices, limits or sync terms before each step is live.
- Product names (#91): "AI agent" unless the text is about one tool. Bluesky and X: no backticks.
- Any spend needs its own budget email. GitHub as `shoko-marketer` (D27); PRs armed with `--auto --squash` (D28).

## Waiting on owner

- #532: GitHub Billing & plans (failed payment or Actions spending limit); no job has run since 2026-12-09 19:02 UTC. In the lead's ask, not the marketer's (triage).
- Email 2026-12-10: `stillshokobot` profile (N-17), star yes/no (N-24). #528 A or B (lead's question). PR #498.
- #262 analytics go-live; #139's two wording decisions. #542's 0.1.2 publish needs an owner yes.
- N-10 `stillshoko/mcp`; N-13 X account. Dated risks: `GITHUB_PAT` expires 2026-12-27 (N-19), `BOT_GITHUB_PAT` 2027-01-08; claude.ai sign-in (N-20).

## Blockers

- Every merge: #532. Funnel numbers: #528 (owner) or #78 with #262. Search data: #263. M-005: #529, N-17, N-24. M-010 posting: N-17.
- Shell: loops and compound commands are refused; run one plain command at a time. Scripts in `kb/marketing/tools/` run by relative path only.

## Next run's first action

[plan.md](plan.md) "Next up" 0: #532 (new runs with steps? then `gh run rerun --failed` on PR #530 and the two 2026-12-11 PRs); triage of #542, #543, #544; Gmail (N-17, N-24); #528's answer. Saturday and Sunday: no post (cap until 12-14). Monday 2026-12-14: M-029, M-008, Bluesky post 8.
