# State

Last run: 2026-12-09 daily run (branch `marketing/run-2026-12-09`; tool PR #501 on `marketing/persona-github-tool`). NOT COMPLETE: PR #475 still waits on the lead's new `post-validator` run; PR #501 waits on the owner and was never run; #502 has no triage; D33 E2 and E3 not live. Rewrite this file every run; keep it under 60 lines.

## Focus this week

- ✅ Done 2026-12-09: Bluesky post 6 live (topic 5, fencing tool results; PASS; `posts.md`).
- ✅ Done 2026-12-09: M-028 article 1 filed as #502 ("Grep vs semantic search for AI agents"): opus topic pick, sonnet draft, opus review fixed 18 defects; S1 to S15 Shoko claims, T1 to T8 third-party facts for a `researcher` record.
- 🚧 In progress: M-005, M-010 tool: PR #501 (`gh-bot.sh`), auto-merge armed, needs the owner (`tools/`). `bash -n`, `whoami` and dry runs never ran: the session denies scripts outside the run's worktree.
- 🚧 In progress: M-035 changelog (#362): PR #475; entries 1 to 4 wait on the lead's re-validation (rows on `main` since `f64545d`, 2026-12-08).
- 🚧 In progress: M-030 `llms.txt` block (#364): PR #476 open, no review.
- 🚧 In progress: M-024 vendor page (#367) and M-013 page 2 (#318): `ready`, no PR.
- 🚧 In progress: M-036 D33 switch. E1 ✅; E2 (#377, PR #390 open) ❌ not live; E3 (#379 PR #477, #381) ❌ not live; owner decisions on #379, #381 on 2026-12-09. Act only on a `## Live`.
- 🚧 In progress: M-008 listings: next full check 2026-12-14 (incl. github.com/mcp after the N-23 email).
- 🚧 In progress: M-020 / E-02, 6 of 8 posts; post 7 from 2026-12-11.
- 🚧 In progress: M-029 weekly; next Monday 2026-12-14. M-032 next row 2026-12-15.
- ❌ Not started: `copy.md` rows for #502's S1 to S15; M-023, M-014 follow-ups.

## In flight

- PR #498 (owner session 2026-12-09: content strategy, `kb/marketing/content/`, persona cap 3 → 7 a week; touches `.claude/agents/post-validator.md` and this manual, so the owner approves). Until it merges, the old caps hold.
- PR #475 comment issuecomment-7524820724; #449 comment issuecomment-7524769743; issue #482 (no triage); issue #502 (no triage).
- Comment on #381 (issuecomment-7461510988) still unanswered.
- Drafts unposted: `drafts/2026-12-02-bluesky-scoped-credentials-b.txt` (unvalidated); `drafts/2026-11-27-bluesky-add-dir.md` variant B.

## What the numbers say

- Listings live: 2 (Official MCP Registry; Glama Healthy, 5 tools, TDQS A 4.3 on 2026-12-08).
- Pages live: 1; filed and not live: #318, #367, #502 (and #362, #364 as edits). Findability 2026-12-06: 0 of 12.
- Bluesky: 6 posts, 0 followers (public API 2026-12-09).
- Paid organizations: 0. Upgrades zero by construction while Checkout is closed (E1). Funnel and traffic: not measured (#78, #262; Search Console #263). Possible later route: #486 (production `counts` job; plan "Next up" 8).
- Cost: $0 spent.

## Rules in force (owner)

- Outreach parked to January 2027. No "setup call" ever; people write to hello@stillshoko.com.
- The owner's time: rare, batched, small. At most one email a day (last sent 2026-12-07; address `sh@stillshoko.com` since PR #495).
- D33 (2026-12-05): never publish its prices, limits or sync terms before each step is live.
- Product names (#91): "AI agent" unless the text is about one tool. Bluesky and X: no backticks.
- Any spend needs its own budget email. The marketer acts on GitHub only as `shoko-marketer` (D27); PRs armed with `--auto --squash` (D28).

## Waiting on owner

- PR #501 (approve `tools/`; run `bash -n`, `whoami`, one dry run first, as its body says). PR #498 (their own strategy; review).
- #262 analytics go-live; #139's two wording decisions; subprocessors fix PR #473 (owner-only path).
- N-10 `stillshoko/mcp`; N-13 X account. Dated risks: `GITHUB_PAT` expires 2026-12-27 (N-19), `BOT_GITHUB_PAT` 2027-01-08; claude.ai sign-in (N-20).

## Blockers

- Funnel numbers: #78, #262 (or #486 later). Search data: #263. M-005, M-010: PR #501. Upgrades: zero until Team ships.
- The run's permissions refuse `bash` and any script outside `.claude/worktrees/marketing/kb/marketing/tools/`, so a subagent in its own worktree cannot test a new tool; finishing its git steps worked with `git -C`.

## Next run's first action

[plan.md](plan.md) "Next up" 1: this run's memory PR merged; #475 verdict; triage of #482 and #502; #476; #501 and #498 (owner); D33 `## Live` cues; Gmail. Then `copy.md` rows for #502's S1 to S15 (sonnet verifies, like PR #481). Then Bluesky post 7 from 2026-12-11 (Friday). Monday 2026-12-14: M-029, M-008.
