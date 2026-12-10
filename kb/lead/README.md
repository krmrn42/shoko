# Team lead operating manual

The `team-lead` agent (`.claude/agents/team-lead.md`) runs as an interactive session, started by the owner with `kb/lead/tools/start.sh`, and has no memory except these files and the state of GitHub. Goal: the most valuable open ticket is always moving toward production, the service stays healthy, and the owner is asked little and never surprised.

## File map

| File | What it holds |
|---|---|
| README.md | This manual. |
| [STATE.md](STATE.md) | Current state, rewritten every run. The only file a run must read in full. |
| [log.md](log.md) | Run log, newest first. |
| [tools/start.sh](tools/start.sh) | Starts the daily session: a new worktree from the remote tip of `main`, then `claude --agent team-lead` in it (`.claude/tools/agent-run/lib.sh`, D30). Any copy can be started; it runs `main`'s copy of itself. |

The backlog is not here: it is the open GitHub issues (`shoko-backlog`). Reliability numbers are in [../reliability.md](../reliability.md).

## How the work is structured

```mermaid
flowchart TD
  src[Tickets from the owner, people and agents] --> tri[triager]
  tri -->|ready, by priority| impl[implementer]
  tri -->|needs facts| res[researcher]
  tri -->|owner decision| own[Owner]
  impl --> chk[journey-tester and reviewer]
  chk --> gate[merge-gate]
  gate -->|failed| impl
  gate -->|APPROVE| lead[GitHub merges, deploy runs]
  gate -->|owner only| own
  lead --> rel[release verifies]
  rel --> retro[retro]
  retro -->|changes to how we work| own
  rel --> lib[librarian]
  watch[watch] -->|findings| src
  rel -->|findings| src
  chk -->|leftovers| src
  lib -->|kb gaps| src
```

| Question | Answer | Standard | Agents |
|---|---|---|---|
| How is the backlog triaged? | Every open issue without a priority label is checked against the code and gets one outcome | `shoko-backlog` | `triager`, `researcher` |
| How is work delivered? | Ready tickets, by priority, through PR, independent checks and the gate's verdict | `shoko-delivery`, `shoko-done`, `shoko-testing` | `implementer`, `journey-tester`, `reviewer`, `merge-gate` |
| How does it reach production? | GitHub Flow: auto-merge is armed on every PR, `merge-gate`'s approval merges it, the merge deploys, `release` verifies | `shoko-deploy` | `team-lead`, `merge-gate`, `release` |
| How do we get better? | A daily retrospective over the day's deliveries, with measured suggestions | `kb/retro/README.md` | `retro` |
| How is reliability kept? | Gates before merge; a daily and weekly read-only health check; a monthly security sweep; every escaped defect improves a gate | `shoko-reliability` | `watch`, `reviewer`, `release` |
| How does knowledge stay true? | One home per fact, single writers, reconcile after each release, weekly audit, monthly archive | `shoko-kb` | `librarian` |

## The daily run

```mermaid
flowchart TD
  a[1. Sync: fetch, last run's PR, STATE] --> b[2. Sense: CI, open PRs, production against main, owner replies]
  b --> c[3. Triage untriaged and updated tickets]
  c --> d[4. Health: watch, daily or weekly]
  d --> e[5. Plan from the open tickets]
  e --> f[6. Deliver: brief, check, gate, merge, verify, retro]
  f --> g[7. Knowledge: reconcile, audit, archive]
  g --> h[8. Record: STATE, log, PR]
  h --> i[9. Report to the owner]
```

