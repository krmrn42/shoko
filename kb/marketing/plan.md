# Marketing plan

Purpose: the goal, the next 30 days week by week, and the backlog the marketer picks from each run.
Last reviewed: 2026-11-26

Who and what: `audience.md`, `messaging.md`, `channels.md`. Day-90 decision rules stay as written in `kb/research/go-to-market.md` 5.2 (day 0 = the registry publish).

## Goal tree

```mermaid
flowchart TD
  NS["North star: paying organizations<br/>(active Stripe subscription, not the owner's)"]
  NS --> L1["Orgs at a free limit<br/>(3 libraries, 100 MB, or asked for hourly)"]
  NS --> L2["Upgrade starts (Checkout opened)"]
  L1 --> A["Activated orgs<br/>(a non-list_libraries tool call within 7 days)"]
  A --> S["Verified sign-ups, by ref"]
  A --> Q["First library Ready without error"]
  S --> V["Visits to stillshoko.com and connect.md"]
  S --> D["Listings live (registry, Claude directory, others)"]
  S --> C["Conversations started<br/>(warm notes answered, community answers)"]
```

## Targets for 2026-12-26 (inference; there is no baseline yet)

| Measure | Target | Read from |
|---|---|---|
| Paying organizations (not the owner) | 1 | Stripe; `subscriptions` |
| Activated organizations | 6 | `kb/launch/first-week.md` query 5 |
| Verified sign-ups | 20 | query 1 |
| Listings live | 4 (registry, Claude directory, 2 secondary) | each listing URL |
| Orgs that hit a free limit | 2 | `libraries.status = 'limit_reached'` or 3 libraries |

All funnel reads need N-04 (`needs.md`); until then the owner reports the numbers weekly.

## 30 days, by week

| Week | Dates | Focus | Done when |
|---|---|---|---|
| 1 | 2026-11-27 to 12-03 | Launch step 12. Owner: registry publish (M-001), test the tools in claude.ai and submit to the Claude directory (M-002, M-003). Agent: fix obsolete launch copy (M-012), draft the warm list criteria and note (M-009), first owner-decision batch (M-018; M-019 is decided). | `com.stillshoko/shoko` in the registry; Claude submission has a status; launch step 12 🚧 |
| 2 | 12-04 to 12-10 | Public repo `stillshoko/mcp` (M-004), then awesome-remote-mcp-servers, mcp.so, Cursor (M-005 to M-007). Owner sends 10 warm notes. Agent finds 20 threads and drafts answers (M-010); rules recorded for 4 subreddits (M-011). | 3 secondary listings submitted; 10 notes sent; answers drafted |
| 3 | 12-11 to 12-17 | Post answers (persona, after `post-validator` PASS). First two problem pages (M-013). Home page proposals as an issue (M-014). Weekly funnel review (M-022). | 2 pages merged; first sign-ups with `ref`; review in `metrics.md` |
| 4 | 12-18 to 12-24 | Remaining problem pages; one showcase post in r/ClaudeCode or the MCP Discord once the Claude listing is live. No Show HN or launch posts 12-21 to 01-01 (holiday traffic, inference). Decide on the demo (M-016). | Week-4 review against A1 to A6 (`audience.md`); next 30 days drafted |
| +2 days | 12-25 to 12-26 | Review only. | Targets table filled with actuals |

## Backlog

Status labels: ✅ Done, 🚧 In progress, ❌ Not started. Only M-012 and M-019 have moved; M-001's `server.json` is ready and was validated 2026-11-22 (`kb/launch/listings.md`).

