Filed by: marketer, https://claude.ai/code/session_01FFhAckbEqAVM1Q2hpzQtiT

> Superseded 2026-12-02: this text was filed as issue #139; the issue (with its triage criteria) is authoritative. Truth check 2026-12-02: the current titles, descriptions, `site.ts` and `chrome.tsx` line numbers and the four changelog entries it quotes are unchanged on `main`.

# Site wording: titles, meta descriptions, home subhead, closing lines

## Summary

Exact wording for the `<title>` and meta description of 26 public pages, two options for the home subhead (an owner decision), a one-line "Start free" close for the docs, and one line for people who want to talk. Today the home title repeats the brand ("Shoko. Let your agent search your docs. · Shoko"), and the 25 non-home descriptions measure 36 to 103 characters (measured below), too short to tell a searcher, or an agent choosing a tool, what the page gives. Every product claim has a source in the Proof table. Nothing here changes a price, a plan limit or legal text.

## Scope

- In scope: wording only, for the pages in the tables, where it lives, and checkable acceptance criteria.
- **Not in scope: #79's technical items** (canonical URLs, sitemap, robots, structured data, redirects, the og image, `llms.txt`). Only the wording that #79's triage left out is here: the home title and the meta descriptions.
- Not in scope: prices, plan limits and legal content. Legal pages appear only because their descriptions are short; their titles are not broken and stay. The proposed legal descriptions only list the sections each page already has; the owner may veto them.
- Not in scope: page bodies, apart from the closing lines in items 4 and 5.

## Where the wording lives

| Part | Place | Note |
|---|---|---|
| Title template | `apps/web/app/layout.tsx:7` (`template: "%s · Shoko"`); `apps/web/app/(marketing)/layout.tsx:10` sets `default: "Shoko. Let your agent search your docs."` | The root template wraps the marketing default, so the live home title ends in `· Shoko` after a title that already starts with it. Fix: give the home page an absolute title (`title: { absolute: "..." }`) in `apps/web/app/(marketing)/page.tsx` (no metadata of its own today) or change the layout default; do not change the template. |
| Helper | `apps/web/app/(marketing)/_lib/metadata.ts:16-45` (`pageMetadata`) | `title` and `description` feed `<title>`, `og:title`, `og:description` and the Twitter card. With no `description` it falls back to `siteConfig.description` (`_lib/site.ts:44-45`). |
| Pricing, connect, changelog | `pricing/page.tsx:11-14`, `connect/page.tsx:6-9`, `changelog/page.tsx:4-7` (all under `apps/web/app/(marketing)/`) | `connect/page.tsx:8` overrides `content/pages/connect.md:3`; the two differ. The pricing description is built from `pricing.ts` values; keep it generated, do not hard-code the numbers. |
| Docs and legal | `title` and `description` in each `.md` frontmatter, read at `_lib/content.ts:84-85`, passed to `pageMetadata` at `docs/[...slug]/page.tsx:20-22` and `(legal)/[slug]/page.tsx:20-22` | The same `title` is the docs sidebar label and the prev/next label. A longer search title must not become the nav label: add an optional `seoTitle` frontmatter field (falls back to `title`) used only for metadata. That is the implementer's choice; the wording below is what must render in `<title>`. |

## Measured today

Live `<title>` and meta description fetched with `curl` from https://stillshoko.com on 2026-11-27 for `/`, `/pricing`, `/connect`, `/security`, `/changelog`, `/docs/quickstart`, `/docs/tools`, `/docs/connect/claude-code`, `/docs/sources/github`, `/privacy`, `/terms`, `/data-processing`, `/subprocessors`. All match the code and frontmatter, so there is no live/code mismatch. The other docs pages were read from frontmatter only. `/docs` answers 308 to `/docs/quickstart` (`docs/page.tsx`), so it needs no title. Lengths in the tables are `len()` of the text.

## Proposal 1 and 2: titles and meta descriptions

Title: the full `<title>` as it must render (page part plus the ` · Shoko` template; home is absolute). Target at most 60 characters. Description: 120 to 160 characters. Where the page part would add nothing (security, changelog and the four legal pages) the title is kept.

