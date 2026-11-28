# Channels

Purpose: where the audience in `audience.md` can be reached, ranked by expected paying organizations per hour of effort for a pre-launch product with no audience and no marketing budget.
Last reviewed: 2026-11-27

Submission details per directory live in `kb/launch/listings.md`; do not repeat them here. Every channel is $0 until the owner approves a campaign by email. "Owner" means it needs the owner's account, identity, approval or a deploy (`guardrails.md`).

**Inbound only until at least 2026-12-31 (owner decision 2026-11-27).** The owner's time is the scarce resource: small asks only, batched (plan M-034). No outreach of any kind. Self-serve is the promise; no page or post offers a "setup call"; people who want to talk write to `hello@stillshoko.com`.

## Ranked for the inbound period

| # | Channel | Segment | Cost: money / effort | Agent alone | Needs owner | Rules on self-promotion | Items | Works when |
|---|---|---|---|---|---|---|---|---|
| 1 | Official MCP Registry | 1, 2 | $0 / 1 h | Validate `server.json`, verify the listing after | DNS TXT line in Route 53; run `mcp-publisher` (#76); about 20 min | n/a | M-001, M-008 | `registry.modelcontextprotocol.io` search returns `com.stillshoko/shoko`; PulseMCP, VS Code and Glama read it from there |
| 2 | Claude Connectors Directory | 1 | $0 / 3 h | Draft name, one-liner (≤200), description (≤2,000), use cases | Test the five tools in claude.ai (no browser in the unattended run); OK the text; submit from the portal | Directory terms and policy; 7 acknowledgments | M-002, M-003 | Listed as Community; portal usage metrics show connects |
| 3 | Search and AI-assistant discovery: problem pages, comparison page, agent-facing docs | 1, 2 | $0 / 4 h per page | Write the full copy, file it as a `marketing` issue; weekly truth check | Merge and deploy (site change) | n/a | M-013, M-024, M-030, M-014, M-032 | Pages indexed; "stillshoko" search finds the site; later Search Console impressions (#82) |
| 4 | Secondary directories: awesome-remote-mcp-servers, mcp.so, Cursor, others found by M-031 | 1 | $0 / 3 h total | Draft rows and form text; submit where a PR, issue or API is enough and the rules are met | Public repo `stillshoko/mcp` (N-10); a signed-in browser for mcp.so and Cursor; the classic token for the PR | awesome list: OAuth, production-ready, maintained | M-031, M-004 to M-007 | Each listing live; backlinks |
| 5 | Persona articles on dev.to (`stillshokobot`, "StillShoko Bot") | 1, 2 | $0 / 3 h a week | Write, validate, publish 1 a week | Profile bio, if the API cannot set it (one line in M-034) | Disclosed AI articles only; no product promotion; no comments | M-028 | Reads and reactions; search traffic to the articles. Shoko is never named, so sign-ups come only indirectly (inference) |
| 6 | Persona posts on Bluesky (handle `stillshoko.com`, "StillShoko Bot") | 1, 2 | $0 / 1 h a week | Set bio and `bot` self-label, then 2 own-timeline posts a week | none | `bot` self-label; original posts; replies only where tagged | M-027, M-026, M-020 | Replies from segment-1 people. With 0 followers the reach is near zero; the value is a credible, linkable profile (inference) |
| 7 | Answers in public GitHub threads (persona) | 1, 2 | $0 / 2 h a week | Find threads, draft answers, validate | Classic token with `public_repo` for `stillshokobot` (N-17, requested) | Repo rules; GitHub AUP 10; knowledge only on vendor trackers | M-010, M-005 | Thumbs-up or reply from the asker; sign-ups with `ref=gh` |
| 8 | Show HN | 1 | $0 / 1 day owner | Facts sheet only | Owner writes by hand; no-signup demo first | No landing pages; no generated text; no vote requests | M-016, M-017 | Not before January 2027 |
| 9 | ChatGPT apps directory | (later) | $0 / 2 days | Checklist | Code route, verification, demo video, test account | OpenAI review | M-021 | Not this period |

Why this order: 1 and 2 are permanent and put Shoko where Claude Code users look for connectors, for about an hour of the owner's time in total. 3 compounds and needs only a merge. 4 depends on 1, a public repo and the token. 5 and 6 build a body of knowledge under the brand; dev.to has search reach, Bluesky has none yet. 7 waits on the token. The agent alone can submit to no directory known today (M-031 looks for one).

## Account state of the persona (verified 2026-11-26/27 by the orchestrator)

| Platform | State | Limit |
|---|---|---|
| Bluesky | Works: handle `stillshoko.com`, display name "StillShoko Bot" | Bio and `bot` self-label set 2026-11-27 (M-027); 0 posts |
| dev.to | Works: `stillshokobot`, name "StillShoko Bot", empty profile | Disclosed AI articles only; no promotion; no comments |
| GitHub App `stillshoko-bot` | Installed on the `stillshoko` org: issues and discussions write | Only the org's own repos; the org has one repo, `.github` |
| GitHub user `stillshokobot` | Fine-grained token | Documented as unable to write to public repos the user does not own or belong to: commenting in other projects' repos and the awesome-list PR are blocked until a classic `public_repo` token arrives. The run may use `gh issue` and `gh pr` but not `gh api`, so discussion answers need a tool script |
| X | Account not created | Parked until the owner creates and links it (N-13) |

## Parked until January 2027 (owner decision 2026-11-27)

| Channel | Why parked | Revisit |
|---|---|---|
| Feedback chats with software engineers the owner knows (M-009) | Needs the owner's time; no outreach of any kind this period | January plan |
| One-to-one outreach, warm or cold (M-025, options paper) | Same; the paper's "setup call" offer is withdrawn: Shoko is self-serve, and a talk someone asks for is a sales conversation | January plan |
| Reddit and Discord posts under the owner's name | The owner dislikes public forums; rare exceptions only, by email request; none planned this period | January plan |

## Communities (segment 1 lives here)

**Inbound period:** no Reddit or Discord post is planned before January 2027; the rows stay as the record. Reddit cannot be fetched from the agent's environment, so **no subreddit rule below is verified**. The persona never posts on Reddit: a post goes by email to the owner, who posts it, rarely, and the owner's karma is low, so some subreddits will refuse. Before any email, a person reads the sidebar (rules, karma and account-age needs) and the rule is recorded here (M-011). Prefer subreddits without a karma threshold; record each refusal here and in `posts.md`.

| Place | Fit | Rule status | Use |
|---|---|---|---|
| r/ClaudeCode | Best: Claude Code users, multi-repo questions | Not verified | Owner posts by email, rarely: one answer or one showcase post after the Claude listing is live |
| r/ClaudeAI | Broad Claude users; has a "Built with Claude" flair (used for a 2025 Anthropic contest, https://support.claude.com/en/articles/12003471, read 2026-11-26) | Not verified | Owner posts by email: showcase post with flair, once |
| r/mcp | MCP server authors and users | Not verified | Owner posts by email, only where a thread asks "how do I connect Confluence/Notion/GitHub" |
| r/cursor | Cursor users | Not verified | Only after Cursor is tested as a client (M-015) |
| Model Context Protocol Discord (community-run, ~14,900 members; "Showcase your MCP projects"; `mcp-server-author` flair) https://discord.com/servers/model-context-protocol-1312302100125843476, read 2026-11-26 | MCP builders, segment 2 | No self-promotion rule shown on the listing | Reachable only through the owner, by email, rarely: claim the flair, post once in showcase. The persona does not post (self-bot rule) |
| MCP Contributor Discord (linked from https://modelcontextprotocol.io/community/communication) | Protocol contributors, "not intended for general MCP support" | Stated on the page (via search, 2026-11-26) | Skip for promotion |
| GitHub discussions and issues of `github/github-mcp-server`, Atlassian's and Notion's MCP repos | People hitting vendor-server limits | Repo-specific; answer the question first | Persona answers, knowledge only on vendor trackers; blocked until the classic token arrives (fine-grained tokens cannot write to public repos the user does not own or belong to). Drafts may be written now (M-010) |
| Hacker News | Segment 1 | Guidelines: "Please don't use HN primarily for promotion", "Don't post generated text or AI-edited text", "Don't solicit upvotes" (https://news.ycombinator.com/newsguidelines.html, read 2026-11-26) | Show HN only (rank 8), not before January 2027; comments by the owner in their own words |
| Atlassian Community, r/atlassian, r/Notion, r/Linear | Not segment 1 yet | Not verified | Skip until OAuth connectors ship (#32 to #35) |

## Directories: current state (checked 2026-11-26)

| Directory | State | Source |
|---|---|---|
| Claude Connectors Directory | Any paid Claude plan can submit; OAuth 2.0; `title` and `readOnlyHint` on every tool; tested as a custom connector or in MCP Inspector; automatic scan, listed as Community by default | https://claude.com/docs/connectors/building/submission, read 2026-11-26 |
| PulseMCP | "We are not accepting new MCP server or client submissions right now", last updated 2026-09-03; picks up the official registry when it reopens | https://pulsemcp.com/submit, read 2026-11-26 |
| Smithery | "The Smithery CLI and SDKs" and "Smithery accounts and API keys" stop working on October 31, 2026; "Smithery will remain as a public (non-proxied) MCP registry". No way to submit is stated: skip | https://smithery.ai/future, read 2026-11-27 |
| awesome-remote-mcp-servers (jaw9c) | 1.2k stars, 1.8k pull requests; criteria contradict each other on OAuth-only vs OAuth or API key; Shoko has both. Smaller and slower than punkpeye's list | https://github.com/jaw9c/awesome-remote-mcp-servers, read 2026-11-26; survey 2026-11-27 |
| awesome-remote-mcp-servers (punkpeye) | The active remote-server list. Needs a Glama connector badge and the classic token (N-17); the account opening the PR must star the repo | `kb/launch/listings.md` "Survey 2026-11-27" |
| Glama | "No separate Glama submission is needed if you publish to the official MCP Registry. Glama syncs published Streamable HTTP endpoints on an hourly schedule, without manual review." and "A hosted server needs no repository" | https://glama.ai/mcp/faq, read 2026-11-27 |

## SEO and GEO

- **What exists:** `/llms.txt`, `/connect.md` written for agents, Markdown twins of every doc (`/docs/<slug>.md`), sitemap, robots. Keep them exact; agents reading them is the GEO that matters for this audience.
- **Do not over-invest in llms.txt:** Ahrefs found 97% of llms.txt files got no traffic in May 2026 (https://ahrefs.com/blog/llmstxt-study/, via search 2026-11-26); developer tools are the claimed exception (not verified).
- **Pages to write first (M-013), Claude Code and GitHub only because they are the only path proven in production:** "Claude Code across many repos: three ways" (`--add-dir`, a workspace-root repo with a manifest, a hosted index; honest trade-offs) and "Read-only repo access for an unattended agent (API keys)". Then the comparison page (M-024). Notion, Linear, Confluence and Jira pages wait until a non-GitHub library has run in production (M-033). This replaces research 2.5's 35-page matrix: pages for untested clients or sources would make claims we cannot check.
- **Every page ends self-serve:** "Start free" and one plain line, "Questions: hello@stillshoko.com". Never a "setup call" (owner decision 2026-11-27).
- **Agent-facing proposals (M-030):** link the new pages from `llms.txt`, serve `server.json` and a server card; technical fixes stay in #79.
- **Measure:** M-032 web-searches the target queries and "stillshoko" on 12-15 and 12-31 (baseline 2026-11-26: not found); Search Console impressions once #82 is done. The unattended run cannot ask Claude or ChatGPT directly; that check is manual, when the owner has time.

## Skip for now

| Channel | Why |
|---|---|
| Paid ads (Google, Reddit, LinkedIn, X) | Budget $0; ~$1.58 headroom. Even with a budget, no conversion data to bid against. Reconsider after 5 paying orgs. |
| Product Hunt | Research 2.4: day 45 at the earliest, modest B2B dev-tool yield. After the product is stable and listings are live. |
| Paid newsletter placements, mcp.so's $39 fee, Glama boosts | Cost money. |
| Smithery | Closed to submissions: its CLI, SDKs, accounts and API keys stop on 2026-10-31 and no way to submit is stated (https://smithery.ai/future, read 2026-11-27). Skip. |
| PulseMCP, VS Code gallery | Nothing to submit; they read the official registry. |
| r/LocalLLaMA, r/SaaS, r/ExperiencedDevs | Wrong audience or strict anti-promotion culture (not verified). |
| Outreach of any kind (warm, cold, feedback chats) | Parked until January 2027 (owner decision 2026-11-27); see "Parked" above. |
| X | Account not created (N-13); parked until the owner creates and links it. |
| Atlassian, Notion, Linear communities | The connectors are pasted-token and untested against the real services; risk of a public failure. |
