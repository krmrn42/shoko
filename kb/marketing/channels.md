# Channels

Purpose: where the audience in `audience.md` can be reached, ranked by expected paying organizations per hour of effort for a pre-launch product with no audience and no marketing budget.
Last reviewed: 2026-11-26

Submission details per directory live in `kb/launch/listings.md`; do not repeat them here. Budget: infrastructure leaves about $1.58 a month under the $20 cap (`kb/spend.md`), so every channel below is $0 unless the owner sets a budget (`needs.md` N-07). "Owner" means it needs the owner's account, identity, approval or a deploy (`guardrails.md`).

## Ranked

| # | Channel | Segment | Cost: money / effort | Agent alone | Needs owner | Rules on self-promotion | First action | Works when |
|---|---|---|---|---|---|---|---|---|
| 1 | Official MCP Registry | 1, 2 | $0 / 1 h | Validate `server.json`, write the steps | DNS TXT line in Route 53; run `mcp-publisher` (key stays with owner) | n/a | M-001 | `registry.modelcontextprotocol.io` search returns `com.stillshoko/shoko` |
| 2 | Claude Connectors Directory | 1 | $0 / 3 h (incl. testing in claude.ai) | Draft name, one-liner (≤200), description (≤2,000), use cases | Paid Claude plan account; company contact; test every tool as a custom connector in Claude; submit | Directory terms and policy; 7 acknowledgments | M-002, M-003 | Listed as Community; portal usage metrics show connects |
| 3 | Owner's warm network | 1, 2 | $0 / 2 h owner + 2 h agent | Draft criteria and a 5-line personal note per person | Names 10 to 20 people; sends from own address | Personal messages, not bulk | M-009 | ≥ 5 replies, ≥ 3 sign-ups, first paying org |
| 4 | Answering existing questions (Reddit, MCP Discord, GitHub discussions) | 1, 2 | $0 / 3 h a week | Find threads, draft answers in `drafts/` | An identity to post under (N-05); posting | Reddit: 90/10 norm, per-sub rules (not verified, see below); disclose affiliation (guardrails) | M-010, M-011 | Clicks with `ref=` tags; ≥ 1 sign-up per 5 useful answers |
| 5 | Problem pages and agent-facing docs (SEO and GEO) | 1, 2 | $0 / 4 h per page | Write pages as PRs | Merge and deploy | n/a | M-013 | Search Console impressions for target queries (N-03); sign-ups with no `ref` but docs landing |
| 6 | Secondary directories: awesome-remote-mcp-servers, mcp.so, Cursor directory, Glama | 1 | $0 / 3 h total | Draft PR rows and form text | Public repo `stillshoko/mcp` (listings P5); GitHub identity | awesome list: OAuth, production-ready, maintained | M-004 to M-008 | Each listing live; backlinks |
| 7 | Show HN | 1 | $0 / 1 day owner | Facts sheet only | Owner writes by hand, stays 6 h in thread; no-signup demo first | Must be something people can try without sign-up; no landing pages; no generated text; no vote requests | M-016, M-017 | Front page or ≥ 20 sign-ups |
| 8 | Build in public on X and LinkedIn | 1, 2 | $0 / 1 h a week | Draft weekly post from changelog | Account (N-05), posting | Platform terms | M-020 | Replies from people who match segment 1 |
| 9 | ChatGPT apps directory | (later) | $0 / 2 days | Checklist | Code route `/.well-known/openai-apps-challenge`, verification, demo video, test account | OpenAI review | M-021 | Listed |
| 10 | Cold outreach to teams seen asking for this | 1 | $0-$10 a month mailbox / 3 h a week | Research public posts, draft | Separate sending mailbox (N-06), approval per batch | CAN-SPAM, GDPR/ePrivacy; never from personal Gmail (guardrails) | after week 4 | Reply rate ≥ 10% |

Why this order: 1 and 2 are an hour or two each, permanent, and put Shoko where Claude Code users look for connectors. 3 is the fastest path to a first paying organization but depends on the owner's network, which is unknown. 4 and 5 compound but need weeks. 7 is a single throw that needs a demo that does not exist.

## Communities (segment 1 lives here)

Reddit cannot be fetched from the agent's environment, so **no subreddit rule below is verified**. Before any post, a person reads the sidebar and records the rule here (M-011).

