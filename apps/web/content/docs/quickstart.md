---
title: Quickstart
description: Create an account, add a library, connect your agent, and run a first search.
---

# Quickstart

Four steps. The only part that takes time is the first sync of a large library.

## 1. Create an account

[Sign up]({{web}}/sign-up) in one of two ways. Either way your account comes with an organization, and everything you add below belongs to it.

- **Continue with Google.** Choose your Google account and you are in: no password and no verification email. It works for Gmail addresses and for Google Workspace accounts; with a Google account on any other email address, use email and password. Shoko asks Google only for your name, email address and picture.
- **Email and password.** Open the link we email you in the same browser: it verifies your address and signs you in. Opened on another device, it asks you to choose your password there first. You cannot sign in until the address is verified. Forgot your password? Use **Forgot password?** on the sign-in page.

Both ways open the same account when the address is the same: if you signed up with an email and password, **Continue with Google** with that address signs you in to that account, and we email you that a Google account was added. **Settings**, **Account**, **Ways to sign in** lists the password and every Google account that opens your account; you can remove a Google account there.

## 2. Add a library

A library is one connected source. In the dashboard, open **Libraries** and press **Add library**. The page shows one tile per source, each with a plus: click the tile of yours.

What happens next depends on the source, so follow its page:

- [GitHub](/docs/sources/github) (through the Shoko GitHub App: install it on GitHub, then tick repositories)
- [Linear](/docs/sources/linear)
- [Notion](/docs/sources/notion)
- [Jira](/docs/sources/jira)
- [Confluence](/docs/sources/confluence)

A new GitHub library can be read by every person in the organization; change that on the library's page. For the other sources, **Everyone** is ticked by default under **Who can read it**: untick it and pick groups to narrow it. Owners and admins can always read every library.

The first sync starts right away, then the library syncs on its schedule (daily on the free plan). You can search it while it is still indexing, but results are incomplete until the first sync finishes. The free plan holds {{freeLibraries}} libraries and {{freeMb}} MB of text.

Using Claude Code across several repositories? [Claude Code across many repos](/claude-code-multiple-repos) compares Shoko with Claude Code's own `--add-dir` and with a workspace-root repo.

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

A client connects to one organization. When it asks to connect, Shoko shows a page with the organization it would read. If you are in more than one organization, check **Organization** on that page and change it if needed, then press **Allow**.

When a client connects again:

- If you allowed it in two or more of your organizations, the page comes back every time and you choose the organization again.
- If you allowed it in one organization, and that organization is marked **Current** under **Settings**, **Your organizations**, it reconnects without asking. Otherwise the page comes back.
- A client without a published identity, such as Cursor, reconnects without asking only within 7 days of your last **Allow**. After that the page comes back, and its connection ends 7 days after it was made (see [Cursor](/docs/connect/cursor)).

## 4. Check that it works

Ask your agent to call `list_libraries`. You should see the library you added. If the list is empty, you have not been granted a library yet. Owners and admins can read every library in their organization; other members need a group with a grant. See [Teams and access](/docs/teams-and-access).

Then ask a question your docs can answer, for example "Search Shoko for how we deploy."

If something fails, see [Troubleshooting](/docs/troubleshooting).
