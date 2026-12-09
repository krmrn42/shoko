# Experiments

One row per experiment. One hypothesis each, one metric, a cost. Decision is scale, change or stop; a stopped experiment says why in the result.

| Id | Hypothesis | Channel | Cost | Metric | Result | Decision |
|---|---|---|---|---|---|---|
| E-01 | Disclosed AI-written how-to articles on dev.to bring search readers | dev.to | $0 | Reads, reactions, search traffic to the articles | Not run: `post-validator` FAIL on dev.to's AI guidelines before any upload (2026-11-28) | Stop pending N-22 |
| E-02 | Disclosed how-to posts from the bot account on our own Bluesky timeline (M-020, 2 a week) build an audience that later sends visits | Bluesky | $0 cash; per post one sonnet draft, one opus review, one `post-validator` run | Followers and engagement (likes, reposts, replies) per post, from the public API; visits not measured until #262 | Started 2026-11-27, row added 2026-12-03: 3 posts, 0 followers, 1 like known (post 1). 2026-12-04: post 4 live; 4 posts, 0 followers (`bsky.sh whoami`); posts 1 to 3: 1 like, 0 reposts, 0 replies, 0 quotes (public API, read through a summarising fetch). 2026-12-07: post 5 live (grep vs semantic search); 5 posts, 0 followers; posts 2 to 5 all 0 engagement (public API) | Changed 2026-12-08 (owner's request): the 2-a-week how-to plan became the content plan ([content/README.md](content/README.md)), up to 7 posts a week in seven categories. This stop rule is replaced by the plan's: review 2027-01-08, stop rule 2027-02-05 (followers under 25: cut to 2 a week) |
| E-00 | Baseline: no experiment has run | none | $0 | see [metrics.md](metrics.md) | not measured yet | n/a |
