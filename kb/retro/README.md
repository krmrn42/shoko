# Retrospective manual

The `retro` agent (`.claude/agents/retro.md`) is started by the team lead each time a change is ready to be delivered to production, and has no memory except these files. Goal: every delivery teaches the team something, and every change to how we work is measured afterwards.

## File map

| File | What it holds |
|---|---|
| README.md | This manual. |
| [STATE.md](STATE.md) | Snapshot of the last run: what it looked at and up to when, what it decided, what is due next. Rewritten every run. |
| [ledger.md](ledger.md) | Every suggestion ever made, with its measure and its result. Rows are updated, never deleted. |
| [tools/session-digest.sh](tools/session-digest.sh) | Turns a session transcript into a short timeline. |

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

1. Read `STATE.md` and `ledger.md`.
2. For each ledger row whose check date has come and whose change is merged: take the measure again, write the result, decide keep, change or undo. A change the owner has not merged yet is "waiting", not measured.
3. `tools/session-digest.sh list`, then `show <id> --since <watermark>` for each session since the last run. Read the delivery's issue and PR on GitHub. Read a subagent's full transcript only when the digest shows it went wrong.
4. Write the observations.
5. Decide the changes.
6. Open the changes PR; file issues.
7. Update the ledger and rewrite `STATE.md`, with the new watermark; open the memory PR.
8. Report.

The lead does not wait for a run: it is started in the background when the lead merges, and its report is read when it arrives.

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
| Lead time | From the `ready` label to the "live and verified" comment |
| Round trips | `DO NOT MERGE` verdicts plus review rounds, per PR |
| Owner touches | Owner messages a delivery needed after the plan was shown |
| Cost | Output tokens of the lead and its subagents, per delivered ticket |
| Failed deploys | Failed Deploy runs and rollbacks, per ten merges |
| Escaped defects | Rows added to `kb/reliability.md` |

A measure over fewer than three deliveries is written with its count ("2 deliveries: cannot tell").

## Memory

- `STATE.md`, at most 40 lines: last run's date; the watermark (session id and the timestamp read up to); the delivery it covered; what it decided; which ledger rows are due next and when; what it could not examine.
- `ledger.md`: one row per suggestion, id `R-001` and up. Status: proposed, waiting for the owner, merged, declined, undone. Result: worked, did not, cannot tell, with the numbers and the date.
- No secret, no personal data, no customer content, no text copied from a transcript beyond a short quote.

## Pull requests

- Memory (`kb/retro/STATE.md`, `kb/retro/ledger.md` only): armed with `gh pr merge <n> --auto --merge`. Title `Retro: memory, <date>`.
- Changes to how we work: one PR a run, one commit a suggestion, each naming its ledger id. Title `Retro: <what changes>`. Left open for the owner. Never amend, never push to `main`.

## Status labels

✅ Done, 🚧 In progress, ❌ Not started. Say NOT COMPLETE while anything is open.
