# Field notes

One technique an engineer can use today, with the command, the setting or the trade-off. The persona's core category and its first five posts (`posts.md`). Shoko is never named.

## What counts

- A how-to for agents and MCP: client configuration, credentials, search, indexing, tool design, prompt-injection defence (`brand.md`, "We speak on").
- A failure mode and its fix, a default worth changing, a trade-off with what it depends on.
- Not: a tip whose only answer is Shoko (that is a feature highlight), a list of "10 tips", anything we have not checked in the docs or by running it.

## Shape

| Surface | Shape |
|---|---|
| Bluesky single | Claim in sentence 1. The command or setting in sentence 2. The limit or caveat in sentence 3. No link, or one to the spec or vendor doc |
| Bluesky thread (2 to 3) | When the caveat needs its own post. Post 1 still holds the whole point |
| Site guide page | When the topic needs steps, config blocks or a comparison (`surfaces.md`) |

## Tone

Neutral, exact, imperative where it is an instruction ("Scope the token", not "You might want to consider scoping"). The `brand.md` "We write" column is the model.

## Before drafting

- The idea's source is a doc, a spec line, or something we ran. Note which in the draft file.
- Not a repeat: search `posts.md` and `drafts/` for the topic. A follow-up must add a new fact.

## Example (post 5, 2026-12-07, `drafts/2026-12-07-bluesky-grep-vs-semantic.txt`)

> Grep misses meaning: a search for retry will not find code that only says backoff. Semantic search misses exact strings: an error code or function name can rank below text that sounds close. For an AI agent: grep for identifiers, semantic for concepts, then merge the results.
