# Audience

Purpose: who Shoko is for, who it is not for, and how to tell them apart online. Read before choosing a channel or writing copy.
Last reviewed: 2026-12-02

Builds on `kb/research/market-and-pricing.md` 2.2 (segments) and 1.3 (vendor MCP servers). Where this file disagrees, the reason is in "Changes from the research" at the end.

## What the product can carry today (the filter for every segment)

| Fact | Source |
|---|---|
| GitHub through the Shoko GitHub App: verified in production (2026-11-23) | `kb/launch-checklist.md` step 5 |
| Linear, Notion, Jira, Confluence: pasted API token; tested only against recorded HTTP, never against the real services | D25, `kb/plan.md` phase 3a, owner-actions 3 |
| Claude Code is the only MCP client run against production; Claude, ChatGPT, Cursor, VS Code are documented, not run | `kb/launch/copy.md` claims table |
| Five read-only tools: `list_libraries`, `glob`, `grep` (regex, line numbers), `search` (keyword, semantic, hybrid), `read` | D3 |
| Agent identities with `shk_` API keys; groups; grants per library; no per-page source permissions | D2, D10, D17 |
| Free: 100 MB, 3 libraries, daily sync. Paid: $5/$8/$12 per GB-month by sync frequency, $5 minimum, no seats; Stripe live since 2026-11-23 | D5, D6, `content/pages/pricing.md` |
| No SOC 2, no SSO (sign-in with Google is each person's choice, live since 2026-11-27), no uptime guarantee, one person | `content/pages/security.md` |

Consequence (inference): a team with 3 or fewer repositories and daily sync can stay free. **Payment triggers are a 4th library, more than 100 MB of text, or hourly / 5-minute sync.** The ICP is chosen so at least one trigger is likely.

## Segments, ranked

### 1. Primary: the engineering lead of a small multi-repo team on Claude Code

| | |
|---|---|
| Who | CTO, head of engineering or the senior engineer who owns tooling, at a 5 to 50 person software company. Code split across 4+ GitHub repositories (services, infra, front end, docs). Docs or tickets in Notion, Linear, Confluence or Jira. Team uses Claude Code (Cursor second). |
| Trigger moment | The agent changes repo A without knowing how repo B calls it; it re-invents a convention that lives in another repo or the wiki; or the lead tries to set up GitHub, Notion and Atlassian MCP servers for each engineer and stalls on tokens, admin enablement or rate limits. |
| Uses today instead | Cloning sibling repos next to the working one; `CLAUDE.md` / `AGENTS.md` files; pasting docs into context; each vendor's MCP server per person; Context7 for public library docs. |
| Why they pay | One endpoint for the whole team, grep and semantic search across every repo, read-only, no seats. The 4th repository or hourly sync crosses the free plan. Expected bill $5 to $25 a month (research 3.3; inference). |
| Recognise online | Posts or comments like "Claude Code across multiple repos", "monorepo vs polyrepo for agents", "give Claude Code access to our Confluence/Notion", "GitHub MCP search_code misses…"; issues on vendor MCP server repos about search limits; job titles above in r/ClaudeCode, r/ClaudeAI, r/mcp, MCP Discord. |
| Disqualifiers | Single repo, or monorepo under 100 MB with no wiki (free plan or the local agent suffices); company policy forbids third-party copies of source code; requires SOC 2, SSO or per-page permissions; GitLab, Bitbucket or self-hosted GitHub (not supported). |
| Buyer vs user | Buyer: the lead, with a company card, decides alone below ~$50 a month (inference). Users: the engineers' agents, via OAuth as each engineer. The person who signs up is usually the buyer. |

### 2. Secondary: builders of headless or internal agents

| | |
|---|---|
| Who | An engineer or AI consultant wiring an unattended agent: a CI bot, Slack or support bot, internal assistant, or a client project. Needs the agent to read repos and docs without a human's token. |
| Trigger moment | The bot needs read access and the only option is a person's personal token or a full-scope service account; or a client asks "which data can the bot see?". |
| Uses today instead | A personal access token in an env var; a homemade RAG pipeline on Pinecone or Ragie; Bedrock Knowledge Bases (no GitHub, Jira, Notion or Linear connector, IAM setup; research 1.1). |
| Why they pay | Agent identity + API key, scoped to chosen libraries through groups, revocable in one click; per-GB price passes through to a client. Bots often want hourly freshness (paid). |
| Recognise online | "service account for an agent", "MCP server API key auth", "RAG over Confluence and GitHub for our Slack bot"; agent-framework Discords and GitHub discussions; freelance AI builders on X and LinkedIn. |
| Disqualifiers | Needs writes or live state (ticket status now); customer-facing bot over content with page-level restrictions; needs many isolated client organizations (3 organizations per person, D6); needs an SLA. |
| Buyer vs user | Buyer: the builder or their client. User: the bot. The buyer may never use an MCP client personally. |

## Explicitly not the target now

| Who | Why not |
|---|---|
| Support, IT or ops leads building a customer-facing agent on Confluence and Jira (research segment 2) | Atlassian connectors are pasted-token and untested against the real service; no per-page permissions; non-engineers stall on API tokens. Revisit when issues #32 and #33 ship and an Atlassian library has run in production. |
| Enterprises (500+ staff), anyone who needs SOC 2, SSO, audit export or data residency | None exists; one honest "no" is cheaper than a long trial. |
| Solo developers with one repo | The local agent already reads it; free plan forever. Welcome, not targeted. |
| Non-engineer knowledge workers in ChatGPT or Claude chat | Clients not tested; long-run promise only (research 2.2). |
| Teams on GitLab, Bitbucket, Google Drive, SharePoint, Slack | No connector. |
| Local-model and self-host enthusiasts (r/LocalLLaMA) | Want self-hosted; Shoko is hosted SaaS and closed source. |

## Unproven assumptions and the 4-week test

| # | Assumption | Test by 2026-12-24 | Signal it holds | Signal it fails |
|---|---|---|---|---|
| A1 | Multi-repo teams feel cross-repo blindness enough to try a hosted index | Count sign-ups that add 2+ GitHub libraries | ≥ 30% of activated orgs have 2+ repos | Most add one repo, or only docs |
| A2 | The free cap (3 libraries) is where they convert | Orgs that reach 3 libraries or `limit_reached`, then upgrade | At least 1 upgrade among orgs at the cap | Orgs at the cap delete or leave |
| A3 | Claude Code users find connectors through the Claude directory and the MCP registry | Which OAuth clients connect (`client_id` in `oauth_consents`; Claude Code's is `https://claude.ai/oauth/claude-code-client-metadata`, `kb/infra.md`, "Verified on 2026-12-02 UTC"), "how did you find us" in support replies | Directory or registry named by ≥ 1/3 of activated orgs | All sign-ups come from the owner's network |
| A4 | A small team will hand private repos to a one-person vendor without SOC 2 | Ratio verified sign-up → library added; objections in mail | ≥ 50% add a library | Repeated "security review" objections |
| A5 | Pasted-token connectors work on real customer data | `libraries.last_error` by `source_type` for non-GitHub libraries | Ready on first try for most | Repeated errors on one source: stop promoting it |
| A6 | Agent identities matter to segment 2 | Count of agent identities with a used API key | ≥ 2 orgs use an API key | Zero: drop segment 2 hooks |

Data for A1 to A6 needs read access to the funnel (`needs.md` N-04); queries exist in `kb/launch/first-week.md`.

## Changes from the research

- Research segment 2 (support/ops lead on Atlassian) is demoted to "not now": the product cannot back it yet (see table above). Segment 1 is narrowed from "Atlassian or Notion plus GitHub" to **multi-repo GitHub teams on Claude Code**, because GitHub and Claude Code are the only paths verified in production.
- Research segment 3 (consultants) is folded into segment 2: what they buy is the agent identity, and the 3-organization limit caps the "one org per client" model.

## Under D33 (not live yet)

D33 (2026-12-05, `kb/billing-model.md`) is decided, not built; the tables above stay in force until switch day. Triggers and line list: [drafts/2026-12-06-d33-switch-plan.md](drafts/2026-12-06-d33-switch-plan.md).

- **Payment triggers change** (`billing-model.md:18-21`, `:36-37`): a third member, a 4th library (Free keeps 3), more text or more changes a month than Free holds, a second team. Sync drops out: every plan syncs every 5 minutes (`:22`). Throughput joins once a number is published (owner, #381).
- **Segment 1 moves up** (inference): a 5 to 50 person team has a third member almost by definition, and 4+ repositories still pass 3 libraries. One flat price stays under the ~$50 a lead decides alone (inference above).
- **Segment 2 splits** (inference). A bot for one company has weaker triggers: an agent identity is not a member (`docs/teams-and-access.md:10` lists them apart; PR #394 counts members only), 5-minute sync is free, and throughput has no number yet. A consultant with several clients has a stronger one: one team per account until a team pays, then a team per client (`:36-37`; #380 not built).
- **Solo developers stay untargeted.** Free got better for them, and a free team costs about $1.56 a month at the reference org's turnover (`:80`, inferred), so channels that bring solo users cost more per paying team than before (inference).
- **Enterprises stay untargeted.** The plan table will say "contact us"; Enterprise limits are not designed (`:8`), and nothing on SOC 2 or SSO changes.
- **A new assumption to test once the member limit is switched on:** "the third member is where they convert", read from refused invitations followed by an upgrade.
