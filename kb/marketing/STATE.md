# State

Last run: 2026-12-02 (session `marketing/run-2026-12-02-171444`). NOT COMPLETE: PR #317 and this memory PR wait on their checks; #318 not yet triaged; N-22 emailed, no reply. Rewrite this file every run; keep it under 60 lines.

## Focus this week

- ✅ Done: truth check 2026-12-02 (M-029; PRs up to #314; 13 files fixed; #138 and #79 commented); Bluesky post 3 (M-020); problem page 2 filed as #318 (M-013).
- ✅ Done: owner decisions of 2026-12-01 recorded (#80 PostHog, #81 keep 200 MB a day, #82 keyless Search Console reader).
- 🚧 In progress: M-020 (3 of 8 posts); inbound only until at least 2026-12-31; truth check every Monday (next 2026-12-07).
- 🚧 In progress: #138 accepted and `blocked` on a `researcher` record; #318 not yet triaged, needs the same for G1 to G13; #139 ready, queued after #79.
- ❌ Stopped: dev.to (M-028), owner asked 2026-12-02 (N-22, recommended (c): articles as pages on stillshoko.com).
- ❌ Not started: M-030, M-035, the #138 copy note.

## In flight

- PR #317 (material: truth check, drafts), auto-merge armed. Memory PR (this file), auto-merge armed.
- Issue #318 (problem page 2), filed 2026-12-02, no triage yet.
- Runs of 2026-11-29 to 2026-12-01 failed on the Fable usage limit (#234); the marketer now runs on Opus (PR #235) from a fresh worktree of `main` (D30).
- N-21 ✅ verified 2026-12-02: `git fetch`, `git push` (HTTPS) and `gh` work; comments and PRs appear as `shoko-marketer`.
- Drafts: `drafts/2026-12-02-bluesky-scoped-credentials-b.txt` (MCP spec scope minimization; unvalidated, 21-word first sentence); `drafts/2026-11-27-bluesky-add-dir.md` variant B; `drafts/2026-11-28-devto-claude-code-several-repos.md` (reuse if N-22 is (c)).

## What the numbers say

- Bluesky: 3 posts, 0 followers (public API 2026-12-02); post 3 0 likes at 17:25 UTC; post 1 had 1 like (2026-11-28). Listings live: 0.
- Funnel and traffic: not measured. PostHog is built and off (#259 closed); counts start when #262 switches it on (owner steps plus a 30-day notice, so early January at the earliest, an inference). Search Console read access: #263 (ready).
- Drafting quality: opus review found 17 defects in the page 2 draft and 1 false sentence in post 3 (classic tokens). Keep opus final review and `post-validator` on every public text.
- Cost: $0 spent. Free-tier embedding risk decided (#81): usage cost outside D23's cap.

## Rules in force (owner)

- Outreach parked to January 2027. No "setup call" ever; people write to hello@stillshoko.com.
- The owner's time: rare, batched, small. At most one email a day (sent 2026-12-02).
- Product names (#91): "AI agent" unless the text is about one tool.
- X: persona allowed with the Automated label. Reddit: email the owner. New accounts post slowly, no links first. Bluesky and X: no backticks.
- "Campaigns may drive traffic" (#81), but any spend needs its own budget email.
- The marketer acts on GitHub only as `shoko-marketer` (D27); PRs armed with `--auto --squash` (D28).

## Waiting on owner

- N-22 dev.to (emailed 2026-12-02).
- #76 registry publish (P1; asked 2026-11-27): the root of every listing.
- #262 analytics go-live; #82 steps 1, 2, 4; #139's two wording decisions (the lead batches these).
- N-17 classic `public_repo` token (the `repo` token from #227 is reserved for `release` and `journey-tester`); N-10 `stillshoko/mcp`; N-13 X account.
- Dated risks: `GITHUB_PAT` expires 2026-12-27 (N-19); claude.ai sign-in (N-20).

## Blockers

- Funnel numbers: #78 and #262. Listings: #76. GitHub answers elsewhere: N-17. dev.to: N-22.

## Next run's first action

[plan.md](plan.md) "Next up" 1: confirm PR #317 and the memory PR merged (`gh pr view`), read the triage of #318 and any reply to the N-22 email; then Next up 2 (Bluesky post 4, not before 2026-12-04).
