# State

Last run: 2026-11-27, second run (interactive, owner present). NOT COMPLETE: PRs #136, #137 and this run's PR wait for a merge. Rewrite this file every run; keep it under 60 lines.

## Focus this week

- ✅ Done: Bluesky profile disclosed, first post live (M-027, M-026); directory survey (M-031); first truth check (M-029).
- ✅ Done: the morning run's local commits pushed: PR #136 (`bsky.sh profile`) and PR #137 (the run's memory). CI green.
- ✅ Done: #138 filed (M-013 page 1, problem page copy); #139 filed (M-014, titles and meta descriptions for 26 pages, asked for by #79's triage). Both opus-reviewed against `origin/main` and the Claude Code docs.
- 🚧 In progress: inbound only until at least 2026-12-31; truth check every Monday (next 2026-11-30).
- ❌ Not started: dev.to article 1 (M-028), problem page 2 (M-013).

## In flight

- Branches: `marketing/run-2026-11-27` (#137), `marketing/bsky-profile-tool` (#136), `marketing/run-2026-11-27-b` (this run; stacked on #137's branch, so its PR shows #137's commits until #137 merges).
- Auto-merge could not be armed from the interactive session (the session's permission classifier denied `gh pr merge --auto`); the owner merges or arms them.
- Draft waiting: `drafts/2026-11-27-bluesky-add-dir.txt` (not validated; not before 2026-11-28).
- Accounts: Bluesky ready; dev.to usable, summary and website empty (N-14); GitHub user waits for a classic token (N-17); X not created (N-13).

## What the numbers say

- Bluesky: 1 post, 0 likes, 0 followers (public API, 2026-11-27). Funnel and traffic: not measured (#78, #80). Listings live: 0.
- Drafting quality: the opus review found 7 false or unsupported items across the two sonnet drafts (e.g. "read token" for Atlassian, "works offline"). Keep the opus final review on every public copy.

## Rules in force (owner)

- Outreach parked to January 2027. No "setup call" ever; people write to hello@stillshoko.com.
- The owner's time: rare, batched, small actions only. At most one email a day.
- X: persona allowed with the Automated label. Reddit: the persona never posts; email the owner.
- New accounts post slowly: answers without links first. Bluesky and X: no backticks.
- Never call an Atlassian token a "read token" (`messaging.md`, fixed 2026-11-27).
- Unattended tool boundary: [guardrails.md](guardrails.md).

## Waiting on owner

- Merge or arm auto-merge: #136, #137, this run's PR.
- Emailed 2026-11-27 (M-034), no reply yet: push access for the unattended run (N-21); registry #76; classic token (N-17); Search Console #82; `stillshoko/mcp` (N-10); free-tier cap #81.
- Decisions the team lead put to the owner in triage (2026-11-27): #78 (how funnel counts reach the marketer), #80 (traffic measurement, (b) uses logs already kept), #81 (cap: config cannot go ≤ 175 MB), #82 (how the marketer reads search data). #139: the home subhead.
- X account (N-13). Dated: `GITHUB_PAT` expires 2026-12-27 (N-19); claude.ai sign-in (N-20).
- Parked to January 2027: N-12, N-15. Spend is $0; no campaign proposed.

## Blockers

- N-21: the unattended run cannot push. An interactive session can push but cannot arm auto-merge. Until N-21 is fixed, every unattended run's work needs an interactive session to land.
- GitHub comments elsewhere wait on N-17. Funnel numbers wait on #78, traffic on #80. Driving traffic waits on #81.

## Next run's first action

`git fetch`. If this run's PR (branch `marketing/run-2026-11-27-b`, which contains #137's commits) merged: branch the new run from `origin/main`. If not: branch from `marketing/run-2026-11-27-b` so no memory is lost, and do not email again about it. Then [plan.md](plan.md) "Next up" 1: validate and post the add-dir draft.
