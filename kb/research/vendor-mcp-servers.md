# Vendor MCP servers: what GitHub, Atlassian, Notion and Linear say about their own

Read: 2026-12-07 (UTC). Source for every row: the vendor's own page or repository, fetched raw with `curl` (not through a summarising tool) and searched as text. No page shows a last-updated date; GitHub's repository shows when each file last changed (below). Re-read before any public claim that depends on these rows; vendors change these pages.

Written for #457, to back the page of #367 (V1 to V16). "Quote" is the sentence as it stands on the page on the date read. "Inference" is mine and is labelled.

Status key: `supported` = the sentence #367 quotes is on the page; `changed` = the page now words it differently.

## Facts quoted from the pages

### GitHub

Repository `github/github-mcp-server`, raw files read 2026-12-07. Last commit touching `README.md`: 2026-11-25 (`7edc2dd`); touching `docs/remote-server.md`: 2026-11-16 (`67d4dc4`).

| # | Status | URL; section | Quote |
|---|---|---|---|
| V1 | supported | https://github.com/github/github-mcp-server ; "Remote GitHub MCP Server" | "The remote GitHub MCP Server is hosted by GitHub and provides the easiest method for getting up and running." |
| V2 | supported | same ; "Use Cases" (bullet "Issue & PR Automation") | "Issue & PR Automation: Create, update, and manage issues and pull requests." |
| V3 | supported | https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md ; "Optional Headers"; "Remote MCP Toolsets" | `X-MCP-Readonly`: Enables only "read" tools. ; "Add `/readonly` to the end of any URL to restrict the tools in the toolset to only those that enable read access." |
| V4 | supported | README ; "Install in other MCP hosts" (the Note after the host list) | "Any host application that supports remote MCP servers should support the remote GitHub server with PAT authentication." |

V3 caution, as in #367: the README's "Read-Only Mode" text is for the local server's `--read-only` flag; it is not cited for the remote server. The same Note as V4 also says "Each MCP host application needs to configure a GitHub App or OAuth App to support remote access via OAuth."

### Atlassian

Page title now "Get started with the Atlassian MCP server" (support.atlassian.com, Atlassian Rovo MCP server / "Atlassian AI Gateway" docs). The server address on the page is `https://mcp.atlassian.com/v2/mcp`.

| # | Status | URL; section | Quote |
|---|---|---|---|
| V5 | supported | https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/ ; "How it works" | "Summarize and search Jira, Jira Service Management, Confluence, Bitbucket, Projects, Goals, and more without switching tools." |
| V6 | supported | same ; "How it works" | "Create and update work items or pages using natural language commands." |
| V7 | supported (exact words) | same ; "Step 2: Authenticate" | "Atlassian MCP is powered by secure OAuth 2.1 authorization, which ensures all actions respect users' existing access controls and permissions." |
| V8 | supported | https://support.atlassian.com/atlassian-rovo-mcp-server/docs/supported-tools/ | `searchJiraIssuesUsingJql (Primary)`: "Search Jira work items using JQL." ; `searchConfluence (Primary)`: "Search Confluence content with CQL." |
| V9 | supported | https://support.atlassian.com/atlassian-rovo-mcp-server/docs/configuring-authentication-via-api-token/ ; intro; "Service account API key (Bearer token)" | "If enabled by your organization admin, authentication via API token lets MCP clients authenticate without an interactive OAuth consent screen." ; "Use this option when you want to authenticate MCP using a service account API key managed by an admin." ; "Service accounts can also use OAuth 2.0 client credentials, which don't require API token authentication." |

Context on the same pages (not in #367): the getting-started page says "Atlassian recently released v2 of Atlassian MCP server" and "On March 1, 2027 any existing utilization of v1 will automatically start to expose and utilize v2 tools." The API-token page also lists personal API tokens with Basic auth, besides service-account keys. No read-only mode was found by searching the getting-started page for "read-only"/"readonly" (not searched on every Atlassian page).

### Notion

`https://developers.notion.com/docs/mcp` redirects to `https://developers.notion.com/guides/mcp/overview` (title "Overview"). Server URL on the pages: `https://mcp.notion.com/mcp`.

| # | Status | URL; section | Quote |
|---|---|---|---|
| V10 | supported | https://developers.notion.com/docs/mcp (now /guides/mcp/overview) ; "What you can do with Notion MCP" | "Notion MCP lets your AI assistant search your workspace, create and edit pages, and manage databases." |
| V11 | supported (exact words) | https://developers.notion.com/guides/mcp/get-started-with-mcp ; "Connect from your AI assistant" | "After you authorize the connection, your AI assistant can read and update content that you can access in the selected workspace." |
| V12 | supported | same ; "FAQs": "Can I use Notion MCP without interactive authorization?" | "Yes, on Business and Enterprise plans. A workspace owner can create an MCP token with New MCP token in the Developer portal. The MCP client sends the token as a bearer token to https://mcp.notion.com/mcp, with no browser sign-in." |

Also on the page, FAQ "Which Notion plans can use Notion MCP?": "Notion MCP works on every plan." and "MCP tokens: Business and Enterprise. Only workspace owners can create them." The same FAQ answer adds that Enterprise workspaces with SAML SSO "can also use enterprise-managed authorization". Not in #367; not claimed.

### Linear

`https://linear.app/docs/mcp`, heading "MCP server".

| # | Status | URL; section | Quote |
|---|---|---|---|
| V13 | supported | https://linear.app/docs/mcp ; "MCP server"; "Setup > General" | "The Linear MCP server has tools available for finding, creating, and updating objects in Linear like issues, projects, and comments" ; "Read-write access is provided through https://mcp.linear.app/mcp by default." |
| V14 | supported | same ; "Setup > General" | "Connect to https://mcp.linear.app/mcp/readonly, which only ever exposes read tools." (one of three listed read-only options; the others are a read-only choice on the consent screen and requesting only the `read` OAuth scope) |
| V15 | supported | same ; "Setup > Team scoping" | "When authenticating you have the option to configure your connection to either have access to all the teams you can access or a subset of teams." Next sentence: "Note that this only applies to team data and not workspace data, which will still be available." |
| V16 | supported | same ; "FAQ": "Can I authenticate with my own API keys or OAuth access tokens?" | "The MCP server supports passing OAuth token and API keys directly in the Authorization: Bearer <yourtoken> header instead of using the interactive authentication flow." |

## Result

All 16 are `supported`; none `changed`, none `not found`. The wording differences from #367's table are only that #367 shortened quotes (V2, V7, V13, V15 are partial sentences of the sentences above), and that the Notion overview moved to a new path.

## Inferences (mine, not on the pages)

- V7 and V11 say actions respect the person's existing access, but both describe the OAuth path. Whether that holds for token paths (V4, V9, V12, V16) is not stated on these pages; do not extend it.
- V15's "teams you can access" scopes team data only; workspace data stays visible, per the next sentence. A claim of "only what the person can see" for Linear needs that caveat.
- V14 and V3 are read-only modes chosen by the client; they are not a property of every connection.

## Not read or not found

- Atlassian and Notion read-only mode, GitHub whose permissions apply to the remote server, vendor pricing and rate limits: not looked for here (out of scope in #457).