| Page | Current title | Proposed title | Chars | Why |
|---|---|---|---|---|
| `/` | Shoko. Let your agent search your docs. · Shoko | Shoko. Read-only search over your repos and docs for agents | 59 | Brand no longer repeated; says what it is and who it is for. Keeps the headline in the page, not the title. |
| `/pricing` | Pricing · Shoko | Pricing: 100 MB free, then per GB, no seats · Shoko | 51 | Puts the free tier and the no-seat model, the two things a searcher compares, in the title. |
| `/connect` | Connect your agent · Shoko | Connect your agent with one MCP link · Shoko | 44 | Says the outcome (one MCP link) instead of the page type. |
| `/security` | Security and data handling · Shoko | Security and data handling · Shoko | 34 | Already specific. Keep. |
| `/changelog` | Changelog · Shoko | Changelog · Shoko | 17 | Short and conventional. Keep. |
| `/docs/quickstart` | Quickstart · Shoko | Quickstart: add a library, connect your agent · Shoko | 53 | Names the steps. |
| `/docs/billing` | Billing · Shoko | Billing: how Shoko charges per GB of text · Shoko | 49 | Says the unit (per GB of text). |
| `/docs/sync-and-limits` | Sync and limits · Shoko | Sync frequency and limits · Shoko | 33 | Names both topics on the page. |
| `/docs/teams-and-access` | Teams and access · Shoko | Teams, groups and access · Shoko | 32 | Uses the terms on the page. |
| `/docs/tools` | Tools reference · Shoko | Tools reference: glob, grep, search, read · Shoko | 49 | Names the tools an agent looks for. |
| `/docs/troubleshooting` | Troubleshooting · Shoko | Troubleshooting sign-in, sync and search · Shoko | 48 | Names the three families of problems. |
| `/docs/connect/claude-code` | Claude Code · Shoko | Claude Code: connect over MCP · Shoko | 37 | Client name first, action second. |
| `/docs/connect/claude` | Claude on the web and desktop · Shoko | Claude on the web and desktop: add a connector · Shoko | 54 | Client name first, action second. |
| `/docs/connect/chatgpt` | ChatGPT · Shoko | ChatGPT: add a custom MCP server · Shoko | 40 | Client name first, action second. |
| `/docs/connect/cursor` | Cursor · Shoko | Cursor: add Shoko with mcp.json · Shoko | 39 | Client name first, action second. |
| `/docs/connect/vscode` | VS Code · Shoko | VS Code: add Shoko as an MCP server · Shoko | 43 | Client name first, action second. |
| `/docs/connect/other` | Other MCP clients and headless agents · Shoko | Other MCP clients and headless agents · Shoko | 45 | Already specific. Keep. |
| `/docs/sources/github` | GitHub · Shoko | Index GitHub repositories for your agent · Shoko | 48 | Source name first, what the reader gets second. |
| `/docs/sources/confluence` | Confluence · Shoko | Index Confluence pages for your agent · Shoko | 45 | Source name first, what the reader gets second. |
| `/docs/sources/jira` | Jira · Shoko | Index Jira issues for your agent · Shoko | 40 | Source name first, what the reader gets second. |
| `/docs/sources/linear` | Linear · Shoko | Index Linear issues for your agent · Shoko | 42 | Source name first, what the reader gets second. |
| `/docs/sources/notion` | Notion · Shoko | Index Notion pages for your agent · Shoko | 41 | Source name first, what the reader gets second. |
| `//privacy` | Privacy policy · Shoko | Privacy policy · Shoko | 22 | Legal title, not broken. Keep. |
| `//terms` | Terms of service · Shoko | Terms of service · Shoko | 24 | Legal title, not broken. Keep. |
| `//data-processing` | Data processing summary · Shoko | Data processing summary · Shoko | 31 | Legal title, not broken. Keep. |
| `//subprocessors` | Subprocessors · Shoko | Subprocessors · Shoko | 21 | Legal title, not broken. Keep. |

