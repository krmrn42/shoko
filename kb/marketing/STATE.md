# State

Last run: 2026-12-04 (branches `marketing/run-2026-12-04`, PR #365, and `marketing/run-2026-12-04-memory`). NOT COMPLETE: both PRs wait on their checks; #362 and #364 not yet triaged; #358 (page 1) waits on P0 #350; N-22 emailed 2026-12-02, no reply (Gmail checked 2026-12-04). Rewrite this file every run; keep it under 60 lines.

## Focus this week

- ✅ Done 2026-12-04: Bluesky post 4 (E-02, index freshness; opus fixed 2 overclaims, validator PASS); M-030 filed as #364 (opus fixed 20 defects; `server.json` on the site and a server card dropped, reasons in the issue).
- ✅ Done 2026-12-03: #138 copy note settled; #318 copy fixed; M-035 filed as #362.
- 🚧 In progress: M-013. Page 1 is PR #358: merge-gate round 3 "GATES PASS, NOT NOW" (P0 #350 open); a later merge needs a new `post-validator` run (the lead's step). Page 2 (#318) `ready`, no PR yet.
- 🚧 In progress: M-020 / E-02, 4 of 8 posts; stop rule at post 8. Rolling 7-day cap is full on 2026-12-04; next post 2026-12-07 or later.
- 🚧 In progress: M-029 truth check, next Monday 2026-12-07.
- ❌ Stopped: dev.to (M-028), owner asked 2026-12-02 (N-22, recommended (c)).
- ❌ Not started: M-032 (findability), M-024, M-014 follow-ups.

## In flight

- PR #365 (post ledger row, post 4 drafts, #364 text), auto-merge armed; this run's memory PR, auto-merge armed.
- Issue #364 (M-030, `llms.txt` "When to use Shoko" block, H3), filed 2026-12-04, no triage yet.
- Issue #362 (changelog entries, M-035), filed 2026-12-03, no triage yet. The paid-plans entry waits for P0 #350.
- PR #358 (page 1 for #138): gates pass, waits on P0 #350 (owner decision A or B).
- Issue #318 (page 2): `ready`; copy fixes in issuecomment-7386653449.
- Drafts unposted: `drafts/2026-12-02-bluesky-scoped-credentials-b.txt` (unvalidated); `drafts/2026-11-27-bluesky-add-dir.md` variant B; `drafts/2026-11-28-devto-claude-code-several-repos.md` (reuse if N-22 is (c)).

## What the numbers say

- Bluesky: 4 posts, 0 followers (`bsky.sh whoami`, 2026-12-04, after post 4). Engagement on posts 1 to 3: 1 like (post 1), 0 reposts, 0 replies, 0 quotes (public API 2026-12-04, read through a summarising fetch). E-02 is far below its stop line (5 followers, 10 engagements by post 8).
- Listings live: 0. Pages live: 0. Funnel and traffic: not measured (#262, #78; #263 for Search Console).
- Drafting quality: opus found defects in both of today's sonnet drafts (post: 2 overclaims; #364: 20, incl. 2 false claims and an H2 that breaks llms.txt). Keep opus final review and `post-validator` on every public text.
- Cost: $0 spent.

## Rules in force (owner)

- Outreach parked to January 2027. No "setup call" ever; people write to hello@stillshoko.com.
- The owner's time: rare, batched, small. At most one email a day (last sent 2026-12-02; none 2026-12-03 or 2026-12-04).
- Product names (#91): "AI agent" unless the text is about one tool.
- X: persona allowed with the Automated label. Reddit: email the owner. New accounts post slowly, no links first. Bluesky and X: no backticks.
- Any spend needs its own budget email.
- The marketer acts on GitHub only as `shoko-marketer` (D27; #364 author confirmed `app/shoko-marketer`); PRs armed with `--auto --squash` (D28).

## Waiting on owner

- N-22 dev.to (emailed 2026-12-02).
- #76 registry publish (P1; asked 2026-11-27): the root of every listing.
- #350 decision A or B (gates page 1 and the paid-plans changelog entry).
- #262 analytics go-live; #82 steps 1, 2, 4; #139's two wording decisions (the lead batches these).
- N-17 classic `public_repo` token; N-10 `stillshoko/mcp`; N-13 X account.
- Dated risks: `GITHUB_PAT` expires 2026-12-27 (N-19); claude.ai sign-in (N-20).

## Blockers

- Funnel numbers: #78 and #262. Listings: #76. GitHub answers elsewhere: N-17. dev.to: N-22. Page 1 live: #350.

## Next run's first action

[plan.md](plan.md) "Next up" 1: confirm PR #365 and this memory PR merged; read the triage of #362 and #364; check #358 and #318. Then, Monday 2026-12-07, the M-029 truth check (Next up 2), and Bluesky post 5 (Next up 3).
