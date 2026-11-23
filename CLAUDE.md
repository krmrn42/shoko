# Shoko

Shoko (stillshoko.com) gives AI agents read-only search over a team's data sources through one remote MCP server. Goal of every change: a team gets from sign-up to a correct agent answer faster, and trusts us with private data.

## Always

- **Truth over progress.** Report what was verified and how, separately from what was inferred. Labels: ✅ Done, 🚧 In progress, ❌ Not started. If anything is open, say NOT COMPLETE first.
- **Decisions live in `kb/decisions.md`.** Code follows them. Changing direction means editing the decision with its reason, in the same PR.
- **Git.** Never commit to `main`, never amend, never force-push. One topic branch from `origin/main` per change, in your own worktree under `.claude/worktrees/`. Stage explicit paths. Open a PR against `main`.
- **Merging** is done by the `merge-gate` agent or the owner, never by the author of the change.
- **Secrets** are passed by file path or Secret Manager name. Never print, log, commit or paste one. No personal data in requests to outside services.
- **Production** is touched only by the `release` agent, and only as its brief says.
- **Diagrams** are Mermaid; architecture uses C4.
- **Cost.** Idle product infrastructure stays under $20 a month. Flag anything recurring.

## Skills

| Skill | Load it when |
|---|---|
| `shoko-map` | before reading or changing code, UI or infra |
| `shoko-testing` | writing or judging tests |
| `shoko-done` | before opening a PR, and when reviewing one |
| `shoko-docs` | touching marketing, help, agent-facing or legal text |
| `shoko-dev-stack` | running the app locally or clicking through it |
| `shoko-delivery` | planning work and briefing agents |

## Agents

`implementer`, `reviewer`, `journey-tester`, `merge-gate`, `release`, `researcher` in `.claude/agents/`.
