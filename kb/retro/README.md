# Retrospective manual

The `retro` agent (`.claude/agents/retro.md`) is started by the team lead once a day, over every ticket delivered (its `## Live` written) and every failed deploy since its last run. It has no memory except these files.

Why daily and not per ticket: one ticket shows an instance, several show a pattern, and a pattern is what a general rule answers. Per-ticket runs (18 in lead session 1facb25f, 944,376 output tokens, the second-largest spender after implementers) wrote a rule per instance. Goal: the deliveries teach the team something, and every change to how we work is measured afterwards.

**Word budget.** A changes PR adds no words, net, to what agents read (`CLAUDE.md`, `.claude/agents/`, `.claude/skills/`, `kb/lead/README.md`; `wc -w` before and after): a rule added removes at least as many words elsewhere. A general rule that replaces several specific ones is the best change; evidence goes in the ledger, not in the rule.

## File map

| File | What it holds |
|---|---|
| README.md | This manual. |
| [STATE.md](STATE.md) | Snapshot of the last run: what it looked at and up to when, what it decided, what is due next. Rewritten every run. |
| [ledger.md](ledger.md) | Every suggestion ever made, with its measure and its result. Rows are updated, never deleted. |
| [tools/session-digest.sh](tools/session-digest.sh) | Turns a session transcript, or one subagent's, into a short timeline with totals. Changed only by `retro`, in its changes PR. |
| [tools/subagent-stats.py](tools/subagent-stats.py) | Numbers about a session's subagents the digest does not give, for the ledger's measures. Changed only by `retro`, in its changes PR. |
| [tools/closes.py](tools/closes.py) | Merged PRs that closed an issue not named on a `Closes #<n>` line (R-027). Changed only by `retro`, in its changes PR. |

## A run

```mermaid
flowchart TD
  a[1. Read STATE and the ledger] --> b[2. Measure the suggestions that are due]
  b --> c[3. Read the sessions since the watermark and the delivery on GitHub]
  c --> d[4. What went right, what went wrong, with evidence]
  d --> e[5. Decide at most three changes, each with a measure]
  e --> f[6. Changes PR for the owner; issues for product or tooling work]
  f --> g[7. Memory PR: ledger and STATE]
  g --> h[8. Report to the lead]
```

