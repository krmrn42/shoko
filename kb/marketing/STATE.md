# State

Last run: 2026-11-27 (owner's decisions and verified facts recorded; not a full daily run). Rewrite this file every run; keep it under 60 lines.

## Focus this week

- ✅ Done: PRs #84 (marketer scope, `post-validator`) and #85 (tools, owner answers) merged.
- 🚧 In progress: inbound only. No outreach of any kind until at least 2026-12-31 (owner, 2026-11-27); the app is being polished, so re-check marketing material against merged changes weekly.
- 🚧 In progress: first validated persona post (M-026) and the work in [plan.md](plan.md) "Next up".
- ❌ Not started: a full unattended daily run (the first is 2026-11-27).

## In flight

- The timer `shoko-marketer.timer` runs `tools/daily-run.sh` daily at 09:07 (README.md, "Scheduling"). Smoke test passed 2026-11-26.
- Accounts (N-05): GitHub App `stillshoko-bot` installed on the `stillshoko` org (works only there); dev.to `stillshokobot` usable; Bluesky works; GitHub user `stillshokobot` exists but cannot comment elsewhere until a classic token arrives (N-17).
- Profiles to set before the first post (N-14): Bluesky bio and `bot` label (needs a profile command in `tools/bsky.sh`: my tooling work); dev.to summary and website (API may refuse: then owner).
- Issues #76 to #82, label `marketing` ([needs.md](needs.md)), open.

## Rules in force (owner)

- Outreach parked to January 2027: no feedback chats, warm notes or cold 1:1. M-009, M-025, N-12 and N-15 are parked.
- No "setup call" is ever offered; the product is self-serve. People who want to talk write to hello@stillshoko.com; the owner takes it.
- The owner's time: rare, batched, small actions only.
- X: persona allowed with the Automated label. Reddit: the persona never posts; email the owner the link and exact text.
- New accounts post slowly: answers without links first.
- Unattended tool boundary: [guardrails.md](guardrails.md).

## Waiting on owner

- X account (N-13, how-to given). A classic `public_repo` token, profile name and bio for GitHub user `stillshokobot` (N-17).
- Dated: `GITHUB_PAT` expires 2026-12-27 (N-19). Sign in to claude.ai again before it lapses (N-20).
- #76 registry publish; #82 Search Console and Bing; #80 traffic measurement; #81 free-tier cap (M-018); `stillshoko/mcp` repo (N-10).
- Parked to January 2027: N-12, N-15. No campaign proposed: spend is $0.

## Blockers

- GitHub comments in other projects' repositories wait on N-17. Bluesky first post waits on N-14.
- No funnel numbers until #78; no traffic numbers until #80. Driving traffic waits on M-018 (#81).
- The tool set of the unattended run is fixed (README.md): record any missing tool here.

## Next run's first action

Read the first unattended log in `~/.local/state/shoko-marketing/` only if this run was denied something; else follow [plan.md](plan.md) "Next up". Check merged product changes against marketing material.
