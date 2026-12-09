# Ecosystem news, research notes and the lightning digest

Technology and science that change how teams build with AI agents: what happened, and what it means for an agent setup. Shoko is never named. Sources: [sources.md](../sources.md).

## What counts

| In | Out |
|---|---|
| MCP spec changes; agent client releases that change tools, context or auth; vendor MCP server releases; search, retrieval and code-intelligence results; model releases only for what they change for agents (context length, tool use) | Funding, valuations, revenue, hires, layoffs, lawsuits, outages, rankings of companies, anything about a named person, AI doom or hype debates, politics and policy, rumours and leaks |
| A paper with a result an engineer can use (a method, a measurement, a benchmark finding) | A paper only for its headline, or one we read only the title of |

Product names follow #91: name a client only when the post is about that client.

## Three formats

| Format | Shape | Cadence |
|---|---|---|
| Ecosystem note | Single post: what changed (sentence 1), what it means for an agent setup (sentence 2), the primary link | In a news slot |
| Research note | Single post or thread of 2: the finding in plain words, the number with its condition, what to try; link to the paper (arXiv or the venue), not to a summary | In a news slot |
| Lightning digest | Friday thread of 3 posts. Post 1: "Three things from this week in AI engineering:" and item 1. One item per post, one line of what, one line of why it matters, its primary link | 1 a week |

Digest choice: the 3 items with the biggest effect on how teams build with agents this week, from everything in [ideas.md](../ideas.md) and the week's sources. At most 1 model release. Never an item that is only news because of money or people.

## Tone

Neutral reporter. No "huge", "massive", "game-changing" or any word from `brand.md`'s banned list. No prediction about a company. When the effect is our inference, say so ("likely", "if it holds").

## Truth

- Every fact is confirmed at the primary source on the posting day; the URL and the line it rests on go in the draft file for `post-validator` (gate 3).
- A news item expires 3 days after its date; a paper 14 days. After that it is not news.
- Numbers keep their condition ("on SWE-bench Verified", "at 8k context"). No number without its source.

## Example (the shape; facts here are placeholders, not news)

> The MCP spec adds X to tool results. For agents: Y now arrives with the result, so the client can Z without a second call. Spec change: <link>
