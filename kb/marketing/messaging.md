# Messaging

Purpose: what Shoko says, to whom, and which claims are allowed. Every public sentence must trace to a row in "Proof" or to `kb/launch/copy.md`'s claims table.
Last reviewed: 2026-12-05 (vendor-server framing corrected after the M-024 review, #367); truth check of merged changes up to PR #443 on 2026-12-07 (M-029; before that PR #314 on 2026-12-02)

Builds on `kb/research/go-to-market.md` 1 and `kb/research/market-and-pricing.md` 2. Brand rules: D21 (very few words, no hype) and `.claude/skills/shoko-docs/SKILL.md`.

## Positioning statement

For **engineering leads of small teams whose code is spread over several GitHub repositories**, who use an AI coding agent and find it blind to everything outside the repo it runs in, **Shoko is a hosted, read-only search index for agents** that puts every repo and the team's Notion, Linear, Jira or Confluence behind one MCP link. Unlike vendor MCP servers, it searches all sources with the same grep, glob and semantic tools, gives a bot one read-only key across several sources, and charges per GB of text, not per seat.

## The promise (one sentence)

**Your agent can search every repo and doc your team has, read-only, from one link.**

D1 ("Let your agent search your docs.") stays the headline until the owner changes `kb/decisions.md`. Proposal: keep D1's headline, make the subhead carry "every repo", because GitHub is the path proven in production.

## Three pillars, with proof

| Pillar | Say | Proof in the product today |
|---|---|---|
| 1. Every repo, one link | "Add your repositories and docs as libraries. Give your agent one link. It sets itself up." | One endpoint `https://mcp.stillshoko.com/mcp`, OAuth discovery (D10, D11); `connect.md` is written for the agent; Claude Code connect verified in production (`kb/infra.md`, 2026-11-22, and again with Claude Code 2.1.334 on 2026-12-02: sign-in, consent page, `list_libraries`). GitHub App: tick repositories, no token (D24, D25). |
| 2. The tools agents already use | "`glob`, `grep` with line numbers, keyword, semantic or hybrid `search`, and `read` by line range, across every library." | D3; `packages/mcp-tools/src/server.ts`; home page transcript (illustrative). |
| 3. Read-only, scoped, revocable | "Read-only by design. Grant libraries to people and to agents through groups. Give a bot its own key." | `readOnlyHint: true` on all five tools; GitHub App permissions Contents read + Metadata read only (D24); groups and grants (D17); `shk_` API keys per agent identity, revoke in one click; tokens AES-256-GCM (D15); deleting a library deletes its index (`security.md`). |

Price line (use beside the pillars, not as one): "100 MB and 3 libraries free. Then per GB of text: $5 daily sync, $8 hourly, $12 every five minutes. $5 monthly minimum. No seats. Searches not metered." Paid plans cannot be bought until the paid-plan bound is live (#350, #406): state prices only as the pricing page shows them, never invite an upgrade.

## Objections and honest answers

| Objection | Answer |
|---|---|
| "GitHub, Notion and Atlassian already ship MCP servers." | Use them for one source, when the agent must write, or when each person's own access in the source must apply. Shoko is for one search across many repos and sources, the same tools everywhere, and one read-only key for a bot across them. Do not say vendors lack bot access: each documents a token route (#367, V4, V9, V12, V16). |
| "Claude Code can already read my repo." | The one it runs in. Shoko lets it grep the others without cloning them. |
| "Does it respect my Confluence/Notion page permissions?" | No. Access is per library, through groups. Index only what the whole group may read, or split it into libraries. |
| "You are one person. Why trust you with private code?" | Read-only GitHub App with two read permissions; tokens encrypted; delete a library and its index goes; Voyage and turbopuffer listed as subprocessors; no SOC 2, said plainly. Start with a repository that is not sensitive. |
| "How fresh is it?" | An index, not a live query: daily on free, hourly or every 5 minutes on paid. `list_libraries` shows `last_synced_at`. Deletions can take up to a day (D14a). |
| "Does it work with Cursor / ChatGPT / VS Code?" | Shoko is a standard remote MCP server with OAuth; Claude Code is tested in production. Others follow their docs and are not yet tested by us. |
| "Linear/Notion/Jira/Confluence need an API token?" | Yes, for now: a pasted API token, encrypted; Shoko only reads with it. Jira and Confluence need a plain Atlassian token (scoped tokens do not work), with the same access as the account that created it: use a dedicated account that can read only what you index (`apps/web/content/docs/sources/jira.md`, `confluence.md`). Never call it a "read token". OAuth for them is planned (issues #32 to #35), no date. |
| "Prompt injection from indexed pages?" | Results come back fenced in a block with a random id and the agent is told to treat it as data. That does not stop a determined injection; index content you trust. |
| "Why pay if 100 MB is free?" | Paid plans cannot be bought yet (#350, #406), so everyone is on the free plan for now. Do not suggest an upgrade. |

## Alternatives framing

| Alternative | Frame |
|---|---|
| Vendor MCP servers (GitHub, Atlassian Rovo, Notion, Linear) | Good for one source, live writes, and each person's own access (Atlassian, Notion, Linear); one server per source, each with its own auth, tools and limits. Each also takes a token for unattended use (GitHub PAT; Atlassian API token if an admin enables it, or a service account; Notion MCP token on Business and above; Linear API key), and GitHub and Linear have read-only modes: vendor pages read 2026-12-05, quoted in #367, not yet in `kb/research/`. Full honest comparison: #367. Never disparage. |
| Cloning repos / `CLAUDE.md` | Works for 2 repos on one laptop; does not cover wiki and tickets, and each engineer repeats it. |
| AWS Bedrock Knowledge Bases (D22) | Same $5/GB storage price, but no GitHub, Jira, Notion or Linear connector, IAM setup, $1 per 1,000 retrievals (research 1.1, read 2026-11-21). |
| Glean, Onyx, Dust | Seat-priced workspaces for people; Shoko is for agents and has no seats. |
| Context7, Ref, Nia | Strong for public library docs or code; Shoko indexes your private repos and wiki. Do not claim feature gaps not re-checked since 2026-11-21. |
| Homemade RAG (Pinecone, Ragie) | Weeks to build connectors, sync and auth; Shoko is that, read-only, hosted. |

## Vocabulary

| Use | Avoid (and why) |
|---|---|
| library, repo, docs, tickets, agent, link | "knowledge base", "knowledge graph", "memory", "context engine" (other categories, research 2.1) |
| read-only, per library, through groups | "permission-aware", "respects your permissions" (false: D2) |
| every 5 minutes | "live", "real-time" (it is polling plus deltas) |
| search, grep, glob, read | "RAG", "enterprise search", "AI-powered" |
| tested with Claude Code | "works with every MCP client" (untested) |
| no SOC 2 yet | "secure", "enterprise-grade", "bank-grade" |
| Also avoid | powerful, seamless, supercharge, unlock, effortless, "in minutes" (go-to-market 1.2), any customer count or quote (none exist) |

## Per-segment hooks

| Segment (`audience.md`) | Hook | Where it fits |
|---|---|---|
| 1. Multi-repo lead | "Your agent sees the repo it runs in. Shoko lets it grep the rest." | Community answers, Claude directory one-liner, problem pages |
| 1. Multi-repo lead | "One link for the whole team instead of an MCP server per tool per person." | Warm outreach, Show HN first line |
| 2. Headless agent builder | "Give your bot its own read-only key, scoped to the libraries it needs. No person's token inside." | Agent-builder forums, docs page for API keys |
| Both | "Per GB of text, no seats. 100 MB free." | Pricing mentions only, never the opener |

## Gaps: live copy vs this messaging (proposals; nothing edited)

| File | Today | Proposed change |
|---|---|---|
| `apps/web/app/(marketing)/_lib/site.ts` `subhead` | "GitHub, Confluence, Jira, Notion, Linear. Read-only. One link." | "Every repo and doc your team has. Read-only. One link." Keep the source list in the Sources section. Needs owner approval (touches D1's framing). |
| `apps/web/app/(marketing)/page.tsx` hero | No line says who it is for | Add one line under the subhead: "For teams whose code lives in more than one repository." |
| `page.tsx` "How it works" step 1 | "Connect GitHub, Confluence, Jira, Notion or Linear. Pick what to include." (`page.tsx:9`) | "Tick your GitHub repositories. Add Notion, Linear, Jira or Confluence." (GitHub first: the proven path.) |
| `page.tsx` tools section | Tools listed; cross-repo not said | Add "across every library you can read" after the tool list. |
| `page.tsx` Access section | Read-only and groups | Add the bot hook: "Agents get their own API key, scoped like a person." |
| `page.tsx` Pricing section | No $5 minimum, no "when you pay" | Add "$5 monthly minimum" and "You pay when you need a 4th library, more than 100 MB, or hourly sync." |
| `page.tsx` | No client named | Add "Tested with Claude Code." near the paste-this prompt. |
| `kb/launch/copy.md` (four rows removed 2026-11-27) | Billing caveat, slow-sync caveat, Show HN draft, 150-word and one-line lead, claims table | ✅ Done in `copy.md` (Stripe live, GitHub app, "every repo" lead, claims table updated); checked 2026-11-27 |

## Under D33 (not live yet)

D33 (2026-12-05, `kb/billing-model.md`) is decided, not built. Everything above stays in force until switch day; never say these terms in public before it. Triggers, the line-by-line list and the order: [drafts/2026-12-06-d33-switch-plan.md](drafts/2026-12-06-d33-switch-plan.md).

| Message | Today (D5, D6) | Under D33 (`billing-model.md` line) | Verdict |
|---|---|---|---|
| Price | Per GB, three rates, a minimum, a spending limit | One flat price per team, paid in advance, no overage, no usage line (14-16, 24, 125) | Stronger: one number, nothing to compute or cap |
| Seats | "No seats" on every plan | Free has up to 2 members (18); #381 removes "No seats" from every page | Weaker on Free. Say "priced per team"; on Team, "any number of members" |
| Freshness | Daily on free | Every 5 minutes on every plan (22) | Stronger: a free trial gets the real freshness. Still never "live" until webhooks exist |
| Searches | "Searches not metered" | Throughput counted per team; past it search slows, never stops (19, 51). Owner on #381: "fair use, a number will be published before it applies" | Weaker as a line. Say "not billed per search; fair use". Quote no number before it is published |
| Why pay | 4th library, more than 100 MB, hourly sync | A third member, a 4th library, more text or more changes a month than Free holds, a second team (18-21, 36-37, 52-53) | Stronger for segment 1 (inference: a team of three pays). Sync is no longer a reason to pay |
| Size | "100 MB", "per GB" | Pages first, GB second (28); a page is an assumed 3 KB, so always "about" | New wording rule |
| Alternatives | Bedrock "same $5/GB"; Glean "Shoko has no seats" | Bedrock: drop the price match. Glean: "priced per team" | Both rows change on switch day |

Inference, not checked: the entry price rises from the $5 minimum (D5) to the Team price for the smallest paying team, which may lower the share that pays and raises the revenue of each. Measure it from switch day; it is not a reason to change the words.