1. In your own worktree, `.claude/worktrees/retro`, on a new branch from `origin/main` (read `main`'s files with `git show origin/main:<path>`). Read `STATE.md` and `ledger.md`. Check that the PRs `STATE.md` names from the last run are merged (`gh pr view`): an unmerged memory PR means this run starts from older memory, so merge its content into this run's memory PR and say so; never number a suggestion without checking the open PR's ledger too.
2. For each ledger row: look up its change PR. Not merged yet: "waiting for the owner", not measured. Merged: write the merge date; when the check date has come, take the measure again exactly as the row says, over deliveries after the merge date, write the result, decide keep, change or undo.
3. `tools/session-digest.sh list`, then `show <id> --since <watermark>` for each session since the last run. Read the delivery's issue and PR on GitHub. The subagent list shows each one's errors and tokens; read one with `--agent <id>` when it failed, cost far more than its peers, or was briefed twice.
4. Write the observations.
5. Decide the changes.
6. Add the changes to the open `Retro: how we work` PR, or open it if none is ("Pull requests"); file issues.
7. Update the ledger and rewrite `STATE.md`, with the new watermark; open the memory PR.
8. Report.

The lead does not wait for a run: it is started in the background, one run at a time, and its report is read when it arrives. A run the session ended before, or one still owed, is listed in `kb/lead/STATE.md` and started by the next lead run.

## What to look for

| Question | Where it shows |
|---|---|
| Where did time go between ready and live? | Timestamps: triage, brief, PR opened, first review, gate verdict, merge, deploy, verification |
| What was done twice? | Gate refusals, review rounds, commits after the first review, agents briefed again for the same thing |
| What did the owner have to do, or say twice? | `OWNER` lines in the digest; asks in the lead's reports |
| What did an agent not know that a file should have told it? | Questions, wrong first attempts, `ERROR` lines, denied tool calls |
| What was spent? | Output tokens and duration by agent, per delivered ticket |
| What escaped? | Failed deploys, rollbacks, escaped defects in `kb/reliability.md` |
| Which rule was not followed, or followed at a cost with no benefit? | The digest against the skills |
| What worked and should be kept? | A delivery with no round trip: what was different about its ticket or brief |

## Measures

Use numbers that can be taken again from GitHub or the digest, the same way each time.

| Measure | How it is taken |
|---|---|
| Lead time | From the `ready` label to the `## Live` comment, both from the issue's timeline (`gh api repos/{owner}/{repo}/issues/<n>/timeline`). An issue never labelled `ready` is measured from its creation, and the figure says so |
| Round trips | `DO NOT MERGE` verdicts plus review rounds, per PR, from its comments |
| Owner touches | `OWNER` lines per lead session in the digest, after the first |
| Cost of a ticket | Output tokens of the subagents whose description starts with `#<issue>` (the lead starts every brief's description that way), from the digest's subagent list, plus the share of any subagent the lead continued for the ticket (a `SendMessage` to it naming `#<issue>` or the ticket's PR or commit): `tools/subagent-stats.py tokens <session> <agent id> <that SendMessage> <its next REPORT>`, and that share taken out of the ticket its description names. The lead's own tokens are per session, not per ticket: report them per session. A subagent whose description names two tickets is counted whole for the pair, never split, and the figure says so. A subagent that an agent of the ticket started (`isolation=?` in `tools/subagent-stats.py isolation`, its brief naming the ticket or its PR) counts to the ticket, named apart |
| Failed deploys | Failed attempts of the Deploy workflow per ten attempts. A re-run shows only its last attempt in `gh run list`, so take each run's `attempt` from `gh run list --workflow Deploy --json databaseId,attempt` and each attempt's conclusion from `gh api repos/krmrn42/shoko/actions/runs/<id>/attempts/<n> --jq .conclusion`; rollbacks from "Incidents" in `kb/reliability.md` |
| Escaped defects | Rows added to `kb/reliability.md` |

Token counts are output tokens: a measure of work done, comparable from run to run, not the bill. A delivery built outside the lead's session has no `#<issue>` subagent: its cost is the total of the session that built it, the one that pushed its branch, found with `tools/session-digest.sh pushed <PR branch>`, named with the figure.

A measure over fewer than three deliveries is written with its count ("2 deliveries: cannot tell").

## Memory

- `STATE.md`, at most 40 lines: last run's date; the watermark (session id and the timestamp read up to); the delivery it covered; what it decided; this run's two PR numbers; which ledger rows are due next and when; what it could not examine.
- `ledger.md`: one row per suggestion, id `R-001` and up, with the change's PR and the date it merged, the measure and exactly how it is taken (the command or the count), baseline, target, check date. Status: proposed, waiting for the owner, merged, declined, undone. Result: worked, did not, cannot tell, with the numbers and the date. A Result keeps the latest measurement and the verdict; earlier progress notes are dropped (git keeps them). The ledger is read whole on every run.
- No secret, no personal data, no customer content, no text copied from a transcript beyond a short quote.

## Pull requests

- Memory (`kb/retro/STATE.md`, `kb/retro/ledger.md` only): title `Retro: memory, <date>`. Armed with `gh pr merge <n> --auto --squash` when opened; the Approvals workflow approves it (D28).
- Changes to how we work: **one open PR at a time**, titled `Retro: how we work`, one commit a suggestion, each naming its ledger id. Opened as a draft; `merge-gate` reviews it, the lead marks it ready and arms auto-merge, and the owner's approval merges it (`.github/CODEOWNERS`).
- Before opening one, look for it: `gh pr list --state open --search 'in:title "Retro: how we work"'`. If it is open, check out its branch, merge `origin/main` into it (`git merge`, never a rebase, which would need a force-push), add this run's commits, and rewrite its body so it lists every ledger id it carries. Each new push dismisses the approvals it had, so the owner reviews once, whenever they choose. Open a new one only when none is open.
- The same holds for the memory PR: an open `Retro: memory` PR is updated, not joined by a second one.
- Never amend, never force-push, never push to `main`.

## Status labels

✅ Done, 🚧 In progress, ❌ Not started. Say NOT COMPLETE while anything is open.
