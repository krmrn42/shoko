# Content strategy

Purpose: what the persona posts in public, where, how often and in which voice, and how each week's posts are planned. Owner's request 2026-12-08: build an audience around Shoko with a planned mix of post types. Rules this file never relaxes: [brand.md](../brand.md), [persona.md](../persona.md), [guardrails.md](../guardrails.md); every post still passes `post-validator`.
Last reviewed: 2026-12-08 (written; first week planned in [schedule.md](schedule.md))

## Now

- Live surface: Bluesky only (`stillshoko.com`, 6 posts, 0 followers on 2026-12-09). X ❌ not created (N-13). dev.to dropped (N-22 (c), 2026-12-09): long form goes to site guide pages. GitHub: `tools/gh-bot.sh` (PR #501, merged) lets `stillshokobot` star, fork, open PRs and comment, for listings and answers (M-005, M-010); it is not a posting surface for this plan. No blog, no newsletter: not planned until one exists.
- Planning: every Friday run writes next week's [schedule.md](schedule.md); every other run fills that day's slots.
- 🚧 Tooling: `bsky.sh` can post and reply, so threads work. It cannot follow, read the timeline or read notifications (M-037).
- 🚧 Owner asks: N-24 (a read-only Zulip bot for the `industry-news` channel, the news source in place of Gmail).

## Read only what the step needs

| Step | Read |
|---|---|
| Any run with a slot today | this file, [schedule.md](schedule.md) |
| Drafting a post | the category file in [categories/](categories/), the surface section in [surfaces.md](surfaces.md) |
| Finding ideas (Friday, or a news slot) | [sources.md](sources.md), [ideas.md](ideas.md) |
| Friday planning | this file in full, [ideas.md](ideas.md), last week's rows in [posts.md](../posts.md) |

## Surfaces

Detail per surface: [surfaces.md](surfaces.md).

| Surface | Kind | State | Use |
|---|---|---|---|
| Bluesky, own timeline | Short: one post ≤ 280 graphemes, or a thread of 2 to 3 | ✅ Live | Every category |
| X, own timeline | Short | ❌ Account not created (N-13) | Same plan as Bluesky, adapted text, from the week after the account exists |
| Site guide pages (`stillshoko.com/<slug>`) | Long: a problem page or a teaching article | ✅ Live through `marketing` issues (M-013, M-024, M-028) | Thought leadership and field notes that need more than a thread; replaces dev.to |
| Site changelog | Long: release notes | 🚧 PR #475 (#362) | Home of Shoko news; a Bluesky post links to the entry |
| Blog, newsletter, LinkedIn, HN, Reddit, Discord, Mastodon | | Not planned | No blog or newsletter exists; the others are closed to the persona (`persona.md`, "Platforms") |

## Categories

One file each in [categories/](categories/). Share is of posts in a normal week.

| Category | What | Share | Names Shoko | File |
|---|---|---|---|---|
| Field notes | One technique, with the command or the trade-off | 2 a week | No | [field-notes.md](categories/field-notes.md) |
| Ecosystem and research news | What changed in MCP, agent clients, vendor servers, or a paper; what it means for an agent setup | 2 a week | No | [news.md](categories/news.md) |
| Lightning digest | The three most important tech and science items of the week, one line each | 1 a week (Friday) | No | [news.md](categories/news.md) |
| Thought leadership | A position on agentic SDLC, search for agents or MCP design, argued from evidence | 1 every 2 weeks | No | [thought-leadership.md](categories/thought-leadership.md) |
| Build log | How Shoko is built and run by agents: what worked, what broke, what changed | 1 every 2 weeks, alternating with thought leadership | Yes, as the subject | [build-log.md](categories/build-log.md) |
| Takes and questions | A short opinion with its reason, or an open question to practitioners | 1 a week | No | [takes.md](categories/takes.md) |
| Shoko news and feature highlights | Something shipped, listed or reached; one feature and what it lets a team do | Only when there is news; at most 2 in any 10 posts | Yes | [shoko.md](categories/shoko.md) |
| Replies | Only where we are tagged, or in a thread we started | As they come | Rarely | [surfaces.md](surfaces.md), "Replies" |

## Cadence

Bluesky, from the week of 2026-12-14: **at most 7 posts a week, at most 1 a day**. A thread counts as one post. Shoko news takes a slot; it does not add one. Every slot may be skipped: a weak post is worse than none ([brand.md](../brand.md), "Silence over blabber"). Skipped slots are not made up.

Posts go out during the daily run (09:07 local, the timer in [README.md](../README.md)); the time of day cannot be chosen yet. Holiday weeks (2026-12-21 to 2027-01-01): 3 posts a week, no Shoko news (traffic is low; inference).

Caps in [persona.md](../persona.md), "Ratio and caps", set for this plan on 2026-12-08: own timeline 1 a day and 7 a week; at most 2 in any 10 own-timeline posts name Shoko. Replies in others' threads keep the 1-in-10 rule.

## Tone

Never salesy, anywhere: the banned list in [brand.md](../brand.md) holds for every category.

| Category | Register |
|---|---|
| Field notes, news, digest | Neutral and exact. Conclusion first, then the evidence. No adjectives a fact could replace |
| Thought leadership | Confident and argued. One claim, the reason, the condition under which it stops holding |
| Build log | Candid and specific. Says what broke as plainly as what worked. Numbers from our records |
| Takes and questions | Informal: shorter sentences, plain "we", one emoji allowed. Still an opinion plus its reason, never a dunk |
| Shoko news and features | Positive and optimistic: lead with what a team can do now. Facts only, no hype words, no exclamation marks |

## The week

```mermaid
flowchart TD
  F[Friday run] --> F1[Score last week: engagement per post, followers]
  F1 --> F2[Harvest ideas from sources.md into ideas.md]
  F2 --> F3[Prune expired ideas]
  F3 --> F4[Write next Monday to Sunday in schedule.md]
  D[Every run] --> D1{A slot today?}
  D1 -->|no| E[End]
  D1 -->|yes| D2[Evergreen slot: take the planned idea. News slot: pick from today's sources]
  D2 --> D3[Draft by the category file, then the surface rules]
  D3 --> D4[post-validator]
  D4 -->|PASS| D5[Post; row in posts.md; slot marked done with URL]
  D4 -->|FAIL twice, or nothing worth posting| D6[Slot marked skipped, with the reason]
```

Friday planning rules:

1. Fill the week from the category shares above. Evergreen slots (field notes, thought leadership, build log, takes) get an idea from [ideas.md](ideas.md) now. News slots get only a category: the topic is picked on the day, because news planned a week ahead is stale.
2. Shoko news is planned only for a release already live (a `## Live` comment, or the changelog), never for one that is expected.
3. No two posts on the same topic in one week. At most one post naming Shoko a week (Shoko news or build log), never two in a row.
4. Write what the week tests, if anything (one hypothesis at a time, [experiments.md](../experiments.md)).

Each post costs one sonnet draft, one opus review and one `post-validator` run: about 7 of each a week. There is no infrastructure or cash cost.

## Measure

Each Friday, from the public API: followers, and likes, reposts, replies and quotes per post. Write the week's totals per category in `metrics.md`. Visits from posts are not measured until #262.

Review on 2027-01-08, after 4 planned weeks. Double the category with the most engagement per post, drop the one with the least, and write the reason here. Stop rule (replaces E-02's): on 2027-02-05, if followers are under 25 (an inference, no benchmark), cut to 2 posts a week and put the hours into site pages.

## Decisions taken here (2026-12-08, the owner's request)

- "Random opinions" is the category "takes": an opinion always comes with its reason, so it keeps `brand.md`'s "knowledge over opinions".
- "Science and industry news" covers technology and science only. No funding, valuations, hires, lawsuits, outages or people.
- Own-timeline caps raised as above. The product-mention share on our own timeline rises from 1 in 10 to 2 in 10.
- On our own timeline a post that names Shoko needs no "Disclosure:" line: the handle `stillshoko.com` and the bio already say whose account it is. Replies in others' threads keep the line.
- No blog, newsletter or long-form persona channel is planned until one exists. Long form goes to site guide pages by `marketing` issue (the owner's N-22 choice (c), 2026-12-09).
