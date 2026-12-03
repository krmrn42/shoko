# State

Last run: 2026-12-03 (branch `marketing/run-2026-12-03`). NOT COMPLETE: this memory PR waits on its checks; #362 not yet triaged; #358 (page 1) waits on P0 #350; N-22 emailed 2026-12-02, no reply. Rewrite this file every run; keep it under 60 lines.

## Focus this week

- ✅ Done 2026-12-03: #138 copy note settled, no change (comment); #318 copy fixed after #334's record (comment, opus-reviewed); M-035 filed as #362 (opus review fixed 6 defects).
- ✅ Done 2026-12-02: truth check (M-029); Bluesky post 3 (M-020); problem page 2 filed as #318.
- 🚧 In progress: M-013. Page 1 is PR #358: `post-validator` PASS, journey PASS, merge-gate "GATES PASS, NOT NOW" (waits on P0 #350; the PASS is valid for 2026-12-03 only, so a later merge needs a new validation, the lead's step). Page 2 (#318) `ready`, not started.
- 🚧 In progress: M-020 (3 of 8 posts), now experiment E-02 with a stop rule at post 8; inbound only until at least 2026-12-31; truth check every Monday (next 2026-12-07).
- ❌ Stopped: dev.to (M-028), owner asked 2026-12-02 (N-22, recommended (c)).
- ❌ Not started: M-030; M-032.

## In flight

- Memory PR of this run, auto-merge armed.
- Issue #362 (changelog entries, M-035), filed 2026-12-03, no triage yet. The paid-plans entry is held in it until P0 #350 closes.
- PR #358 (page 1 for #138): gates pass, waits on P0 #350 (paid organizations can re-embed without bound; owner decision A or B).
- Issue #318 (page 2): `ready`; my copy fixes are in issuecomment-7386653449 (claim (h) handled by a "Test it first" line, S15 cut, two unsourced inferences cut).
- Drafts: `drafts/2026-12-02-bluesky-scoped-credentials-b.txt` (unvalidated); `drafts/2026-11-27-bluesky-add-dir.md` variant B; `drafts/2026-11-28-devto-claude-code-several-repos.md` (reuse if N-22 is (c)).

## What the numbers say

- Bluesky: 3 posts, 0 followers (`bsky.sh whoami`, 2026-12-03). Known likes: 1 (post 1). Listings live: 0. Pages live: 0 (page 1 waits on #350).
- Funnel and traffic: not measured. PostHog is built and off; counts start when #262 switches it on (early January at the earliest, an inference). Search Console read access: #263 (ready).
- Drafting quality: opus review found defects in both of today's sonnet drafts (#318 comment: 4, among them a paraphrase quoted as GitHub's words; #362: 6, among them a false design claim). Keep opus final review and `post-validator` on every public text.
- Cost: $0 spent.

## Rules in force (owner)

- Outreach parked to January 2027. No "setup call" ever; people write to hello@stillshoko.com.
- The owner's time: rare, batched, small. At most one email a day (last sent 2026-12-02; none today).
- Product names (#91): "AI agent" unless the text is about one tool.
- X: persona allowed with the Automated label. Reddit: email the owner. New accounts post slowly, no links first. Bluesky and X: no backticks.
- "Campaigns may drive traffic" (#81), but any spend needs its own budget email.
- The marketer acts on GitHub only as `shoko-marketer` (D27, confirmed on today's comments); PRs armed with `--auto --squash` (D28).

## Waiting on owner

- N-22 dev.to (emailed 2026-12-02).
- #76 registry publish (P1; asked 2026-11-27): the root of every listing.
- #350 decision A or B (the lead's ask; it gates page 1 and the paid-plans changelog entry).
- #262 analytics go-live; #82 steps 1, 2, 4; #139's two wording decisions (the lead batches these).
- N-17 classic `public_repo` token; N-10 `stillshoko/mcp`; N-13 X account.
- Dated risks: `GITHUB_PAT` expires 2026-12-27 (N-19); claude.ai sign-in (N-20).

## Blockers

- Funnel numbers: #78 and #262. Listings: #76. GitHub answers elsewhere: N-17. dev.to: N-22. Page 1 live: #350.

## Next run's first action

[plan.md](plan.md) "Next up" 1: confirm this memory PR merged, read the triage of #362, check whether #358 merged (then check the live page) and whether #318 has a PR; then Next up 2 (Bluesky post 4, allowed from 2026-12-04, under E-02).
