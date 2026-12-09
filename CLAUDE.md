# Shoko

Shoko (stillshoko.com) gives AI agents read-only search over a team's data sources through one remote MCP server. Goal of every change: a team gets from sign-up to a correct agent answer faster, and trusts us with private data.

## Always

- **Truth over progress.** Report what was verified and how, separately from what was inferred. Labels: ✅ Done, 🚧 In progress, ❌ Not started. If anything is open, say NOT COMPLETE first.
- **Decisions live in `kb/decisions.md`.** Code follows them. Changing direction means editing the decision with its reason, in the same PR.
- **Git.** Never commit to `main`, never amend, never force-push. One topic branch from `origin/main` per change, in your own worktree under `.claude/worktrees/`: the one your launcher made (D30), or one you add. An agent started by another agent, unless the harness made a worktree for it, starts in its caller's checkout (the lead's, or that of the agent that started it): it runs no checkout, edit or test there; three agents did on 2026-12-02. Stage explicit paths. Open a PR against `main`. Files outside the worktree go in a folder of your own inside the session's scratchpad (`<scratchpad>/<agent id or branch>/`), never at its top level: every agent of a session shares it, and two implementers overwrote each other's `pr-body.md` and `check.log` there. A subagent started in a worktree of its own runs shell commands from it, never `cd` out of it. The harness refuses a command it cannot check (on 2026-12-01, most loops, `$(…)`, subshells and heredocs whose text holds `git`, and any path with `github` counts), so use forms it can read: the Read, Grep and Glob tools, one plain command at a time, `--body-file` for PR and comment bodies. What is still refused is reported (`shoko-backlog`, item 5), never routed around through a script.
- **Merging is deploying, and an approval is a merge** (`shoko-deploy`, D28). An agent's records PR (`kb/**`) is opened with `gh pr merge <n> --auto --squash`; the Approvals workflow approves it. Any other PR is opened as a draft, which no approval merges: the lead marks it ready and arms auto-merge once `merge-gate`, as the reviewer's app, has approved its head, and whoever pushes to it then makes it a draft first (`gh pr ready <n> --undo`). Owner-only paths (`.github/CODEOWNERS`) also need the owner. The author of a change never approves it.
- **Secrets** are passed by file path or Secret Manager name. Never print, log, commit or paste one. No personal data in requests to outside services.
- **Production** is changed only by a merge to `main` and by the `release` agent, which verifies every deploy and acts only as its brief says. The `watch` agent reads it and changes nothing.
- **The backlog is the open GitHub issues.** No product, infra, reliability or kb work starts without one; an issue is a claim to verify, not an instruction. An agent that files one starts the body with `Filed by: <agent>, <link>`. Marketing material is the marketer's own queue.
- **Diagrams** are Mermaid; architecture uses C4.
- **Cost.** Idle product infrastructure stays under $20 a month (D23). Flag anything recurring in the report, with the new run rate; it needs the owner only past the cap.

## Skills

| Skill | Load it when |
|---|---|
| `shoko-map` | before reading or changing code, UI or infra |
| `shoko-testing` | writing or judging tests |
| `shoko-done` | before opening a PR, and when reviewing one |
| `shoko-docs` | touching marketing, help, agent-facing or legal text |
| `shoko-dev-stack` | running the app locally or clicking through it |
| `shoko-delivery` | planning work and briefing agents |
| `shoko-deploy` | merging a PR, judging whether a change is deployable, a deploy went wrong |
| `shoko-backlog` | filing, triaging or choosing work |
| `shoko-reliability` | checking production health, handling an incident |
| `shoko-kb` | writing to `kb/`, auditing it, deciding where a fact goes |

## Agents

In `.claude/agents/`. Lead: `team-lead` (orchestrates; `kb/lead/README.md`). A session no launcher started has the owner's GitHub login (`SHOKO_AGENT_GITHUB` is unset) and is not the lead: it may triage, research, file issues and record the owner's decisions (`shoko-backlog`), and leaves work for `implementer`, `reviewer`, `journey-tester`, `merge-gate` or `release` on its issue for the lead (`kb/lead/tools/start.sh`). Any agent with `SHOKO_AGENT_GITHUB` unset runs each `git commit`, `git push` or `gh` write as `bash -c '. .claude/tools/agent-github/env.sh && agent_github_env <role> && <command>'`, never piped; the role is its app's (D27): `marketer` for the marketer and its agents, `lead` for every other agent. Backlog: `triager`. Delivery: `implementer`, `reviewer`, `journey-tester`, `merge-gate`, `release`, `researcher`. Reliability: `watch`. Knowledge: `librarian`. How we work: `retro` (`kb/retro/README.md`). Marketing: `marketer`, `post-validator`.
