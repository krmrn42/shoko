# Metrics

Weekly funnel numbers. Funnel: visitor, sign-up, library added, agent connected, paying organization. One row per week, newest first. Write "not measured" rather than a guess; exclude the owner's and the smoke-test accounts.

| Week of | Visitors | Sign-ups | Library added | Agent connected | Paying orgs | Spend | Source and notes |
|---|---|---|---|---|---|---|---|
| 2026-12-07 (week of 12-07) | not measured | not measured | not measured | not measured | 0 (release, #411: 4 organizations, all free) | $0 | Bluesky: 5 posts, 0 followers; posts 2 to 5: 0 likes, 0 reposts, 0 replies, 0 quotes (public API, 2026-12-07). Listings live: 2 (Official MCP Registry since 2026-12-07 UTC; Glama). Pages live: 1. Upgrades (goal tree L2) are zero by construction while Checkout is closed (since 2026-12-06, #406; D33 E1) until Team ships (#379). Search Console sitemap submitted 2026-12-06 (#82); the marketer's read access is #263 |
| 2026-12-04 (week of 11-30) | not measured | not measured | not measured | not measured | not measured | $0 | Bluesky: 4 posts, 0 followers (`bsky.sh whoami`); posts 1 to 3: 1 like, 0 reposts, 0 replies (public API, 2026-12-04). Listings live: 0. Pages live: 0 (#358 waits on P0 #350). Funnel and traffic not measured (#78, #262; Search Console #263) |
| 2026-11-28 (week of 11-27) | not measured | not measured | not measured | not measured | not measured | $0 | Bluesky: 2 posts, 0 followers (`bsky.sh whoami`), 1 like on post 1 (public API, 2026-11-28). Listings live: 0. Funnel and traffic not measured (#78, #80) |
| 2026-11-26 (baseline) | not measured yet | not measured yet | not measured yet | not measured yet | not measured yet | $0 | See [baseline.md](baseline.md) |

## Findability (M-032)

Is Shoko found by the searches its audience runs; rows on 2026-12-06, 12-15, 12-31. Baseline 2026-11-26: "stillshoko" and "stillshoko.com" not found, registry 0 ([baseline.md](baseline.md) section 6).

| Date | Query | stillshoko.com found? (position) | Top 3 domains | Tool |
|---|---|---|---|---|
| 2026-12-06 | stillshoko | not found | github.com, breezewiki.discard.no, tunecore.co.jp | WebSearch standard |
| 2026-12-06 | stillshoko.com | not found | shoko-shop.com, github.com, ecomscout.com | WebSearch standard |
| 2026-12-06 | Shoko MCP server | not found | docsearch.algolia.com (Shoko Server anime), hub.docker.com, docs.rs | WebSearch standard |
| 2026-12-06 | Claude Code multiple repositories | not found | dev.to, github.com, blog.devgenius.io | WebSearch standard |
| 2026-12-06 | Claude Code across many repos | not found | dev.to, github.com, code.claude.com | WebSearch standard |
| 2026-12-06 | claude code add-dir multiple repos | not found | github.com, xoself.substack.com, blog.devgenius.io | WebSearch standard |
| 2026-12-06 | MCP server search GitHub repositories read-only | not found | hub.docker.com, lobehub.com, pkg.go.dev | WebSearch standard |
| 2026-12-06 | remote MCP server team knowledge search | not found | developers.glean.com, docs.kapa.ai, fast.io | WebSearch standard |
| 2026-12-06 | MCP server search Notion Linear Confluence Jira | not found | notion.com, hub.docker.com, claude.com | WebSearch standard |
| 2026-12-06 | read-only GitHub token for AI agent | not found | github.github.com, pydantic.dev, docs.glean.com | WebSearch standard |
| 2026-12-06 | hosted code search MCP server | not found | docs.rs, pypi.org, docsearch.algolia.com | WebSearch standard |
| 2026-12-06 | give AI agent access to private repos read-only | not found | discuss.huggingface.co, community.openai.com, dev.to | WebSearch standard |
| 2026-12-06 | MCP registry: search=stillshoko | 0 servers | n/a | WebFetch registry.modelcontextprotocol.io/v0.1 |
| 2026-12-06 | MCP registry: search=shoko | 0 servers | n/a | WebFetch registry.modelcontextprotocol.io/v0.1 |
| 2026-12-06 | site:stillshoko.com | 0 stillshoko.com URLs | github.com, itch.io, coolestsound.jp (unrelated) | WebSearch standard |

Summary 2026-12-06: found in 0 of 12 queries; registry 0 (both searches); `site:` 0 distinct URLs (guide live the same day; no change from baseline).
