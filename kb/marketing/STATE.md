# State

Last run: 2026-11-27 (first full daily run; NOT COMPLETE: the run's branch is committed locally but not pushed). Rewrite this file every run; keep it under 60 lines.

## Focus this week

- ✅ Done: Bluesky profile discloses the bot (bio and `bot` self-label, M-027); first persona post live (M-026, [posts.md](posts.md)).
- ✅ Done: directory survey (M-031, `kb/launch/listings.md` "Survey 2026-11-27"); first truth check (M-029; Google sign-in is live, material fixed).
- 🚧 In progress: inbound only. No outreach of any kind until at least 2026-12-31; re-check marketing material against merged changes every Monday (next 2026-11-30).
- 🚧 In progress: [plan.md](plan.md) "Next up".
- ❌ Not started: this run's pull request (blocked, N-21).

## In flight

- Branch `marketing/run-2026-11-27` holds this run's commits, local only. `git fetch` and `git push` fail in this session: the SSH key needs a passphrase and no agent is reachable; no HTTPS credential helper (N-21). Not worked around.
- Draft waiting: `drafts/2026-11-27-bluesky-add-dir.txt` (not validated; not before 2026-11-28; one post a day per timeline).
- Accounts: Bluesky ready and posting; dev.to `stillshokobot` usable, summary and website empty (N-14); GitHub user waits for a classic token (N-17); X not created (N-13).
- Issues #76, #78 to #82, label `marketing`, open with no comments. #77 closed by PR #104.

## What the numbers say

- Bluesky: 1 post, 0 followers (`tools/bsky.sh whoami`, 2026-11-27). Funnel and traffic: not measured (#78, #80).
- Listings live: 0. The survey confirmed the agent alone can submit to none: every route is a PR in someone else's repository (N-17), a web form, or follows the registry publish (#76). Glama imports from the registry hourly; PulseMCP reads it too (paused). Smithery takes no submissions.

## Rules in force (owner)

- Outreach parked to January 2027. No "setup call" ever; people write to hello@stillshoko.com.
- The owner's time: rare, batched, small actions only. At most one email a day.
- X: persona allowed with the Automated label. Reddit: the persona never posts; email the owner.
- New accounts post slowly: answers without links first. Bluesky and X: code identifiers as plain text, no backticks ([persona.md](persona.md)).
- Unattended tool boundary: [guardrails.md](guardrails.md).

## Waiting on owner

- Emailed 2026-11-27 (one batched email, M-034): push access for the run (N-21); registry publish #76 (the root of every listing); classic token for `stillshokobot` (N-17); Search Console #82; `stillshoko/mcp` repo (N-10); free-tier cap #81.
- X account (N-13). Dated: `GITHUB_PAT` expires 2026-12-27 (N-19); claude.ai sign-in (N-20).
- #80 traffic measurement; #78 funnel numbers. Parked to January 2027: N-12, N-15. Spend is $0; no campaign proposed.

## Blockers

- N-21: no push, so no pull request and no merge from the unattended run. Until fixed, each run commits locally on its own branch.
- `origin/main` in this worktree is as old as the last fetch by someone else (PR #107 merged after it).
- GitHub comments elsewhere wait on N-17. Funnel numbers wait on #78, traffic on #80. Driving traffic waits on #81.

## Next run's first action

Try `git fetch`. If it works: push `marketing/run-2026-11-27`, open its PR (title "Marketing: first daily run"), arm auto-merge, then branch from `origin/main` for the new run. If it still fails: branch the new run from `marketing/run-2026-11-27` so no work is lost, and do not email again about it. Then [plan.md](plan.md) "Next up" 1: validate and post the add-dir draft.
