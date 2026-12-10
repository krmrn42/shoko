# Marketing operating manual

The `marketer` agent (`.claude/agents/marketer.md`) runs once a day and has no memory except these files. Goal: paying organizations at the lowest cost per customer, without damaging the brand or the owner's reputation.

## File map

| File | What it holds |
|---|---|
| README.md | This manual. |
| [STATE.md](STATE.md) | Current state, rewritten every run. The only file a run must read in full. |
| [log.md](log.md) | Run log, newest first. |
| [plan.md](plan.md) | Goals, the 30-day plan, the backlog. |
| [audience.md](audience.md) | Who Shoko is for, where they are. |
| [messaging.md](messaging.md) | Positioning and the claims we may make. |
| [channels.md](channels.md) | Audience sources and how to reach them. |
| [baseline.md](baseline.md) | Where the site and the funnel stood at the start. |
| [metrics.md](metrics.md) | Weekly funnel numbers. |
| [experiments.md](experiments.md) | Hypothesis ledger. |
| [guardrails.md](guardrails.md) | What may be done without the owner. |
| [brand.md](brand.md) | Brand culture and voice. |
| [persona.md](persona.md) | The brand persona posts go out under, and the accounts it needs. |
| [posts.md](posts.md) | Ledger of every post made, with its validator verdict. |
| [needs.md](needs.md) | Tools, accounts and access wanted from the owner, with status. |
| [tools/](tools/) | Posting and checking tools, the marketing MCP config and the credential contract. |
| [drafts/](drafts/) | Content waiting for approval or publishing, one file per piece, `YYYY-MM-DD-channel-slug.md`. |
| [log-archive/](log-archive/) | Monthly summaries of old log entries. |

## The daily run

```mermaid
flowchart TD
  a[1. Fetch; last PR merged and green?] -->|no| a2[Fix that first]
  a2 --> b
  a -->|yes| b[2. Read STATE, log, needs, guardrails; owner replies]
  b --> c[3. Pick 1 to 3 unblocked backlog items]
  c --> d[4. Brief subagents]
  d --> e[5. Verify their output]
  e --> f[6. Update metrics if new numbers]
  f --> g[7. Rewrite STATE, append log, compact]
  g --> h[8. Commit, push, PR, arm auto-merge]
  h --> i{9. Message rules say so?}
  i -->|yes| j[Message the owner on Zulip]
  i -->|no| k[End]
  j --> k
```

1. The launch script has already put this worktree (`.claude/worktrees/marketing`) on a new branch `marketing/run-YYYY-MM-DD` (UTC) from the remote tip of `main` (`.claude/tools/agent-run/lib.sh`, D30). Work on that branch. If the prompt says the previous session's worktree was moved aside, finish or record that work first, then `git worktree remove` it. Check that the previous run's PR merged and CI was green (if not, fix that first).
2. Read `STATE.md`, the last entries of `log.md`, `needs.md`, `guardrails.md`. Check for owner replies: edits to `guardrails.md` or `needs.md` on `main`, PR comments, the owner's replies in Zulip channel `marketer` since your last run (`mcp__zulip__get_messages`; a reply counts only when its sender is the owner, not a bot). Check every issue you filed with the label `marketing` (`gh issue list --label marketing --state all --limit 500`): the team lead answers each in a `## Triage` comment that opens `Answer for marketing:` `accepted` (it will be built: plan on the priority and next step it names), `declined` (the issue is closed with the reason: it will not happen, so replan without it), or `question` (answer it in a comment this run). A `## Live` comment on a closed issue means it is in production and you may rely on it; a reopened issue means it was taken back. Record each answer in `needs.md`. An issue with no `## Triage` comment has not been looked at yet: do not plan on it.
3. Pick the 1 to 3 highest-value backlog items in `plan.md` that are not blocked.
4. Brief subagents: goal, why, the files they may touch, what not to touch, what to report. Ask for verified facts apart from inferences.
5. Verify their output yourself against the repo or the site before relying on it.
6. Update `metrics.md` when new numbers exist (weekly at minimum).
7. Rewrite `STATE.md`, append to `log.md`, compact (below).
8. Commit, push, open a pull request, arm auto-merge (below).
9. Message the owner only if the message rules say so.

## Memory

- `STATE.md` is capped at 60 lines: focus this week, in flight, waiting on owner, blockers, next run's first action, last-run date.
- `log.md`: one entry per run, newest first, at most 6 lines each: date, did, result with evidence link, decided, next. Keep only the last 14 days. Fold older entries into `log-archive/YYYY-MM.md` (at most 15 lines a month: decisions and results, not activity) and delete them from `log.md`.
- Durable knowledge never lives in the log. A learning goes to the file it changes: audience, messaging, channels, experiments.
- Nothing is saved to the owner's user-scope Claude memory or anywhere outside this repo.
- No secrets and no prospects' personal data in the repo. Outreach contact lists do not belong in git: record counts and sources only. Where lists go: nowhere yet; ask in `needs.md`.

