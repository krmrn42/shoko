---
name: shoko-deploy
description: How Shoko reaches production: GitHub Flow, where a merge to main is deployed automatically, so the merge decision is the deploy decision. When the lead may merge, in what order, what is verified after, what happens when a deploy fails, and what stays manual. Load before merging a pull request, when judging whether a change is deployable, and when a deploy went wrong.
---

# Deploying

Goal: work that is finished reaches users the day it is ready, and production is never in a state nobody chose.

## GitHub Flow

- `main` is production. Every merge to `main` is deployed by the Deploy workflow: images, migrations, services, the scripted smoke test. There is no release branch, no batch, no deploy of a branch.
- **The merge decision is the deploy decision.** Whatever must be true before production must be true before the merge; afterwards nobody is asked.
- `merge-gate` judges the evidence and gives a verdict. The `team-lead` decides when, and merges. The author of a change never merges it.
- What needs the owner ("Owner only" in `merge-gate`) stays open for the owner, who merges it; it blocks nothing else.

```mermaid
flowchart LR
  pr[PR, checks green] --> gate[merge-gate verdict]
  gate -->|DO NOT MERGE| impl[implementer]
  gate -->|owner only| own[Stays open for the owner]
  gate -->|MERGE| lead{Lead: may it merge now?}
  lead -->|not yet, reason in STATE| lead
  lead -->|merge| wf[Deploy workflow]
  lead -.->|starts| retro[retro, in the background]
  wf -->|green| ver[release verifies in production]
  wf -->|failed| fix[Nothing else merges until main and production agree]
  ver -->|pass| live[Issue: live and verified]
  ver -->|fail| rb[Roll back, revert PR, P0]
```

## When the lead merges

All of these hold:

1. `merge-gate` said `MERGE` for the current head commit, and the PR is not "Owner only".
2. `main` is green and the previous deploy has finished and been verified. One at a time, so a failure has one cause.
3. No `P0` is open, unless this PR is its fix.
4. **It is safe as it stands.** It needs nothing in production that is not there yet: no secret, vendor setting or owner step. A change that needs one ships switched off, and says how it is switched on; otherwise it waits for the step.
5. **Its migration is safe.** Append-only and last in the journal; the code running now works on the new schema, because it serves during the rollout and a rollback returns to it. A migration that needs a look at production first has that check written in the PR and done by `release` before the merge. One that drops or rewrites customer data is the owner's.
6. A change to billing or the Stripe webhook has its `scripts/e2e-stripe-test.sh` `PASSED` on the head (`shoko-testing`).
7. The session can see it through: do not merge what you cannot stay to verify.

Items 4 to 6 are evidence, and `merge-gate` checks them (gate 9). Items 2, 3 and 7 are timing, and the lead's call.

**Do not hold what is ready.** A change that meets the list merges now: not batched, not saved for a quieter time, not kept behind unrelated work. When several are ready: a fix for a `P0` or `P1` first, then by priority, then the oldest verdict. After each merge the gate's verdict on the others stands only if their head still merges cleanly and no migration order changed; otherwise the author updates and the gate looks again.

## After the merge

| Step | Who | Passes when |
|---|---|---|
| Deploy workflow | The lead watches the run for the merge commit | Green, smoke test included |
| Verification in production | `release` | By risk: a change that ships nothing (`kb/`, `.claude/`, tests) needs none; a change with no visible behaviour needs the smoke test and logs free of new errors; a user-visible or sensitive change also needs its changed journey walked on the real domain |
| Record | `release` | A line under the day's dated heading in `kb/infra.md`: commit, checks, results, what was not verified |
| Close the loop | The lead | A comment on the issue: live in which commit, verified how. Only then is the ticket delivered |

## When it fails

- **The workflow fails before services change.** `main` and production now differ. Nothing else merges; the cause is a `P1` and is fixed, or the merge is reverted, first.
- **The smoke test or the verification fails.** `release` rolls production back to the previous revisions (`kb/infra.md`, "Roll back"). Then a PR reverts the merge, so `main` again says what production runs; it goes through the gate like any PR, which for a pure revert is quick. The failure is a `P0` (`shoko-reliability`, "Incident").
- **A migration that ran is not undone.** Fix forward; this is why item 5 exists.
- A failed deploy is always retro material: which item of the list, or which gate, should have stopped it.

## What stays manual

The workflow's identity cannot change IAM. First-time creation of a resource, IAM, new secrets, Scheduler and domain changes go through `infra/deploy.sh`, run by `release` on a brief that carries the owner's word, from a commit on `main`, with the plan read before it is applied. Those PRs are "Owner only" already.
