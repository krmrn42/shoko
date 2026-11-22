---
title: Quickstart
description: Create an account, add a library, connect your agent, and run a first search.
---

# Quickstart

Four steps. The only part that takes time is the first sync of a large library.

## 1. Create an account

[Sign up]({{web}}/sign-up) with an email and password, then open the link we email you in the same browser: it verifies your address and signs you in. Opened on another device, it asks you to choose your password there first. Your account comes with an organization. Everything you add below belongs to it. You cannot sign in until the address is verified. Forgot your password? Use **Forgot password?** on the sign-in page.

## 2. Add a library

A library is one connected source. In the dashboard, open **Libraries** and add one.

The fastest way to try Shoko is a public GitHub repository: paste its URL. Nothing needs to be authorized.

For your own content, pick a source and follow its page:

- [GitHub](/docs/sources/github) (public by URL, private and organization repositories through the Shoko GitHub App)
- [Linear](/docs/sources/linear)
- [Notion](/docs/sources/notion)
- [Jira](/docs/sources/jira)
- [Confluence](/docs/sources/confluence)

Under **Who can read it**, **Everyone** is ticked by default: every person in the organization can read the library. Untick it and pick groups to narrow it. Owners and admins can always read every library.

The first sync starts right away, then the library syncs on its schedule (daily on the free plan). You can search it while it is still indexing, but results are incomplete until the first sync finishes. The free plan holds {{freeLibraries}} libraries and {{freeMb}} MB of text.

## 3. Connect your agent

The MCP endpoint is:

```
{{mcp}}
```

The shortest route is to paste this to your agent:

```
Set up the Shoko MCP server for me by following {{web}}/connect.md
```

Or follow the page for your client:

- [Claude on the web and desktop](/docs/connect/claude)
- [Claude Code](/docs/connect/claude-code)
- [ChatGPT](/docs/connect/chatgpt)
- [Cursor](/docs/connect/cursor)
- [VS Code](/docs/connect/vscode)
- [Other MCP clients and headless agents](/docs/connect/other)

Interactive clients sign in with OAuth in a browser. Headless agents use an API key.

## 4. Check that it works

Ask your agent to call `list_libraries`. You should see the library you added. If the list is empty, you have not been granted a library yet. Owners and admins can read every library in their organization; other members need a group with a grant. See [Teams and access](/docs/teams-and-access).

Then ask a question your docs can answer, for example "Search Shoko for how we deploy."

If something fails, see [Troubleshooting](/docs/troubleshooting).
