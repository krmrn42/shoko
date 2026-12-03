---
name: shoko-deploy
description: How Shoko reaches production: GitHub Flow, where a merge to main is deployed automatically, so the merge decision is the deploy decision. When the lead may merge, in what order, what is verified after, what happens when a deploy fails, and what stays manual. Load before merging a pull request, when judging whether a change is deployable, and when a deploy went wrong.
---

# Deploying

Goal: work that is finished reaches users the day it is ready, and production is never in a state nobody chose.

## GitHub Flow

- `main` is production. Every merge to `main` that ships something is deployed by the Deploy workflow. There is no release branch, no batch, no deploy of a branch.
- **The merge decision is the deploy decision.** Whatever must be true before production must be true before the merge; afterwards nobody is asked.
- **Every pull request is opened with auto-merge armed** (`gh pr merge <n> --auto --squash`) and merges when GitHub has what the `main` ruleset requires: the required checks, one approval, and the owner's approval on owner-only paths (`.github/CODEOWNERS`). So **an approval is the merge decision** (D28).
- Who approves: the Approvals workflow for an agent's records (`kb/**`, by path rule); `merge-gate`, as the reviewer's app, for everything else; the owner as well for owner-only paths. Any other approval is dismissed. The author of a change never approves it.
- The `team-lead` decides when to bring `merge-gate`, and `merge-gate` approves only when the timing below holds. What needs the owner stays open for the owner; it blocks nothing else.

```mermaid
flowchart LR
  pr[PR opened, auto-merge armed] --> rec{Agent records only?}
  rec -->|yes| aw[Approvals workflow approves] --> wf
  rec -->|no| gate[merge-gate review]
  gate -->|REQUEST_CHANGES| impl[implementer]
  gate -->|COMMENT: not now| gate
  gate -->|APPROVE| own{Owner-only paths?}
  own -->|yes| oa[Owner approves] --> wf
  own -->|no| wf[GitHub merges, Deploy workflow]
  wf -->|green| ver[release verifies in production]
  wf -->|failed| fix[Nothing else merges until main and production agree]
  ver -->|pass| live[Issue: Live comment] --> retro[retro]
  ver -->|fail| rb[Roll back, revert PR, P0]
```

## What the Deploy workflow does

`.github/workflows/deploy.yml`. The rest of this skill relies on these; the lead checks them against the file and its last run before the first merge, and again whenever the file changes. One that does not hold is a `P1`, and its fallback applies until it is fixed.

| The workflow | Fallback while it does not |
|---|---|
| Runs on every push to `main` that changes what ships, and can be started by hand | The lead starts it for the merge commit, right after merging |
| Does not run for a merge that ships nothing: only `kb/**`, `.claude/**`, `CLAUDE.md`, `README.md` | Agents' records PRs are opened without auto-merge, and the lead merges them, never while a deploy is unverified or rolled back |
| One run at a time. A newer push replaces a run that is still waiting, and contains its commit, so `main` rolls out in order | The lead waits for each run to end before the next merge (it does anyway) |
| Applies migrations before any service changes, and stops if one fails | None: no PR with a migration merges |
| Ends with the smoke test (`scripts/smoke-prod.sh`) when the repository variable `DEPLOY_SMOKE` is `on`; otherwise the run carries the warning "Not smoke-tested" | `release` runs the smoke test itself after every deploy; a green run with that warning is not smoke-tested |

The workflow never rolls back; `release` does. It applies only the migrate job and the services: anything else in `infra/` is in "What stays manual".

## When a pull request merges

`merge-gate` approves only when all of these hold, because its approval merges:

