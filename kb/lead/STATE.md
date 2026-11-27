# State

Last run: 2026-11-27 (the structure was defined; not a daily run). Rewrite this file every run; keep it under 60 lines.

Overall: **NOT COMPLETE.** ❌ No daily run has happened yet.

## Health

- ✅ CI on `main` green at `f2ed675` (2026-11-27 15:34 UTC).
- ❌ Deploy workflow run 46029061424 failed at 2026-11-27 15:54 UTC on `f2ed675`, in "Build and push images". Seen, not investigated.
- ❌ `watch` has never run; `kb/reliability.md` holds no measurement.

## In flight

- Nothing briefed by the lead. 0 open PRs on 2026-11-27.

## Ready, not merged

- Nothing.

## Merged, not verified

- The last deploy recorded in `kb/infra.md` is `b6ae7b2` (2026-11-27 07:11 UTC); `main` is at `f2ed675`. Not checked against production.

## Backlog

- 42 open issues on 2026-11-27, all untriaged (none carries a priority label).
- Untriaged: `gh issue list --state open --limit 500 --search "-label:P0 -label:P1 -label:P2 -label:P3"`. Ready: `gh issue list --limit 500 --label ready`.

## Waiting on owner

- The Deploy workflow: the owner is fixing it (2026-11-27) and said to treat it as working. On `origin/main` it still starts only by hand (`workflow_dispatch`). Check the table "What the Deploy workflow must do" in `shoko-deploy` before the first merge; until then no auto-merge is armed.
- Merge of the PR that adds this structure (agents and skills are owner-only).
- The priority definitions (`shoko-backlog`) and the proposed targets (`kb/reliability.md`): confirm or change.

## Blockers

- None known.

## Cadence

| Check | Last done | Next |
|---|---|---|
| `watch`, daily | never | first run |
| `watch`, weekly | never | first run |
| Security sweep, monthly | never | auth |
| Kb audit, weekly | never | the status files (`plan.md` opens with one paragraph far over the size rule) |
| Archive pass, monthly | never | not due before 2026-12-22 (no record is 30 days old) |
| Backlog hygiene, weekly | never | after the first triage |
| `retro` | never | none owed |

## Next run's first action

Triage all 42 open issues (`triager`, in batches by area) and run the first full `watch` check, in parallel. Then find out why the Deploy workflow failed and what production runs.
