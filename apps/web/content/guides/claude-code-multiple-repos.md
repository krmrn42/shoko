---
title: Claude Code across many repos: three ways
description: How to make Claude Code see other repositories: --add-dir, a workspace-root repo, or a hosted read-only index over MCP. Trade-offs of each, with sources.
---

# Claude Code across many repos: three ways

By default, Claude Code has access to the files in the folder you start it in. If your code lives in more than one repository, the agent changes one service without knowing how another calls it. Three ways to close that gap, and where each one stops.

## At a glance

|               | 1. `--add-dir`                           | 2. Workspace-root repo                                                                 | 3. Hosted index over MCP (Shoko)                                                                                                                  |
| ------------- | ---------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Setup         | A flag, a command or a settings key      | A parent folder or meta-repo with submodules or a clone script, plus a `CLAUDE.md` map | Tick repositories in a GitHub App, add one MCP link, sign in                                                                                      |
| Best for      | Two or three repos cloned on one machine | A fixed set of repos that change together                                              | Many repos, a whole team, bots without a person's token                                                                                           |
| Misses        | Repos nobody cloned; docs and tickets    | The same, and the map goes stale                                                       | Other branches, uncommitted work, writes; lags by the sync interval                                                                               |
| Extra cost    | No other service to pay                  | No other service to pay, plus upkeep                                                   | Free to {{freeMb}} MB and {{freeLibraries}} libraries, then ${{rateDaily}}, ${{rateHourly}} or ${{rateLive}} per GB a month, ${{minimum}} minimum |
| Freshness     | Your disk                                | Your last pull                                                                         | Every 5 minutes on free; daily, hourly or every 5 minutes on paid                                                                                 |
| Code location | Your machine                             | Your machine                                                                           | Your machine, plus a copy of the text in Shoko's search index (turbopuffer)                                                                       |

## 1. Claude Code's own multi-directory support

Start with `claude --add-dir ../other-repo`, run `/add-dir` inside a session, or list paths under `permissions.additionalDirectories` in a settings file. Claude can then read and edit files there, under the same permission rules as the folder you started in ([permissions](https://code.claude.com/docs/en/permissions#working-directories)).

It grants file access, not configuration. Directories in the settings key load no configuration at all. With `--add-dir` or `/add-dir`, skills, commands and subagents load, but the directory's `CLAUDE.md` loads only if you set `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` ([what loads](https://code.claude.com/docs/en/permissions#additional-directories-grant-file-access-not-configuration)).

Good: built in, always current, and Claude can edit across repos. Limits: Claude Code accepts only a path that exists as a folder ([CLI flags](https://code.claude.com/docs/en/cli-reference#cli-flags)), so every engineer who needs a repository must have it cloned. Relative paths resolve against the folder you start Claude from ([across repositories](https://code.claude.com/docs/en/large-codebases#grant-access-across-packages-or-repositories)), so a committed setting assumes everyone's checkouts sit alike. And it reaches files on disk, not your wiki or tickets.

## 2. A workspace-root repo

This one is a layout you build, not a Claude Code feature. Make a parent folder or a meta-repo. Add the repositories as submodules or with a clone script. Write a root `CLAUDE.md` that says what each repo is and which calls which. Start Claude Code at the root. It loads `CLAUDE.md` files from the working directory and every parent at launch, and each subdirectory's file on demand ([large codebases](https://code.claude.com/docs/en/large-codebases#layer-claude-md-files-by-directory)).

Good: one place, no new vendor, and Claude can read and edit every repo under the root, since all of them sit inside the folder you started in. Limits: the map is prose that someone must keep true, submodule pins fall behind unless someone updates them, every laptop holds every repository, and the checkout grows with each repo you add.

## 3. A hosted read-only index over MCP

Shoko keeps a searchable copy of the text of your repositories and gives your agent one remote MCP link.

1. In Shoko, add a GitHub library: install the Shoko GitHub App on your account or organization and tick the repositories. Each becomes a library. No token is pasted.
2. Run `claude mcp add --transport http shoko {{mcp}}`, then `/mcp` in Claude Code and sign in.
3. The agent gets five read-only tools: `list_libraries`, `glob`, `grep` with line numbers, `search` (keyword, semantic or hybrid) and `read` by line range. `glob`, `grep` and `search` run across every library the agent may read. Nothing is cloned.

Good: repositories are added once for the whole team; each engineer adds the link and signs in. The same tools work over every repo, and a headless bot can use its own API key. Notion, Linear, Jira and Confluence can be added too, each with a pasted API token; Shoko never writes with it.

What it costs and misses, plainly:

- It is an index, not a live query. A library syncs every 5 minutes on the free plan, and daily, hourly or every 5 minutes on paid plans. `list_libraries` shows `last_synced_at`.
- Only the default branch, and only text files up to 1 MB. Lockfiles and dependency or build directories are skipped. Issues, pull requests, submodules and symbolic links are not indexed.
- It reads and never writes.
- It does not mirror GitHub's repository permissions. Anyone granted a library can search all of it.
- A copy of the text is stored at turbopuffer, and Voyage AI computes its embeddings. Shoko is run by one person, has no SOC 2 report and no uptime guarantee.
- Free: {{freeMb}} MB and {{freeLibraries}} libraries, no card. Paid: ${{rateDaily}}, ${{rateHourly}} or ${{rateLive}} per GB of text a month by sync frequency, ${{minimum}} monthly minimum, no seats.

## When not to use Shoko

- Two or three repos on one laptop: use `--add-dir`. It is built in and reads your disk as it is.
- You need writes, other branches or uncommitted changes: use the local checkout.
- You need GitHub's repository permissions mirrored automatically: in Shoko you grant each library to groups yourself.
- Policy forbids a third-party copy of source code.
- Your code is on GitLab, Bitbucket or GitHub Enterprise Server: there is no connector.

The ways combine. Work in the repos you edit, add a close sibling with `--add-dir`, and let the agent search the rest through the index.

## Try it

Add two repositories, give your agent the link, and ask a question that spans both.

[Start free]({{web}}/sign-up)

Questions: {{hello}}