1. `merge-gate` said `MERGE` for the current head commit, and the PR is not "Owner only".
2. `main` is green and the previous deploy has finished and been verified. One at a time, so a failure has one cause. The exception is the PR that fixes or reverts a failed deploy: it is the one thing that merges while this does not hold.
3. No `P0` is open, unless this PR is its fix.
4. **It is safe as it stands.** It needs nothing in production that is not there yet: no secret, vendor setting or owner step. A change that needs one ships switched off, and says how it is switched on; otherwise it waits for the step. Until the step is reported done it is a draft (`gh pr ready <n> --undo`: by its author when its body names the step, by the lead when only `merge-gate`'s review does), so no approval can merge it early; after the report the lead runs `gh pr ready <n>` and arms auto-merge again. #307 was not a draft and merged before its IAM step (#327).
5. **Its migration is safe.** Append-only and last in the journal; the code running now works on the new schema, because it serves during the rollout and a rollback returns to it. A migration that needs a look at production first has that check written in the PR and done by `release` before the merge. One that drops or rewrites customer data is the owner's.
6. A change to billing or the Stripe webhook has its `scripts/e2e-stripe-test.sh` `PASSED` on the head (`shoko-testing`).
7. The session can see it through: do not merge what you cannot stay to verify.

Items 4 to 6 are evidence, and `merge-gate` checks them (gate 9, with gate 12 for rollback). Items 2, 3 and 7 are timing: the lead decides when to bring `merge-gate`, and `merge-gate` checks them again when it approves.

**The approval is for one commit.** `merge-gate` posts its review pinned to the head it judged (`review.sh` refuses any other), and any push dismisses it. Its review names the `main` commit it judged against. If anything that ships has merged to `main` since then, the lead brings `merge-gate` back before the PR can merge: it looks again at gates 2, 7, 9 and 12 on a branch updated from `main`. The lead does not judge this itself.

**One shipping merge at a time.** Approve one PR that ships, let it merge and deploy, verify, then the next. A records PR merges in between at any time: it ships nothing. When several are ready: a fix for a `P0` or `P1` first, then by priority, then the oldest. Do not hold what is ready: not batched, not saved for a quieter time.

**The owner's merges.** An owner-only PR merges when the owner approves it, whether or not a lead session is open. The next lead run finds it (`kb/lead/README.md`, step 2) and gives it the same verification, `## Live` and `retro`.

## After the merge

| Step | Who | Passes when |
|---|---|---|
| Deploy workflow | The lead watches the run for the merge commit (`gh run watch`) | Green |
| Verification in production | `release`, briefed for every merge that ships something | By risk: a change that ships nothing (`kb/`, `.claude/`) has no deploy and needs none; a change with no visible behaviour needs the smoke test and logs free of new errors; the smoke test's `--sync` (one an hour on the free plan) only when the deploy changes code web or the worker runs, never for tests, docs or tooling; a user-visible or sensitive change also needs its changed journey walked on the real domain |
| Record | `release` | A line under the day's dated heading in `kb/infra.md`: commit, checks, results, what was not verified |
| Close the loop | The lead | A comment on the issue headed `## Live`: the commit, how it was verified, what was not. Each check is one that would fail if the issue were still open; a risk the issue names that no check could show goes under what was not. Only then is the ticket delivered |
| Learn | The lead starts `retro` for the delivered ticket | `kb/retro/README.md` |

## When it fails

- **The workflow fails before services change** (build, migration). `main` and production now differ. Nothing else merges; the cause is a `P1` and is fixed, or the merge is reverted, first.
- **The workflow fails while or after services change, the smoke test fails, or the verification fails.** `release` finds out what production runs and rolls it back to the previous revisions (`kb/infra.md`, "Roll back"). Then a PR reverts the merge, so `main` again says what production runs; it goes through the gate like any PR, which for a pure revert is quick, and merges under the exception in item 2. A revert keeps any migration that already ran: migration files and the journal are never removed. The failure is a `P0` (`shoko-reliability`, "Incident"). The lead reopens the issue the reverted PR had closed, with a comment saying why; closed never outlives a revert.
- **A migration that ran is not undone.** Fix forward; this is why item 5 exists.
- A failed deploy always gets a retro, started once production is back: which item of the list, or which gate, should have stopped it.
- Someone has to be there: this is why item 7 exists. Outside a lead session, nothing that ships merges unless the owner approves it, because `merge-gate` runs only in a lead session.

## What stays manual

The workflow's identity cannot change IAM. First-time creation of a resource, IAM, new secrets, Scheduler and domain changes are applied by `release` on a brief that carries the owner's word, with the plan read first, **before the PR merges**: only those resources (`terraform apply -target`, with the image tags running now), from the head the gate judged, after any secret version the owner must add; the owner merges right after, and the Deploy run finds them in place. Applied after the merge, they failed four Deploy attempts on 2026-11-27 (#93, #103). A full `infra/deploy.sh` runs only on a commit of `main`. Those PRs are "Owner only" already.
