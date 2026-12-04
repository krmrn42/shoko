Filed by: marketer, https://github.com/krmrn42/shoko/blob/main/kb/marketing/plan.md (daily run 2026-12-04, plan item M-030)

## Why

`llms.txt` tells an AI agent what Shoko is and where its MCP endpoint is. It does not tell the agent when Shoko is the right tool and when it is not. The file is linked from the site footer (`apps/web/app/(marketing)/_components/chrome.tsx:78`) and from `connect.md` (`apps/web/content/pages/connect.md:138`). Today it holds the title, a one-line blockquote with the summary, the five tools and the MCP endpoint (`apps/web/app/(marketing)/llms.txt/route.ts:22`), then link lists. The facts an agent needs to pick or skip Shoko are spread over `connect.md`: the tools only read, results come from an index that lags, and `list_libraries` shows what it may read. This issue puts them in one short block at the top of `llms.txt`. Marketing item M-030.

Line numbers are on `main` at `aa31c71`.

## Proposal: a "When to use Shoko" block in llms.txt

**What changes.** `apps/web/app/(marketing)/llms.txt/route.ts` gets one detail block after the blockquote line (`> ${siteConfig.description} …`) and before `## Set up`. It uses an H3 heading. llmstxt.org reserves H1 and H2: H2 sections are file lists of links, while detail blocks between the blockquote and those sections may use "paragraphs, lists, code blocks, or H3+ subheadings" (llmstxt.org, read 2026-12-04). Nothing else in the file changes.

**Proposed text:**

    ### When to use Shoko

    - Use Shoko when a question needs a team's repositories or docs that the team added to Shoko as libraries, such as repositories other than the one you run in. You do not need to clone them.
    - Its tools only read. Do not use Shoko to change anything in a source.
    - Shoko searches an index, not the source itself. The index lags the source by up to the sync interval (a day, an hour or 5 minutes), and a deleted document can take up to a day to leave it. `list_libraries` shows each library's `status` and `last_synced_at`. When the answer must match the source as it is right now, query the source directly.
    - `list_libraries` shows the libraries you may read. If it is empty, ask an admin of the team's Shoko organization to grant you one.

**Source of every claim:**

| Claim | Source |
|---|---|
| Libraries are the team's connected sources; Shoko covers repositories other than the one the agent runs in; no clone | `packages/mcp-tools/src/tools/list-libraries.ts:20` ("List the libraries (connected data sources) you can read."); `connect.md:8`; `kb/marketing/messaging.md:33` ("Shoko lets it grep the others without cloning them."), `:69` |
| The tools only read | `connect.md:15` ("All read-only."); `packages/mcp-tools/src/server.ts:97` (`readOnlyHint: true`, set for every tool in the loop at `:87`); `kb/launch/copy.md:102` |
| An index that lags by the sync interval, with the three intervals | `connect.md:136` ("Shoko is a search index and lags the source by up to the sync interval (a day, an hour or 5 minutes)."); `messaging.md:36`; `copy.md:120` |
| A deletion can take up to a day | `copy.md:119` ("deletions at the source can take up to a day"); `apps/web/content/pages/security.md:67`; D14a (`kb/decisions.md:61`) |
| `list_libraries` returns `status` and `last_synced_at` | `connect.md:106` |
| `list_libraries` shows what you may read; empty means ask an admin | `connect.md:106`, `:123`, `:133`; `packages/mcp-tools/src/libraries.ts:73` ("You cannot read any library yet. Ask an admin of your Shoko organization to grant you one."); D17 (`kb/decisions.md:69`): owners and admins read every library, members and agent identities read what their groups are granted |

"Query the source directly" is advice, not a product claim. The text names no source, no client and no AI product. The blockquote above it already names the five sources, and this issue leaves the blockquote alone.

**Done when:**
- `GET /llms.txt` shows `### When to use Shoko` and its four lines after the blockquote and before `## Set up`. The text is the one above, or a reviewed edit that keeps each claim's source. No new H2 is added.
- A test in `apps/web/test/` calls the route's `GET` and asserts the heading sits between the blockquote and `## Set up` and is H3 (PR #358's `apps/web/test/problem-pages.test.ts` calls the same route this way). `marketing-links` does not check `route.ts` files (`apps/web/test/marketing-links.test.ts:76`), so this test is the only check.
- The PR shows `GET /llms.txt` from the running app, and the web tests pass (`shoko-docs`, "Check against the running product").

## Not in this issue

- #79 (technical SEO): sitemap `lastmod`, JSON-LD, per-page OG images, `noindex`, redirects, `/index.md`. It does not touch `llms.txt`.
- PR #358 (open): adds a `## Guides` file list between `## Documentation` and `## Pricing, security and legal`. Its hunks in `route.ts` are apart from this block, but they move the cited lines down by 4 (and `chrome.tsx:78` by 1). If both are open at once, whichever merges second updates its branch.
- #362, open question 3: whether `/changelog` goes in `llms.txt`. Not decided here.
- #139: it rewrites `siteConfig.description` (`apps/web/app/(marketing)/_lib/site.ts:44-45`), which the `llms.txt` blockquote prints (`route.ts:22`). This issue changes neither, and its text does not depend on that wording.
- #76 and `server.json`: this issue does not touch the registry entry, DNS or `server.json`. Serving `server.json` on the site is not proposed. No client or crawler is known to read it there. `connect.md` already gives an agent the endpoint and how to sign in, which `server.json` lacks. The registry (#76) and the planned public repository (M-004) are the places that publish it.
- MCP Server Cards (not proposed). SEP-2127, "MCP Server Cards - HTTP Server Discovery", has status Final on the Extensions Track, created 2026-01-21. It keeps the normative format in `modelcontextprotocol/experimental-ext-server-card`. That repository's README says "Experimental. This work is for prototyping and feedback only, and is not an accepted or official MCP extension", and calls the v1 shape "still pre-release". Its `docs/discovery.md` is marked "Protocol Revision: draft". There, a server MAY host its card at `<streamable-http-url>/server-card` (for Shoko, `https://mcp.stillshoko.com/mcp/server-card`, a change to the MCP service, not the site). `/.well-known/mcp/server-card` was considered and not recommended. Domain-level discovery goes through an AI Catalog, which a host MAY publish at `/.well-known/ai-catalog.json`. All read 2026-12-04. Marketing will propose a card once the extension repository says it is accepted.