| id | item | channel | status | blocked-by | done-when |
|---|---|---|---|---|---|
| M-001 | Publish `com.stillshoko/shoko` to the Official MCP Registry (launch step 12, first row) | Registry | ❌ Not started | Owner: add the `v=MCPv1` TXT line to the apex record set in Route 53, run `mcp-publisher` (issue #76) | Registry search returns it; `kb/launch-checklist.md` step 12 shows 🚧 |
| M-002 | Test all five tools as a custom connector in claude.ai (web), record the result | Claude directory | ❌ Not started | Owner: paid Claude plan account | Each tool called once from claude.ai; result in `log.md` |
| M-003 | Draft and submit the Claude Connectors Directory listing (name, one-liner, description, use cases, data handling) | Claude directory | ❌ Not started | M-002; owner submits from the portal (company contact, icon) | Portal shows the submission; Community listing live |
| M-004 | Draft contents of public repo `stillshoko/mcp`: README, `server.json`, `.mcp.json`, changelog | Directories | ❌ Not started | Owner: create the repo in the `stillshoko` GitHub org (N-10; the marketer creates no accounts) | Repo public with the drafted files |
| M-005 | Pull request to jaw9c/awesome-remote-mcp-servers | Directories | ❌ Not started | M-001; persona GitHub account (N-05); guidelines read and quoted in `log.md` | PR opened, then merged |
| M-006 | Submit to mcp.so (standard, not the $39 option) | Directories | ❌ Not started | M-004; persona account (N-05); guidelines read and quoted in `log.md` | Listing URL saved |
| M-007 | Submit to the Cursor directory | Directories | ❌ Not started | M-004, M-015 (Cursor tested) | Listing URL saved |
| M-008 | Check whether Glama and Smithery list Shoko after M-001; list only if $0 and fits | Directories | ❌ Not started | M-001 | Decision recorded in `channels.md` |
| M-009 | Warm list: criteria (segment 1 or 2), a 5-line note per person, a tracking sheet without personal data in the repo | Warm network | ❌ Not started | Owner: names 10 to 20 people and sends | 10 notes sent; replies counted in `metrics.md` |
| M-010 | Find 20 open questions where Shoko answers the question (r/ClaudeCode, r/ClaudeAI, r/mcp, MCP Discord, vendor MCP repos); draft answers in `drafts/` | Communities | ❌ Not started | Persona accounts (N-05); each post passes `post-validator` and goes in `posts.md` | 20 drafts; posted ones linked in `log.md` |
| M-011 | Record the self-promotion rule of r/ClaudeCode, r/ClaudeAI, r/mcp, r/cursor in `channels.md` | Communities | ❌ Not started | Owner or a browser session (Reddit is not fetchable from the agent) | 4 rules quoted with dates |
| M-012 | Fix obsolete facts in `kb/launch/copy.md` and `first-week.md` (gap list in `messaging.md`); marketing owns `kb/launch/**`, fixed by a subagent | Copy | 🚧 In progress | none | PR merged |
| M-013 | Problem pages for Claude Code: all repos, + Notion, + Linear, + Confluence, + Jira, API-key agents | SEO/GEO | ❌ Not started | Copy by `marketing` issue; owner merges and deploys (site change) | 6 pages live, in sitemap and `llms.txt` |
| M-014 | Open a `marketing` issue with the home-page proposals in `messaging.md` | Site | ❌ Not started | Owner decides subhead (D1) | Issue filed; owner's decision recorded |
| M-015 | Test Cursor and VS Code as clients against production | Product proof | ❌ Not started | Owner: client accounts, or approval for the agent to run them | Result in `log.md`; copy updated only for passing clients |
| M-016 | Propose a no-signup demo (public library of Shoko's docs, read-only) as a `marketing` issue | Show HN prerequisite | ❌ Not started | Owner: approve product work | Issue filed with scope and cost |
| M-017 | Show HN facts sheet; Show HN is an engineering community, so the owner may post under their own name when the marketer recommends it (email rule d) | HN | ❌ Not started | M-016 shipped; owner posts; not 12-21 to 01-01 | Posted, or a written no with reason |
| M-018 | Owner decision: free-tier embedding cap vs the $20 budget before driving traffic (see Risks; issue #81) | Guardrail | ❌ Not started | Owner decision (still open) | Decision in `guardrails.md` |
| M-019 | Owner decision: a monthly marketing budget, and identities to post under | Guardrail | ✅ Done 2026-11-26 | none: no standing budget (per-campaign by email); persona identity | Recorded in `guardrails.md` |
| M-020 | Weekly build-in-public post from the changelog | Social | ❌ Not started | N-05 (persona accounts) | 4 posts validated and posted by the persona |
| M-021 | ChatGPT apps directory: route, test account, video, ZIP | Directories | ❌ Not started | Code change by `marketing` issue (`apps/mcp` or `apps/web`); owner verification with OpenAI | Submitted |
| M-022 | Weekly funnel review in `metrics.md` | Measurement | ❌ Not started | N-04 (issue #78), or owner pastes numbers | 4 weekly rows |
| M-023 | Ask how people found Shoko: propose an optional sign-up field or OAuth client tally, as a `marketing` issue | Measurement | ❌ Not started | Owner approves product change | Issue filed |
| M-024 | Comparison page "Shoko and vendor MCP servers" (honest, no numbers we did not measure) | Content | ❌ Not started | Copy by `marketing` issue; owner merges and deploys | Page live |

## Risks the owner must see before traffic

| Risk | Why | Ask |
|---|---|---|
| Free sign-ups can cost more than the budget | The global free budget is 200 MB of text a day (D6). At ~$7.70 to embed and ~$4 to write a GB (`kb/unit-economics.md`), a month at the cap is about 6 GB, roughly $70 (inference, past Voyage's free 200M tokens). Headroom under the $20 cap is about $1.58 (`kb/spend.md`). | Lower `FREE_DAILY_EMBED_BYTES`, or accept the cost (M-018, issue #81) |
| Non-GitHub connectors fail in public | Only recorded-HTTP tests (`kb/plan.md` 3a) | Promote GitHub first; watch `last_error` by source |
| Launch step 11 still 🚧 | Test subscription running; renewals and metered invoices never run live (`kb/plan.md` phase 4) | Finish before the first real customer is billed |
