# Bluesky post 4, 2026-12-04: index freshness

Topic: `plan.md` "First topics" 6. Platform: Bluesky, `stillshoko.com`, own timeline, no link, no product mention. Experiment E-02, post 4 of 8.
Status: ✅ Done, live: https://bsky.app/profile/stillshoko.com/post/3n3ucdyivji2p (exact text: `2026-12-04-bluesky-index-freshness.txt`, 275 graphemes by `bsky.sh --dry-run`).

## Chain

| Step | Who | Result |
|---|---|---|
| Draft | sonnet | Variants A (247) and B (251); all sentences design advice, no outside fact; no MCP claim. MCP 2025-11-25 tools page read: no freshness field in tool results |
| Final review | opus | Rewrote from B. Defects fixed: "cannot see" / "look the same" were absolute (an agent can infer age from content dates); "as of" and "a timestamp reports the lag" overclaim, because changes-only syncs miss deletions until the daily full sync (`apps/web/content/docs/sync-and-limits.md:31-41`, D14a), which is true of Shoko too; "in the tool result" implied a per-hit timestamp, which Shoko's search results do not carry; "urgent" replaced by "must be current" |
| Validator | `post-validator` | PASS 2026-12-04, all gates (gate 6 N/A, own timeline). Rules read that day: Bluesky community guidelines (2025-09-19), terms (2025-08-14), atproto bot guide |
| Post | marketer, `bsky.sh post --validated` | `at://did:plc:dt6o253w2zcdavnyiy53taeg/app.bsky.feed.post/3n3ucdyivji2p`; `whoami` after: 4 posts, 0 followers |

## Fit with Shoko (verified by the marketer on this checkout)

- `list_libraries` returns `last_synced_at`, null before the first sync: `packages/mcp-tools/src/tools/list-libraries.ts:13,34`.
- The post asks for the timestamp on "the tool that lists sources", not on every hit, so it matches what Shoko does.

## Cap note (validator)

Counted as a rolling 7 days, this post fills the timeline cap of 3 (2026-11-28, 2026-12-02, 2026-12-04). Next timeline post: 2026-12-05 at the earliest; the plan's pace (2 a week) puts it at 2026-12-07 or later.