| Page | Current description (chars) | Proposed description (chars) | Source file:line |
|---|---|---|---|
| `/` | Shoko gives AI agents read-only search over a team's GitHub, Confluence, Jira, Notion and Linear through one remote MCP server. (127) | Read-only search for AI agents over your team's GitHub repos, Notion, Linear, Jira and Confluence, through one remote MCP link. Free up to 100 MB, no seats. (156) | `apps/web/app/(marketing)/layout.tsx:11` (default, `_lib/site.ts:44-45`) |
| `/pricing` | Per GB of extracted text per month: $5 daily, $8 hourly, $12 every five minutes. 100 MB free. No seats. (103) | Per GB of extracted text per month, not per seat: $5 daily sync, $8 hourly, $12 every five minutes. $5 monthly minimum. 100 MB and 3 libraries free. (148) | `apps/web/app/(marketing)/pricing/page.tsx:12-13` |
| `/connect` | Give your agent one link. It reads the instructions and sets itself up. (71) | Give your agent one MCP link. It reads the setup instructions and connects with OAuth or an API key, then searches your libraries read-only. (140) | `apps/web/app/(marketing)/connect/page.tsx:7-8` |
| `/security` | What Shoko does to protect your data, what it does not do, and how to report a problem. (87) | Read-only access to sources, encrypted tokens, where your text is stored, deletion, what Shoko does not have (no SOC 2) and how to report a problem. (148) | `apps/web/content/pages/security.md:2-3` |
| `/changelog` | What changed in Shoko, newest first. (36) | What changed in Shoko, newest first, with dates: new features, sign-in options, the MCP endpoint and changes to the legal pages. (128) | `apps/web/app/(marketing)/changelog/page.tsx:5-6` |
| `/docs/quickstart` | Create an account, add a library, connect your agent, and run a first search. (77) | Create an account, add a library, connect your agent over MCP and run a first search. Four steps, free to start, no card needed. (128) | `apps/web/content/docs/quickstart.md:2-3` |
| `/docs/billing` | How Shoko charges: per GB of extracted text per month, by sync frequency, with a $5 minimum. (92) | How Shoko charges: per GB of extracted text per month by sync frequency, with a $5 monthly minimum, no seat fees, and a free plan of 100 MB. (140) | `apps/web/content/docs/billing.md:2-3` |
| `/docs/sync-and-limits` | How often libraries sync, what is skipped, what happens at the free limit, and how deletion works. (98) | How often libraries sync (daily, hourly or every 5 minutes), what is skipped, what happens at the free limit, and how deletion works. (133) | `apps/web/content/docs/sync-and-limits.md:2-3` |
| `/docs/teams-and-access` | Roles, groups, agent identities and grants, and what Shoko does not copy from your sources. (91) | Roles, groups, agent identities and grants: who can search which library, how access works per library, and what Shoko does not copy from sources. (146) | `apps/web/content/docs/teams-and-access.md:2-3` |
| `/docs/tools` | The five read-only tools Shoko gives your agent, their arguments, and what they return. (87) | The five read-only tools Shoko gives your agent: list_libraries, glob, grep, search and read. Their arguments, limits and what each returns. (140) | `apps/web/content/docs/tools.md:2-3` |
| `/docs/troubleshooting` | Fixes for sign-in loops, empty library lists, failed syncs and missing results. (79) | Fixes for sign-in loops, empty library lists, failed syncs and missing search results, with the exact messages you may see and what to do next. (143) | `apps/web/content/docs/troubleshooting.md:2-3` |
| `/docs/connect/claude-code` | Add Shoko to Claude Code with one command, using OAuth or an API key. (69) | Add Shoko to Claude Code with one command, using OAuth in the browser or an API key for an unattended agent. Endpoint, steps and a check that it works. (151) | `apps/web/content/docs/connect/claude-code.md:2-3` |
| `/docs/connect/claude` | Add Shoko as a custom connector in Claude. (42) | Add Shoko to Claude as a custom connector: the endpoint to paste, steps for Free, Pro and Max and for Team and Enterprise, and a check that it works. (149) | `apps/web/content/docs/connect/claude.md:2-3` |
| `/docs/connect/chatgpt` | Add Shoko to ChatGPT as a custom MCP server. (44) | Add Shoko to ChatGPT as a custom MCP server over streaming HTTP with OAuth: the endpoint, the steps, and what your plan or workspace may restrict. (146) | `apps/web/content/docs/connect/chatgpt.md:2-3` |
| `/docs/connect/cursor` | Add Shoko to Cursor with an mcp.json entry, using OAuth or an API key. (70) | Add Shoko to Cursor with an mcp.json entry, using OAuth or an API key. The endpoint, a config example for each, and how to check that it connects. (146) | `apps/web/content/docs/connect/cursor.md:2-3` |
| `/docs/connect/vscode` | Add Shoko to VS Code with an mcp.json entry or the command line. (64) | Add Shoko to VS Code with an mcp.json entry or the command line, using OAuth or an API key. The endpoint, a config example and how to check it works. (149) | `apps/web/content/docs/connect/vscode.md:2-3` |
| `/docs/connect/other` | Connect any MCP client, or an unattended agent, using OAuth or an API key. (74) | Connect any MCP client, or an unattended agent, to Shoko using OAuth or an API key: the endpoint, a generic configuration, and how to check that it works. (154) | `apps/web/content/docs/connect/other.md:2-3` |
| `/docs/sources/github` | Index GitHub repositories through the Shoko GitHub App. No token, read-only. (76) | Index GitHub repositories through the Shoko GitHub App: tick repositories, no token to paste, read-only. How syncing works and who can search the library. (154) | `apps/web/content/docs/sources/github.md:2-3` |
| `/docs/sources/confluence` | Index Confluence Cloud pages with an Atlassian API token. (57) | Index Confluence Cloud pages with an Atlassian API token so your agent can search them read-only. How to create the token, what is indexed and who can read it. (159) | `apps/web/content/docs/sources/confluence.md:2-3` |
| `/docs/sources/jira` | Index Jira Cloud issues and comments with an Atlassian API token. (65) | Index Jira Cloud issues and comments with an Atlassian API token so your agent can search them read-only. How to create the token and what gets indexed. (152) | `apps/web/content/docs/sources/jira.md:2-3` |
| `/docs/sources/linear` | Index Linear issues, projects and documents with a personal API key. (68) | Index Linear issues, projects and documents with a personal API key so your agent can search them read-only. Create the key, pick teams, see what is indexed. (157) | `apps/web/content/docs/sources/linear.md:2-3` |
| `/docs/sources/notion` | Index Notion pages with an internal integration secret. (55) | Index Notion pages with an internal integration secret so your agent can search them read-only. Create the integration, share pages, see what is indexed. (153) | `apps/web/content/docs/sources/notion.md:2-3` |
| `//privacy` | What Shoko collects, why, who processes it, and your rights. (60) | What Shoko collects and does not collect, why, who processes it and where, how long it is kept, your rights, cookies and security measures. (139) | `apps/web/content/pages/privacy.md:2-3` |
| `//terms` | The terms that apply when you use Shoko. (40) | The terms that apply when you use Shoko: your account and content, acceptable use, plans and fees, cancelling and deleting, warranty, liability, governing law. (159) | `apps/web/content/pages/terms.md:2-3` |
| `//data-processing` | How Shoko processes your source content on your behalf. (55) | How Shoko processes your source content on your behalf: roles, what is processed and why, subprocessors, security measures, deletion and return, and incidents. (159) | `apps/web/content/pages/data-processing.md:2-3` |
| `//subprocessors` | The companies that process data on Shoko's behalf, what for, and where. (71) | The companies that process data on Shoko's behalf, what each one does and where, with each vendor's training and retention terms for your content. (146) | `apps/web/content/pages/subprocessors.md:2-3` |

