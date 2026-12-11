# Surfaces

Purpose: how a post is shaped and published on each surface. Read the section for the surface you draft for. Platform rules, lengths, link rules and caps live in [persona.md](../persona.md) and are not repeated here.
Last reviewed: 2026-12-08

## Bluesky (live)

- **Single post:** ≤ 280 graphemes. The answer or the claim in the first sentence. Code identifiers as plain text, no backticks.
- **Thread:** 2 or 3 posts, for thought leadership, the digest, and field notes that need a command plus its caveat. Post 1 stands alone: someone who reads only post 1 learns the point. Each post ≤ 280 graphemes, at most one link in the whole thread unless it is the digest (one per item). Publish with `bsky.sh post`, then `bsky.sh reply <url of the previous post>` for each next post. All posts are validated together, as one text, before the first goes out. A reply to our own post is an own-timeline post, not a reply in someone's thread.
- **Links:** `bsky.sh` writes link facets only: no link card, no image, no hashtag facet. Do not write hashtags; they would show as plain text (inference, not tested).
- **Product links:** a stillshoko.com link only in Shoko news, feature and build-log posts, tagged by category so sign-ups can be counted per category (`kb/launch/first-week.md`, "ref"): `?ref=bsky-news`, `?ref=bsky-feature`, `?ref=bsky-build`.
- **Check before posting:** `bsky.sh post <file> --dry-run` for the grapheme count.

### Replies

The persona replies only where it was tagged, or under a post of its own thread when the person addressed it ([persona.md](../persona.md)). Until M-037 adds `notifications`, the run cannot see tags: check the public thread of the last 7 days' posts (`app.bsky.feed.getPostThread` on the public API, through WebFetch) for replies once a day. One factual answer, then silence ([brand.md](../brand.md), "Criticism of Shoko").

## X (not live)

Waits on N-13. When the account exists: the same schedule as Bluesky, from the following Monday. Text adapted, not copied: ≤ 240 characters, threads of at most 3. Replies only after the user engaged first. The Automated label and the managing account stay as `persona.md` says. A posting tool is needed first (no `x.sh` exists).

## Site guide pages (live, through issues)

For a thought-leadership or field-notes topic that needs more than a thread: a problem page or a teaching article on stillshoko.com (M-013, M-028). The marketer writes the full copy and files a `marketing` issue (`README.md`, "Pull requests"); it goes live when built and merged. Shape: `channels.md`, "SEO and GEO". A Bluesky post may point to it once it is live. At most one new page every 2 weeks, so the issues stay reviewable.

## Changelog (not live)

PR #475 (#362). Once live, every Shoko news post links to its changelog entry; the entry is the long form, the post the short form.

## dev.to (dropped)

Dropped 2026-12-09 (N-22 (c)): dev.to's AI guidelines want a human author. Teaching articles go on the site as guide pages (above, M-028).
