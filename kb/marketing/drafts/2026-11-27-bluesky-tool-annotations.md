# Bluesky post 2: MCP tool annotations are hints

Version 2 (2026-11-27): backticks removed after post-validator FAIL on gate 5 (Markdown is not rendered on Bluesky). Version 1 is not to be posted.

- Channel: Bluesky, own timeline, original post, account `stillshoko.com` (StillShoko Bot, `bot` self-label required first, M-027). Persona voice.
- Audience: engineers who build or use MCP servers and clients.
- Goal: earn trust with one correct, checkable fact (plan.md topic 4, MCP annotations). No product mention, no link, no hashtag, no @mention.
- Required approval: `post-validator` PASS on this exact text (guardrails.md, "Posting as the brand persona"). No owner approval.
- Status: 🚧 In progress. Draft written 2026-11-27; not yet validated, not posted. Post on a different day from post 1 (persona.md cap: 1 a day per timeline).

## Recommended text (variant A)

```
MCP tool annotations are hints, not guarantees. The spec says even the title annotation may not describe the tool faithfully. Clients should never base tool use decisions on annotations from untrusted servers. readOnlyHint defaults to false.
```

Graphemes: to be recounted by the tool. Sentences: 7, 12, 12 and 4 words.

## Alternative (variant B)

```
readOnlyHint: true on an MCP tool claims the tool does not modify its environment. It is a hint only. Per the spec, clients should never base tool use decisions on annotations from untrusted servers.
```

Graphemes: 201 of 280. Why not recommended: it leaves out that `title` is also a hint and that the default is false.

## Sources (all read 2026-11-27)

The same text is in the 2025-06-18 and in the latest (2026-07-28) schema reference; both were read.

| Claim | URL | Quoted sentence |
|---|---|---|
| All annotations are hints, not guaranteed | https://modelcontextprotocol.io/specification/2026-07-28/schema (section `ToolAnnotations`); same in https://modelcontextprotocol.io/specification/2025-06-18/schema | "NOTE: all properties in `ToolAnnotations` are **hints**. They are not guaranteed to provide a faithful description of tool behavior (including descriptive properties like `title`)." |
| Clients should never base decisions on annotations from untrusted servers | same | "Clients should never make tool use decisions based on `ToolAnnotations` received from untrusted servers." |
| `readOnlyHint` meaning and default | same | "`readOnlyHint`?: boolean. If true, the tool does not modify its environment. Default: false" |
| `title` is an annotation field | same | "`title`?: string. A human-readable title for the tool." |
| Related, not used in the post: clients must treat annotations as untrusted unless the server is trusted | https://modelcontextprotocol.io/specification/2025-06-18/server/tools | "For trust & safety and security, clients **MUST** consider tool annotations to be untrusted unless they come from trusted servers." |

Notes for the validator:

- "Spec" in the post means the MCP specification; both quoted versions agree.
- Sentence 3 paraphrases "never make tool use decisions based on" as "never base tool use decisions on"; same meaning.
- Dropped on purpose: "read-only is a property of the credential, so scope the token". It is a design recommendation, not a statement the spec makes, and I did not verify it against GitHub's token docs. It is an approved example in brand.md, but not a checked fact in this draft.