The pricing description is the current template with the same numbers, reworded: it must keep reading them from `pricing.ts` (`frequencies[n].rate`, `pricing.minimumMonthly`, `pricing.freeMegabytes`, `pricing.freeLibraries`) so a price change cannot leave it stale. The pricing title's "100 MB" is built from `pricing.freeMegabytes` the same way, and so is "100 MB" in the home description and in `siteConfig.description` (which `llms.txt` also prints, `llms.txt/route.ts`). If the owner changes a price, plan limit or the free tier, the description changes with it; no number here is a proposal.

## Proposal 3: home subhead (Decision for the owner)

**Decision for the owner.** D1 in `kb/decisions.md:7` fixes the headline "Let your agent search your docs." and it stays in both options. Only the subhead (`apps/web/app/(marketing)/_lib/site.ts:43`, today: "GitHub, Confluence, Jira, Notion, Linear. Read-only. One link.") changes. `kb/marketing/messaging.md` proposes making it carry "every repo", because GitHub is the path proven in production. Both options keep the headline and the three facts that are checkable today: repositories and docs, read-only, one link.

| Option | Subhead | Chars | Note |
|---|---|---|---|
| A (recommended) | Every repo you add, plus your docs. Read-only. One link. | 56 | "you add" keeps it true: Shoko reads only the repositories ticked in the GitHub App (`kb/decisions.md` D24, D25). Sources list stays in the Sources section of the home page. |
| B (the wording in `messaging.md`) | Every repo and doc your team has. Read-only. One link. | 54 | Shorter, but "has" can read as automatic discovery of every repository, which Shoko does not do. Use only if the owner accepts that reading. |

If neither is chosen, the current subhead stays and nothing else in this issue depends on it. `siteConfig.description` (`_lib/site.ts:44-45`) is used as the home description fallback and is replaced by the home description above; it should be updated to the same text so the two cannot drift.

## Proposal 4: "Start free" closing line