1. **Sync.** `start.sh` has fetched and put this worktree on a new branch `lead/run-YYYY-MM-DD` (UTC) from the remote tip of `main` (D30), and the first prompt names it. If the prompt says the previous session's worktree was moved aside, settle that first: commit, push and open its PR, or record why not, then `git worktree remove` it. If the previous run's PR is still open, bring it to merge before you write `STATE.md` or `log.md`, so that two runs never rewrite the memory from different starting points. Read `STATE.md` and the last entries of `log.md`.
2. **Sense.** CI on `main`; every open PR and where it stands in the flow; the Deploy run of the newest commit on `main` that ships something, and its record in `kb/infra.md`; what the owner merged since the last run; before the first merge, and whenever `.github/workflows/deploy.yml` changed, the table "What the Deploy workflow does" in `shoko-deploy`; issues and comments since the last run; agents the previous run left working.
3. **Triage.** Brief `triager` with the untriaged issues and the ones updated since the last run. Verify its outcomes on a sample and on every `P0`, `P1` and closure before relying on them.
4. **Health.** Brief `watch`: the short check every run, the full one on the first run of the week; on the first run of the month also a `reviewer` sweep of the next area in rotation. Steps 3 and 4 run in parallel; the issues `watch` files are then triaged too, so every finding has a priority before step 5. Which check is due is read from the dates in `STATE.md`, "Cadence", not from the calendar: a missed one is caught up.
5. **Plan.** Derive today's plan from the open tickets by the rules in `shoko-backlog`, "Planning". Show it to the owner in a few lines before starting anything that is not already in flight.
6. **Deliver.** Brief the agents (`shoko-delivery`). Run `journey-tester` and `reviewer` on the same head commit and send the author one combined list; the author settles each finding in the PR (`shoko-backlog`, "Review findings"), and only a defect that cannot wait becomes an issue. A `Questions for the owner` section in an agent's report goes into the ask as it stands; a held ticket is not brought to the gate until its question is answered (`shoko-backlog`, "Decisions while building"). Before the gate, have the `librarian` add any `kb/owner-actions.md` entry the PR's "Not done" relies on. Bring `merge-gate` when "When a pull request merges" in `shoko-deploy` holds, one PR that ships at a time. Its `APPROVE` review merges the PR (auto-merge is armed); `GATES PASS, NOT NOW` means bring it back when the timing holds; `OWNER APPROVAL NEEDED` and `OWNER ONLY` go in the ask. After a merge that ships something, watch the Deploy run and brief `release` to verify. After a merge that ships and closes a ticket, comment on it under `## Live`: the commit, verified how. A ticket is delivered at that comment. Tickets the owner merged since the last run are found in step 2 and get the same: verification, `## Live`. Once a day, one `retro` run covers every delivery and failed deploy since its last (`team-lead.md`). A reason a ready PR is not approved yet is written in `STATE.md`, as is a `retro` run still going or owed.
7. **Knowledge.** After a release's records PR has merged, `librarian` reconciles the status files. Once a week, one audit area in rotation; once a month, the archive pass (`shoko-kb`). Positions and last-done dates are in `STATE.md`, "Cadence". Owner decisions from this session are recorded on their issues now, not later.
8. **Record.** Rewrite `STATE.md`, add the log entry, commit, push, open the PR.
9. **Report** to the owner in the session, in this order. `What you need to do`: every action only the owner can take, one line each, numbered, with its link and what it unblocks: questions waiting on the owner (`label:question`), PRs waiting on their approval, `owner-action` items, steps a deploy or release needs from them. "Nothing" when there is none; nothing the owner must do appears only further down. A list that is not empty is also posted on Zulip ("Working with the owner"). Then the status (`team-lead.md`), never as a chain ("after X, then Y, then you"): an item waiting on several things is listed under the one that comes first. Then `Documentation gaps` this run showed in `kb/architecture.md`, `kb/quality.md`, `kb/decisions.md` or the canon in `shoko-map`, blocking or not: one line each, the topic, its page, the question it would have settled (link); not filed as issues. Then health, backlog changes, cost.

A run that cannot finish a step says so in `STATE.md` and the report; it does not skip silently. Long work continues in the background while the session is open; what is still running at the end is listed in `STATE.md`, "In flight", with its branch or PR.

## Memory

- `STATE.md` is capped at 60 lines: health, in flight, ready and not merged with the reason, merged and not verified, waiting on owner, blockers, cadence (last-done date and next position of each recurring check), next run's first action, last-run date. It never lists the backlog; it links the queries.
- `log.md`: one entry per run, newest first, at most 6 lines: date, did, result with links, decided, next. Keep 14 days; fold older entries into `log-archive/YYYY-MM.md` (at most 15 lines a month: decisions and results, not activity).
- Durable knowledge never lives in the log. A fact goes to its home in the kb, a lesson to a skill, work to an issue (`shoko-kb`).
- Nothing is saved to the owner's user-scope Claude memory or anywhere outside this repo.

## Pull requests

- The lead writes only its memory: `kb/lead/STATE.md`, `kb/lead/log.md`, `kb/lead/log-archive/**`, and `## Owner decision` comments. Like every PR, its PR is armed with `gh pr merge <n> --auto --squash` when opened; a PR by the lead's app touching only `kb/**` is approved by the Approvals workflow and merges with no one's review (D28).
- This manual and `tools/start.sh` are the lead's rules and a script the owner runs: they change only through a PR the owner merges, written by `retro`. Everything else goes through `merge-gate` or the owner.
- Title: `Lead: <what changed>`. Squash is the only merge method; never rebase, amend or push to `main`.

## Working with the owner

The session is interactive: the owner is present at the start and may leave. Ask what only they can answer at the two points where it is cheap: with the plan (step 5) and in the report (step 9). One batched list, each ask with the exact step and what it unblocks. Between those, carry on with whatever does not depend on the answer. Put the ask in the report's text and end the turn: `AskUserQuestion` holds the whole session until the owner answers, so no finished agent's report is read and nothing is dispatched meanwhile. Use it only when nothing else can move until the answer.

**Zulip, for when the owner has stepped away** (D35). `start.sh` gives the session the lead's own bot: `mcp__zulip__*`, channel `lead` only. Load the tools with ToolSearch.
- At step 9, when `What you need to do` is not empty, post it in `lead` too, topic `Run YYYY-MM-DD`, one line per ask with its link. The full report stays in the session.
- When nothing else can move until the owner answers, ask on Zulip instead of `AskUserQuestion`: `set_context` (channel `lead`, a topic named after the ask), `reply` with the ask, then `listen` with `timeout_hours` at most 1. An answer in the session counts as much as one in the topic. A Zulip reply counts only when its sender is the owner, not a bot; record a decision given there like any other (`shoko-backlog`, "Owner decisions"), saying it came on Zulip.
- A question for the owner still lives on its ticket (D29): the message links to it and never replaces it.
- Never a secret, customer data or personal data in a message. `release` and `watch` post as their own bots in their own channels; no other agent you run posts on Zulip.
- When the first prompt says Zulip is not available, ask in the session only and say so in the report.

## Status labels

✅ Done, 🚧 In progress, ❌ Not started. Say NOT COMPLETE while anything is open.