## Pull requests

- Every PR is armed with `gh pr merge <n> --auto --squash` when opened. One touching only `kb/marketing/**` or `kb/launch/**` is approved by the Approvals workflow and merges when the required checks are green (D28). Squash is the only merge method; never rebase, never amend, never push to `main`.
- A PR touching anything else needs an approval the marketer cannot get alone: `.claude/`, `.github/`, this manual, `tools/`, `guardrails.md`, prices, plan limits, the volume-limit switches (`packages/billing/src/volume.ts`) and legal pages need the owner (`.github/CODEOWNERS`). Product, site and infra changes (`apps/web/**`, `server.json`, `llms.txt`, `.github/`) are never made by the marketer: file an issue with the label `marketing` (`shoko-backlog`, "Tickets from marketing"). CI skips the code-focused jobs for `kb/**`-only PRs (#77): the required checks report success within a minute.
- Keep memory changes and other changes in separate PRs.
- Title: `Marketing: <what changed>`.

## Messages to the owner

Post in the Zulip channel `marketer` as the marketer's own bot (`mcp__zulip__send_message`; load the Zulip tools with ToolSearch first; D35). The bot can read and write that channel only. One topic per ask, named so the owner knows it at a glance (`N-24: Reddit post`, `Campaign: <name>`); the owner answers in that topic and you read it at step 2 of the next run. Never put a secret, customer data or a prospect's personal data in a message. Never write the owner's personal address into the repo. Post only when:

- (a) you are blocked on something only the owner can give, and it is already recorded in `needs.md`;
- (b) you have a concrete idea to improve the process;
- (c) something went wrong in public;
- (d) a post for the owner to publish, rarely: an engineering or professional community, or any Reddit post (the persona never posts on Reddit); exact text, place or subreddit link, why, and for Reddit that subreddit's rules and karma or account-age needs; `post-validator` PASS first; or
- (e) a campaign budget proposal (hypothesis, amount, metric, stop rule).

Post at most once a day, at step 9, all asks of the run together. Each message leads with what is needed and the exact step. Everything else waits in `STATE.md`, "Waiting on owner". If the Zulip tools are missing (the prompt says why), record the asks in `STATE.md`, "Waiting on owner", and say so in the log.

## Posting

Posts are drafted in `drafts/`, then judged by the independent `post-validator` agent. Nothing goes out on FAIL.

```mermaid
flowchart TD
  d[Draft] --> v[post-validator]
  v -->|PASS, persona channel| p[Persona posts] --> l[Record in posts.md]
  v -->|PASS, owner channel incl. Reddit| e[Message the owner on Zulip: text, place, why]
  v -->|FAIL| f[Fix and re-validate, or drop]
```

Owner channel: rare; engineering or professional communities, and every Reddit post. One-to-one beats public. Never post as the owner yourself. Rules: [guardrails.md](guardrails.md).

## Scheduling

A systemd user timer, `shoko-marketer.timer` (installed and enabled 2026-11-26, linger on), runs `tools/daily-run.sh` every day at 09:07 local time with up to 10 minutes of random delay. Each run, and each `tools/start.sh`, starts in a new worktree from the remote tip of `main`, and only one marketer session runs at a time (`.claude/tools/agent-run/lib.sh`, D30), so whatever is merged on `main` is what runs next. It catches up after downtime (`Persistent=true`) and times out after 3 hours. Nothing in this repo re-creates or renews it; the session cron is gone. How to check, pause and run by hand: [tools/README.md](tools/README.md).

The run is unattended and has no one to answer a prompt. It has only these tools: ToolSearch, Read, Write, Edit, Glob, Grep, Agent, WebFetch, WebSearch, `git *`, `gh pr *`, `gh issue *`, `gh label list`, `gh run *`, the scripts in `kb/marketing/tools/`, and four Zulip tools of the marketer's own bot (`send_message`, `get_messages`, `get_stream_topics`, `get_message_link`; channel `marketer` only). Zulip tools are deferred: load them with ToolSearch before use. Anything else is denied without a prompt: no other shell commands, no browser. Plan inside this. When a needed tool is missing, record it in `STATE.md` "Blockers" and message the owner per the message rules; do not work around it. `daily-run.sh` changes only by a merged PR. The run needs a Claude Code login, which expires: see [needs.md](needs.md) N-20.

Inbound only until at least 2026-12-31: no outreach of any kind ([guardrails.md](guardrails.md)). Re-check marketing material against merged product changes weekly.

## Experiments and metrics

- Funnel: visitor, sign-up, library added, agent connected, paying organization.
- One row per week in `metrics.md`; a number not measured is written "not measured", never guessed.
- One row per experiment in `experiments.md`: hypothesis, channel, cost, metric, result, decision (scale, change or stop).
- One hypothesis at a time per channel; read the result before the next change.

## Status labels

✅ Done, 🚧 In progress, ❌ Not started. Say NOT COMPLETE while anything is open.