Text, one line, last line of each file, after the existing last paragraph. `{{web}}`, `{{freeMb}}` and `{{freeLibraries}}` are placeholders the docs already fill (`apps/web/content/docs/quickstart.md:12`, `sync-and-limits.md:57-58`), so the line cannot drift from the plan. Renders as "Start free: 100 MB and 3 libraries, daily sync, no card. Sign up."

```
Start free: {{freeMb}} MB and {{freeLibraries}} libraries, daily sync, no card. [Sign up]({{web}}/sign-up).
```

| Files | Fits because |
|---|---|
| `apps/web/content/docs/quickstart.md` (end of file, after "If something fails") | A reader who read all four steps without signing up gets the price of trying. |
| `apps/web/content/docs/connect/{claude-code,claude,chatgpt,cursor,vscode,other}.md` (end of each) | The reader arrived from a client's name and has no account yet. |
| `apps/web/content/docs/sources/{github,confluence,jira,linear,notion}.md` (end of each, after "Permissions") | Same reader, same moment. |

Not added to `apps/web/content/pages/connect.md`: it is written for an AI agent, which cannot sign up; agent text carries no persuasion (shoko-docs).

## Proposal 5: a line for people who want to talk

Text (58 characters), plain text with a `mailto:` link on the address:

```
Questions before you start? Write to hello@stillshoko.com.
```

Where: (1) at the end of the Pricing section on the home page (`apps/web/app/(marketing)/page.tsx`, the section that quotes the price); (2) at the bottom of `apps/web/app/(marketing)/pricing/page.tsx`, under the existing content, not in `content/pages/pricing.md`. The footer already lists the address (`apps/web/app/(marketing)/_components/chrome.tsx:108`); read it from `siteConfig.contact.hello` (`_lib/site.ts:48`), do not hard-code it. No call, demo or setup call is offered: the product is self-serve.

## Proof

Every factual phrase in the proposal, with where it can be checked. Vocabulary follows `kb/marketing/messaging.md` (no "real-time", "permission-aware", "knowledge base", "AI-powered", "enterprise search").

| Phrase | Used in | Proof |
|---|---|---|
| read-only search | home title and description, tools, sources | `apps/web/content/pages/security.md:12` (every tool is read-only and annotated so); `packages/mcp-tools/src/server.ts:97` (`readOnlyHint: true`); `apps/web/content/docs/tools.md:8` |
| repos and docs; GitHub, Notion, Linear, Jira and Confluence | home description, source titles | `apps/web/app/(marketing)/_lib/site.ts:44-45`; one page per source in `apps/web/content/docs/sources/`; `kb/launch/copy.md` claims table (5 sources, GitHub via the app) |
| one remote MCP link / one MCP link | home, connect | `kb/decisions.md` D11 (single endpoint `https://mcp.stillshoko.com/mcp`); `apps/web/content/pages/connect.md` |
| Free up to 100 MB, 3 libraries free, no card, $5 monthly minimum | home, pricing, closing line | `apps/web/content/pages/pricing.md:18` (rendered from `FREE_TIER`, `_lib/pricing.ts:37-38`); `apps/web/content/docs/billing.md` (free plan, no card) |
| no seats | home, pricing, billing | `apps/web/content/pages/pricing.md:25` |
| $5 daily sync, $8 hourly, $12 every five minutes, per GB of extracted text per month | pricing description | `apps/web/content/pages/pricing.md:12-16` (rates read from `PRICE_CENTS_PER_GB_MONTH`); `packages/billing/src/setup.ts:71` |
| $5 monthly minimum | billing description | `apps/web/content/pages/pricing.md:19` (`{{minimum}}`); `apps/web/content/docs/billing.md`; current billing description already says it |
| connects with OAuth or an API key (a person completes the OAuth sign-in; the agent does not) | connect, client pages | `apps/web/content/pages/connect.md:19-20`; `apps/web/content/docs/connect/other.md` (sections "Interactive clients", "Headless agents: API keys") |
| encrypted tokens; where your text is stored; no SOC 2 | security description | `apps/web/content/pages/security.md:51` (AES-256-GCM), `:59` ("Where your data lives"), `:79` ("What we do not have") |
| deletion | security description | `apps/web/content/pages/security.md:61-67` ("Deletion") |
| the five read-only tools: list_libraries, glob, grep, search, read | tools description, quickstart | `apps/web/content/docs/tools.md:3,8` and headings at lines 26, 63, 102, 154, 197 |
| daily, hourly or every 5 minutes | sync description | `apps/web/content/docs/sync-and-limits.md` (Frequency table) |
| access per library; roles, groups, agent identities, grants | teams description | `apps/web/content/docs/teams-and-access.md:8-13` |
| Free, Pro and Max; Team and Enterprise; custom connector; check | claude page | `apps/web/content/docs/connect/claude.md:16,30,40` and the opening paragraph |
| streaming HTTP with OAuth; plan or workspace may restrict it | chatgpt page | `apps/web/content/docs/connect/chatgpt.md:8` |
| mcp.json entry; command line; config example; check | cursor and vscode pages | section headings in `apps/web/content/docs/connect/cursor.md` (16, 30, 53) and `vscode.md` (14, 22, 65) |
| tick repositories, no token to paste, read-only | github page | `apps/web/content/docs/sources/github.md:10-12`; `kb/decisions.md` D24, D25; `apps/web/content/pages/security.md:40` (two permissions: contents and metadata read) |
| Atlassian API token; personal API key; internal integration secret | confluence, jira, linear, notion pages | frontmatter and "Get an ..." sections of the four files in `apps/web/content/docs/sources/` |
| what is skipped, what is indexed, who can read it | source descriptions | headings "What gets indexed", "What is skipped", "Permissions" in each source file |
| legal descriptions (sections listed) | privacy, terms, dpa, subprocessors | headings of `apps/web/content/pages/{privacy,terms,data-processing,subprocessors}.md` (section list read 2026-11-27); no new claim |
| Every repo you add (subhead A) | home subhead | `kb/decisions.md` D24 and D25: repositories are chosen in the GitHub App, never discovered |
| hello@stillshoko.com | contact line | `apps/web/app/(marketing)/_lib/site.ts:48`; footer `chrome.tsx:108` |
| Changelog: newest first, dated; features, sign-in, MCP endpoint, legal pages | changelog description | `apps/web/app/(marketing)/_lib/changelog.ts:1` (newest first); the four entries on `origin/main` 1e9fa7c are Google sign-in (two), the new domains and MCP endpoint with the operator's name in the legal pages, and the site launch. No entry is a fix, so the first draft's "features and fixes" was dropped |

