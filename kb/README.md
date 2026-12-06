# Shoko knowledge base

Shoko (stillshoko.com) gives AI agents read-only search over a team's data sources through one remote MCP server.

| File | What it holds |
|---|---|
| [decisions.md](decisions.md) | Every decision made so far, with the reason. Read this first. |
| [architecture.md](architecture.md) | System diagrams, repo layout, data model, request flows. |
| [quality.md](quality.md) | The quality attributes every change keeps, and how `merge-gate` checks each one. |
| [plan.md](plan.md) | Build phases and their status. |
| [security-review.md](security-review.md) | The three 2026-11-22 security reviews: findings, fixes, what was verified in production, what was not covered. |
| [infra.md](infra.md) | Production: what runs where, deploy, roll back, logs, and every production verification with its results. |
| [owner-actions.md](owner-actions.md) | Things only the owner can do (accounts, keys, purchases), ordered by what blocks the launch. |
| [launch-checklist.md](launch-checklist.md) | The owner's ordered runbook from today's state to public launch. |
| [launch/](launch/) | The first launch kit: where to list and what each listing needs (`listings.md`), ready-to-paste copy (`copy.md`), the first-week plan with the numbers to watch (`first-week.md`). The registry `server.json` is at the repository root. |
| [billing-model.md](billing-model.md) | The pricing model (D33): tiers, limits, alerts, guardrails, what each team costs us, the tickets it changes, and the open questions. |
| [spend.md](spend.md) | Money spent and the monthly run rate. |
| [research/](research/) | Cited research behind the decisions. |
| [reliability.md](reliability.md) | Reliability targets, the weekly numbers, incidents and escaped defects. Weekly numbers by the `watch` agent, the rest by the `librarian`. |
| [lead/](lead/) | The team lead's operating manual and memory: the daily run, current state, run log, and the script that starts it. |
| [retro/](retro/) | The retrospective's manual and memory: what each one decided, the ledger of suggestions with their measures and results. |
| [marketing/](marketing/) | The marketer agent's operating manual and memory: audience, messaging, channels, plan, weekly numbers, experiments, and what it may do without the owner. |

Rules for anyone (human or agent) working here:

- A decision changes only by editing `decisions.md` with the new reason. Code follows the decisions, not the other way round.
- Status labels are ✅ Done, 🚧 In progress, ❌ Not started. Nothing is "done" while part of it is skipped.
- Diagrams are Mermaid. Architecture diagrams use C4.
- Never commit to `main`. Work lands as pull requests.
- Where each kind of fact lives, who may write which file, and how the kb is kept current: the `shoko-kb` skill.
- Work to do is a GitHub issue, never a TODO here (`shoko-backlog`).
