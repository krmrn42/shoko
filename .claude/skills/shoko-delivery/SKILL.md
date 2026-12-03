---
name: shoko-delivery
description: How to drive a piece of Shoko work from the owner's request to production with agents: slicing, briefing, review, the gate, merge and deploy, and the pitfalls already paid for. Load when planning work or briefing an agent.
---

# Delivery

Goal: the owner describes an outcome once; it reaches production verified, with the fewest round trips and no surprise for the owner or a customer.

The orchestrator is the `team-lead` agent (`kb/lead/README.md`). Which ticket comes next is decided by `shoko-backlog`; this skill is how a chosen ticket is delivered.

## Flow

```mermaid
flowchart LR
  ask[Owner request, or a ticket from anyone] --> tri[triager]
  tri --> issue[Ready issue with acceptance criteria]
  issue --> impl[implementer: PR]
  impl --> jt[journey-tester, if UI]
  impl --> rev[reviewer, if sensitive]
  jt --> gate[merge-gate: verdict]
  rev --> gate
  gate -->|APPROVE| lead[auto-merge: deployed automatically]
  gate -->|owner only| own[Open for the owner]
  gate -->|failed| impl
  lead --> rel[release: verify in production]
  rel --> retro[retro]
  rel --> lib[librarian: status files]
  lib --> report[Report to owner]
```

## Principles

- **Settle the journey before building.** For anything a user sees, agree the flow with the owner in a few lines or a mock first. Rework came from building the mechanism before the journey was agreed.
- **Issue first.** Problem, scope, out of scope, acceptance criteria, owner actions. The issue, not the PR text, is what the change is judged against. Every criterion must be reachable by one PR from one agent: what depends on later work, on the kit, on `release` or on the owner is its own issue or an owner action. After a gate refusal only the owner changes criteria.
- **Deliver as soon as it is ready.** A merge is a deploy (`shoko-deploy`): what passed the gate goes out now, so users have what we already built. Nothing waits for a batch.
- **Small PRs against `main`.** Never base a PR on another PR, never deploy a branch: a branch deploy silently reverts whatever `main` gained since.
- **One agent, one worktree, one scratch folder, one database.** Shared ones were overwritten.
- **One job per agent.** Another deploy, ticket or PR gets a fresh agent; `SendMessage` continues an agent only on its own job: an interruption, a fix or re-check of its own PR or verdict. A `release` agent given five deploys in turn re-read 411k tokens of earlier jobs on every call of the fifth.
- **Parallel work must not share files.** Migrations, `packages/config`, `infra/` and kb status files are single-writer: sequence the agents that need them.
- **Learn from every delivery.** The lead starts `retro` for each delivered ticket and each failed deploy; how we work changes through its measured suggestions (`kb/retro/README.md`).
- **Independent eyes.** The author never reviews or merges its own change. Give a reviewer the code and the goal, not your conclusion.
- **Verify, do not assume**, including what the owner reports as finished and what an agent reports as passing. Ask for the evidence.
- **Owner actions come last and complete.** Code that needs one ships switched off; ask only once it is deployed, with exact values and where to click, and batch them.
- **Production stays inside the brief.** Name every external object an agent may create. Anything involving money, customer data or deletion is confirmed by the owner first.

## Briefing an agent

State the goal and why it matters, the issue, what is already known or ruled out, the files that only it may touch, what it must not touch, and what to report. Do not prescribe steps or restate the agent's own rules; its definition and the skills carry them. Ask for verified facts apart from inferences.

A brief that ends in a PR names at most one issue and asks for nothing beyond its criteria or against the agent's own definition: other work gets its own issue and PR, and a step another agent owns goes to that agent. Write no closing keyword in a brief, not even negated: the author quotes the brief in its PR, and GitHub reads "do not close #<n>" as closing issue n.

## Pitfalls already paid for

| Pitfall | Do instead |
|---|---|
| Two branches added a migration with the same number, or an older journal `when`; Drizzle skipped one silently | One migration writer at a time; check order after every merge of `main` |
| A test passed locally through `.env` and failed in CI | Run the full check with no `.env` |
| Six or more review rounds, each answering the last one's findings (sign-up; #94 and #97, 2026-11-27): #94's rounds 3 to 6 grew from one Low marked "older than this PR" | Threat-model auth flows before building. A finding `main` already has, which the issue's criteria do not need, is answered `Out of scope` and dropped, not another round (`shoko-backlog`, "Review findings"). Turn each proof into a test |
| Pages claimed a vendor did not train on data; its default terms said otherwise | Cite vendor terms in `kb/research/` before claiming |
| Free-tier rate limits made syncs look stuck | Check vendor tier limits before judging performance |
| The owner hit a 404 on a route that was merged but not deployed | Deploy before handing the owner a step |
| "Stripe is live" meant the account was active, not that setup had run | Check each item through the API |
| A commit swept in someone else's staged change | Stage explicit paths; check `git status` first |
| Every agent rebuilt sign-up and link scraping to test the UI | `shoko-dev-stack` |
| Status files conflicted in every parallel PR | Only `release` and the `librarian` edit them, one PR at a time (`shoko-kb`) |
| The owner paid real money to verify what Stripe test mode can show | Test mode by script first; live mode only for what differs there (keys, endpoint, Dashboard settings) |
| "Secret updated" was reported, but no new version existed | Check the version list before relying on it |
| Reviewer and journey-tester findings sent to the author one at a time; the slower test then reported on a head already gone | Run both on the same commit; once both have reported, send one combined list; re-examine the new commit |
| A reviewer's "do not push" copied into two `journey-tester` briefs: the classifier refused their evidence pushes, and the gate refused #315 for the missing screenshots (R-033) | Brief only what the agent's definition leaves open; a `journey-tester` pushes its `evidence/pr-<n>` branch |
| Every review finding, Lows included, was filed as an issue: 34 of 91 open issues were review leftovers (#214) | The author settles each finding in the PR: fix it, or answer `Out of scope`; file only a defect that cannot wait (`shoko-backlog`, "Review findings") |
| Policy questions answered only when an agent ran into them mid-build (#201, #43, #149) | Two-way doors are decided by the agent from what is written; a one-way door is asked on the ticket, which is held only if it blocks the core behaviour; reported first (`shoko-backlog`, "Decisions while building") |
| Parallel agents ran tests in the shared `shoko_test` and wiped each other | Own test database per worktree |
| gcloud used a default project that was being deleted | `--project stillshoko` always |

## Reporting to the owner

Lead with the state and what is needed from them. Then what is live, what is verified and how, what is not, cost. Say NOT COMPLETE while anything is open.