## Acceptance criteria

Each is checkable with `curl -s <url> | grep -o '<title>[^<]*</title>\|<meta name="description"[^>]*>'` after deploy, or in the repo.

1. The home `<title>` is exactly the proposed text and does not contain the brand twice; every other `<title>` equals the "Proposed title" column. No title is longer than 60 characters.
2. Every meta description equals the proposed text and is 120 to 160 characters (check with a test or script over the rendered pages).
3. The docs sidebar and prev/next labels are unchanged (the longer titles do not leak into navigation).
4. `og:title` and `og:description` follow the new title and description (same `pageMetadata` path).
5. The pricing title and description, the home description and `siteConfig.description` read rates, the minimum, free MB and free libraries from `pricing.ts`; no number is hard-coded; the existing `pricing` test passes.
6. The "Start free" line is the last line of the 12 files named in Proposal 4 and its link resolves to `/sign-up`; `marketing-links` test passes. It is not in `content/pages/connect.md`.
7. The contact line appears on the home page and the pricing page with a working `mailto:` link, takes the address from `siteConfig.contact.hello`, and contains no offer of a call, demo or setup call.
8. The subhead is changed only if the owner chose A or B in the issue thread; the headline is unchanged either way.
9. No price, plan limit or legal body text is edited; `git diff` shows only metadata strings, frontmatter and the lines above.
10. #79's technical items are untouched by this change.

## Not verified

- Whether `hello@stillshoko.com` receives and is read: only its presence in code and footer was checked. The owner should confirm the mailbox before the line ships.
- The home page copy under the Pricing section was not rendered in a browser; the placement in Proposal 5 is by file, not by screenshot.
- How Google or other search engines will display the new titles and descriptions (they may rewrite them); length targets are by character count, not pixel width.
- Descriptions of the client pages (Claude, ChatGPT, Cursor, VS Code) say what the page contains; they make no claim that the client works. Only Claude Code has been run against production (`kb/infra.md`); the other clients are documented from vendor docs and untested by us, and nothing here says otherwise.
- Legal descriptions only list existing section headings. The owner may prefer to keep the short originals.
- Live pages not fetched individually (read from frontmatter, which matched every page that was fetched): billing, sync-and-limits, teams-and-access, troubleshooting, the other connect pages, the other source pages.
