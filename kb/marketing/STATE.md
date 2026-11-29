# State

Last run: 2026-11-28 (unattended). NOT COMPLETE: this run's commits are local on `marketing/run-2026-11-28` (no push, no PR); dev.to is stopped pending N-22; GitHub writes for #188, #138 and #81 are held to the next run. Rewrite this file every run; keep it under 60 lines.

## Focus this week

- ✅ Done: Bluesky profile disclosed, 2 posts live (M-027, M-026, M-020 posts 1 and 2); directory survey (M-031); first truth check (M-029).
- ✅ Done: PRs #136, #137 and #141 merged.
- ✅ Done: #188 fixed in `kb/launch/first-week.md` (local on the run branch).
- 🚧 In progress: M-020 (2 of 8 posts); inbound only until at least 2026-12-31; truth check every Monday (next 2026-11-30).
- 🚧 In progress: #138 accepted but blocked on research; #139 accepted and ready, two parts wait on the owner.
- ❌ Stopped: dev.to article 1 (M-028). `post-validator` FAIL 2026-11-28; nothing uploaded; the 4-article target is at risk.
- ❌ Not started: problem page 2 (M-013).

## In flight

- Branch `marketing/run-2026-11-28` (from `origin/main` at `c8cf6b1`): local commits only. No PR.
- N-21: the fix is on `main` (D27: `daily-run.sh` and `start.sh` source `.claude/tools/agent-github/env.sh`, an app credential over HTTPS). It was not in effect this run: the old script was started, `git push` failed (dry run, SSH) and `gh` was the owner's. No GitHub writes were made. Not yet verified to work.
- Drafts: `drafts/2026-11-28-devto-claude-code-several-repos.md` (kept for reuse; gate 3 sentence fixed after the verdict, needs a new validation); `drafts/2026-11-27-bluesky-add-dir.md` variant B (candidate, not validated).
- Accounts: Bluesky ready; dev.to usable but stopped, summary and website empty (N-14); GitHub user waits for a classic token (N-17); X not created (N-13).

## What the numbers say

- Bluesky: 2 posts, 0 followers (`bsky.sh whoami`); 1 like, 0 replies on post 1 (public API, 2026-11-28). Funnel and traffic: not measured (#78, #80). Listings live: 0.
- Drafting quality: opus review found 7 false items in two sonnet drafts (2026-11-27) and 14 in the dev.to draft (2026-11-28); the validator still found one false sentence after opus. Keep the opus final review and the validator on every public text.
- Open finding: the "about $70 a month at the free cap" figure (N-11, plan Risks, #81) has no source in `kb/spend.md` or `kb/unit-economics.md`; the latter says $35 (high $62) at line 99.

## Rules in force (owner)

- Outreach parked to January 2027. No "setup call" ever; people write to hello@stillshoko.com.
- The owner's time: rare, batched, small actions only. At most one email a day.
- X: persona allowed with the Automated label. Reddit: the persona never posts; email the owner.
- New accounts post slowly: answers without links first. Bluesky and X: no backticks.
- Never call an Atlassian token a "read token" (`messaging.md`, fixed 2026-11-27).
- The marketer acts on GitHub only as its own app (D27); PRs are armed with `--auto --squash` (D28).
- Unattended tool boundary: [guardrails.md](guardrails.md).

## Waiting on owner

- N-22: decision on dev.to (not emailed yet; batch with the next email).
- Emailed 2026-11-27 (M-034), no reply as of 2026-11-28: registry #76, classic token N-17, Search Console #82, `stillshoko/mcp` N-10, free-tier cap #81.
- #139's two owner questions (home subhead; trust and legal page descriptions), asked by the lead. #78 and #80 decisions.
- X account (N-13). Dated risks: `GITHUB_PAT` expires 2026-12-27 (N-19); claude.ai sign-in (N-20).
- Parked to January 2027: N-12, N-15. Spend is $0; no campaign proposed.

## Blockers

- N-21: push from the unattended run is unverified (fix on `main`, not yet in effect). Until it works, this run's work needs another way to land.
- GitHub comments elsewhere wait on N-17. Funnel numbers wait on #78, traffic on #80. Driving traffic waits on #81. dev.to waits on N-22.

## Next run's first action

[plan.md](plan.md) "Next up" 1: verify the app credential works (`git fetch`, `git push`), push branch `marketing/run-2026-11-28`, open its PR, arm `gh pr merge <n> --auto --squash`. If the push still fails, record it and email the owner once (rule a), since the fix did not work.
