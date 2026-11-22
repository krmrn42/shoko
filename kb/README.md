# Shoko knowledge base

Shoko (stillshoko.com) gives AI agents read-only search over a team's data sources through one remote MCP server.

| File | What it holds |
|---|---|
| [decisions.md](decisions.md) | Every decision made so far, with the reason. Read this first. |
| [architecture.md](architecture.md) | System diagrams, repo layout, data model, request flows. |
| [plan.md](plan.md) | Build phases and their status. |
| [security-review.md](security-review.md) | The 2026-11-22 security review: findings, fixes, what was not covered. |
| [owner-actions.md](owner-actions.md) | Things only the owner can do (accounts, keys, purchases). |
| [spend.md](spend.md) | Money spent and the monthly run rate. |
| [research/](research/) | Cited research behind the decisions. |

Rules for anyone (human or agent) working here:

- A decision changes only by editing `decisions.md` with the new reason. Code follows the decisions, not the other way round.
- Status labels are ✅ Done, 🚧 In progress, ❌ Not started. Nothing is "done" while part of it is skipped.
- Diagrams are Mermaid. Architecture diagrams use C4.
- Never commit to `main`. Work lands as pull requests.