| Place | Fit | Rule status | Use |
|---|---|---|---|
| r/ClaudeCode | Best: Claude Code users, multi-repo questions | Not verified | Answer questions; one showcase post after the Claude listing is live |
| r/ClaudeAI | Broad Claude users; has a "Built with Claude" flair (used for a 2025 Anthropic contest, https://support.claude.com/en/articles/12003471, read 2026-11-26) | Not verified | Showcase post with flair, once |
| r/mcp | MCP server authors and users | Not verified | Answer "how do I connect Confluence/Notion/GitHub" threads |
| r/cursor | Cursor users | Not verified | Only after Cursor is tested as a client (M-015) |
| Model Context Protocol Discord (community-run, ~14,900 members; "Showcase your MCP projects"; `mcp-server-author` flair) https://discord.com/servers/model-context-protocol-1312302100125843476, read 2026-11-26 | MCP builders, segment 2 | No self-promotion rule shown on the listing | Claim the author flair; post once in showcase; answer questions |
| MCP Contributor Discord (linked from https://modelcontextprotocol.io/community/communication) | Protocol contributors, "not intended for general MCP support" | Stated on the page (via search, 2026-11-26) | Skip for promotion |
| GitHub discussions and issues of `github/github-mcp-server`, Atlassian's and Notion's MCP repos | People hitting vendor-server limits | Repo-specific; answer the question first | Mention Shoko only where it answers the question, with affiliation |
| Hacker News | Segment 1 | Guidelines: "Please don't use HN primarily for promotion", "Don't post generated text or AI-edited text", "Don't solicit upvotes" (https://news.ycombinator.com/newsguidelines.html, read 2026-11-26) | Show HN only (rank 7); comments by the owner in his own words |
| Atlassian Community, r/atlassian, r/Notion, r/Linear | Not segment 1 yet | Not verified | Skip until OAuth connectors ship (#32 to #35) |

## Directories: current state (checked 2026-11-26)

| Directory | State | Source |
|---|---|---|
| Claude Connectors Directory | Any paid Claude plan can submit; OAuth 2.0; `title` and `readOnlyHint` on every tool; tested as a custom connector or in MCP Inspector; automatic scan, listed as Community by default | https://claude.com/docs/connectors/building/submission, read 2026-11-26 |
| PulseMCP | "We are not accepting new MCP server or client submissions right now", last updated 2026-09-03; picks up the official registry when it reopens | https://pulsemcp.com/submit, read 2026-11-26 |
| Smithery | Proxy reported shut down 2026-10-31, continuing as a directory run by Arcade.dev; **not verified on Smithery's own pages** | https://www.apideck.com/blog/mcp-server-directories (via search, 2026-11-26) |
| awesome-remote-mcp-servers | 1.2k stars, 1.8k pull requests; criteria contradict each other on OAuth-only vs OAuth or API key; Shoko has both | https://github.com/jaw9c/awesome-remote-mcp-servers, read 2026-11-26 |
| Glama | Reported to import from the official registry; not verified | search result, 2026-11-26 |

## SEO and GEO

- **What exists:** `/llms.txt`, `/connect.md` written for agents, Markdown twins of every doc (`/docs/<slug>.md`), sitemap, robots. Keep them exact; agents reading them is the GEO that matters for this audience.
- **Do not over-invest in llms.txt:** Ahrefs found 97% of llms.txt files got no traffic in May 2026 (https://ahrefs.com/blog/llmstxt-study/, via search 2026-11-26); developer tools are the claimed exception (not verified).
- **Pages to write first (M-013), Claude Code only because it is the only tested client:** "Search all your GitHub repos from Claude Code", "Claude Code + Notion", "+ Linear", "+ Confluence", "+ Jira", "Give an unattended agent read-only access (API keys)". This replaces research 2.5's 35-page matrix: pages for untested clients would make claims we cannot check.
- **Measure:** Search Console (N-03) impressions and clicks for those queries; ask assistants (Claude, ChatGPT) the target questions monthly and record whether Shoko is cited (manual, in `metrics.md`).

## Skip for now

| Channel | Why |
|---|---|
| Paid ads (Google, Reddit, LinkedIn, X) | Budget $0; ~$1.58 headroom. Even with a budget, no conversion data to bid against. Reconsider after 5 paying orgs. |
| Product Hunt | Research 2.4: day 45 at the earliest, modest B2B dev-tool yield. After the product is stable and listings are live. |
| Paid newsletter placements, mcp.so's $39 fee, Glama boosts | Cost money. |
| Smithery | Low value if the proxy shutdown is true; revisit after rank 1 to 6. |
| PulseMCP, VS Code gallery | Nothing to submit; they read the official registry. |
| r/LocalLLaMA, r/SaaS, r/ExperiencedDevs | Wrong audience or strict anti-promotion culture (not verified). |
| Cold outreach before week 4 | Needs N-06 and legal hygiene; warm network and listings first. |
| Atlassian, Notion, Linear communities | The connectors are pasted-token and untested against the real services; risk of a public failure. |
