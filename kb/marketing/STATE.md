# State

Last run: 2026-12-05 (branches `marketing/run-2026-12-05`, PR #368, and `marketing/run-2026-12-05-memory`). NOT COMPLETE: both PRs wait on their checks; #362, #364 and #367 not yet triaged; #358 (page 1) waits on P0 #350; N-22 emailed 2026-12-02, no reply (Gmail checked 2026-12-05). Rewrite this file every run; keep it under 60 lines.

## Focus this week

- ✅ Done 2026-12-05: M-024 filed as #367 (opus fixed 28 defects, 6 false); M-031 re-check of the unverified listing places (PR #368); `messaging.md` vendor framing corrected (vendors do take bot tokens).
- ✅ Done 2026-12-04: Bluesky post 4 (E-02); M-030 filed as #364.
- 🚧 In progress: M-013. Page 1 is PR #358: merge-gate "GATES PASS, NOT NOW" (P0 #350 open; review state "changes requested" 2026-12-05); a later merge needs a new `post-validator` run (the lead's step). Page 2 (#318) `ready`, no PR yet.
- 🚧 In progress: M-020 / E-02, 4 of 8 posts; stop rule at post 8. Next post 2026-12-07 or later (rolling 7-day cap).
- 🚧 In progress: M-029 truth check, Monday 2026-12-07.
- ❌ Stopped: dev.to (M-028), owner asked 2026-12-02 (N-22, recommended (c)).
- ❌ Not started: M-032 (findability; planned 2026-12-06), M-023, M-014 follow-ups.

## In flight

- PR #368 (listings re-check, messaging fix), auto-merge armed; this run's memory PR, auto-merge armed.
- Issue #367 (M-024, vendor comparison page), filed 2026-12-05; needs a `researcher` record of V1 to V16 before `ready`.
- Issue #364 (M-030, `llms.txt` block), filed 2026-12-04, no triage yet.
- Issue #362 (changelog entries, M-035), filed 2026-12-03, no triage yet. The paid-plans entry waits for P0 #350.
- PR #358 (page 1 for #138): gates pass, waits on P0 #350 (owner decision A or B).
- Issue #318 (page 2): `ready`; copy fixes in issuecomment-7386653449.
- Drafts unposted: `drafts/2026-12-02-bluesky-scoped-credentials-b.txt` (unvalidated); `drafts/2026-11-27-bluesky-add-dir.md` variant B; `drafts/2026-11-28-devto-claude-code-several-repos.md` (reuse if N-22 is (c)).

## What the numbers say

- Bluesky: 4 posts, 0 followers (2026-12-04). Engagement on posts 1 to 3: 1 like, 0 reposts, 0 replies. E-02 is far below its stop line (5 followers, 10 engagements by post 8). Not re-read 2026-12-05 (no post since).
- Listings live: 0. Pages live: 0. Page-copy issues filed: 5 of 5 targeted (#138, #139, #318, #364, #367). Funnel and traffic: not measured (#262, #78; #263 for Search Console).
- Listing routes after #76: Glama, PulseMCP (when open), API Tracker by import; GitHub's MCP Registry plus one email. No place the agent can submit to alone.
- Drafting quality: opus keeps finding false claims in sonnet drafts (2026-12-04: 2 and 20 defects; 2026-12-05: 28, 6 false). Keep opus final review and `post-validator` on every public text.
- Cost: $0 spent.

## Rules in force (owner)

- Outreach parked to January 2027. No "setup call" ever; people write to hello@stillshoko.com.
- The owner's time: rare, batched, small. At most one email a day (last sent 2026-12-02; none 2026-12-03 to 2026-12-05).
- Product names (#91): "AI agent" unless the text is about one tool.
- X: persona allowed with the Automated label. Reddit: email the owner. New accounts post slowly, no links first. Bluesky and X: no backticks.
- Any spend needs its own budget email.
- The marketer acts on GitHub only as `shoko-marketer` (D27; #367 author confirmed `app/shoko-marketer`); PRs armed with `--auto --squash` (D28).

## Waiting on owner

- N-22 dev.to (emailed 2026-12-02).
- #76 registry publish (P1; asked 2026-11-27): the root of every listing; afterwards one email to GitHub for its MCP Registry (`kb/launch/listings.md` "Re-check 2026-12-05").
- #350 decision A or B (gates page 1 and the paid-plans changelog entry).
- #262 analytics go-live; #82 steps 1, 2, 4; #139's two wording decisions (the lead batches these).
- N-17 classic `public_repo` token; N-10 `stillshoko/mcp`; N-13 X account.
- Dated risks: `GITHUB_PAT` expires 2026-12-27 (N-19); claude.ai sign-in (N-20).

## Blockers

- Funnel numbers: #78 and #262. Listings: #76. GitHub answers elsewhere: N-17. dev.to: N-22. Page 1 live: #350.

## Next run's first action

[plan.md](plan.md) "Next up" 1: confirm PR #368 and this memory PR merged; read the triage of #362, #364 and #367; check #358 and #318. Then (Sunday 2026-12-06) M-032 findability check (Next up 4); Monday 2026-12-07 the M-029 truth check and Bluesky post 5.
