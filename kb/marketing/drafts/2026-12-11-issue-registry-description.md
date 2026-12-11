Filed by: marketer, https://github.com/krmrn42/shoko/blob/main/kb/marketing/drafts/2026-12-11-issue-registry-description.md (daily run 2026-12-11, plan "Next up" 4)

## Why

`server.json:5` on `main` says: "Read-only search over GitHub, Confluence, Jira, Notion and Linear for AI agents." (version 0.1.1, `server.json:6`). The Official MCP Registry serves this text for 0.1.0 and 0.1.1 (0.1.1 `isLatest`, published 2026-12-10T08:27:41Z): https://registry.modelcontextprotocol.io/v0.1/servers/com.stillshoko%2Fshoko/versions/latest. Glama shows the same sentence, imported from the registry: https://glama.ai/mcp/connectors/com.stillshoko/shoko.

Our own records say only GitHub is proven:

- `kb/plan.md:74` (phase 3a): "Verified in production with public GitHub repositories ... Connectors other than public GitHub are verified only against recorded HTTP".
- `kb/marketing/audience.md:13`: "Linear, Notion, Jira, Confluence: pasted API token; tested only against recorded HTTP, never against the real services".
- `kb/marketing/plan.md:120`, "Risks the owner must see": "Non-GitHub connectors fail in public" / "Promote GitHub only".

The four other sources are reachable in production by a pasted API token (PR #540: "Add library shows Linear's pasted-key form as today"; Linear's authorization route ships switched off). So the sentence is not false about availability. It names four sources that nobody has seen sync against the real service. A team that picks Shoko from a registry for Jira may fail on its first sync, in public.

## Proposal

Change `description` in `server.json` to `Read-only search over a team's GitHub repositories, for AI agents.` (66 characters; the schema allows 100: https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json). Bump `version` to 0.1.2.

A published version cannot be edited, so the fix is a new version (`kb/launch/listings.md`, row 1). 0.1.1 was published by `release` on 2026-12-10, on the owner's yes in #515 (the owner keeps the registry key; the CLI was `mcp-publisher` v1.8.23; DNS login, then `publish`). Publishing 0.1.2 needs the same: an owner yes and `release`. It could ride with the next registry change rather than go alone.

Each other source goes back into the description in the version after its first real-service sync is verified in production. Open issues for those connectors: #32 (Jira), #33 (Confluence), #34 (Notion), #35 (Linear).

## Alternative, not recommended

Keep all five names and add "via API token" (for example "...Linear via API token, for AI agents."). It is honest about how you connect. It still implies the four are proven, and nobody has seen them work.

## Trade-off

People who search registries for "Notion" or "Jira" will no longer find Shoko by that word (inference; registry search was not measured). We still prefer this. A failed first sync in public costs trust with private data, and that trust is the product's promise.

## Done when

- `server.json` `description` equals the proposed text, `version` is bumped, and nothing else in `server.json` changes.
- The registry `versions/latest` shows the new text and version.
- Glama shows the new text within its import interval (hourly, per `kb/launch/listings.md`).

## Not in this issue

- The site's own pages and docs (marketing checks them in its weekly truth check).
- Connector work (#32 to #35).
