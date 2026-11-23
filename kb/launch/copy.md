# Launch copy

Ready to paste. Voice: plain, no hype, no exclamation marks. Every claim below was checked against `kb/` or the code on 2026-11-22; the source is in brackets in the claims table at the end. Where a claim could not be checked it is left out.

Before pasting, three facts decide the wording. Check them on the day:

1. **Billing.** As of 2026-11-22 Stripe is not configured in production and paid plans cannot be purchased (`kb/plan.md` phase 4; the pricing page says so). Use variant A until checklist step 11 is done, then variant B.
2. **Indexing speed.** Until the Voyage payment method is added (owner action 11), a mid-sized repository takes an hour or more and very large single documents are deferred, so their library ends in error (`kb/owner-actions.md`). The long descriptions mention this. If the card has been added and a 1 MB repository syncs in minutes, delete that sentence.
3. **GitHub needs the app.** Since D25 every GitHub repository, public ones included, is added by installing the Shoko GitHub App on the account that owns it. Nobody can paste an arbitrary public repository to try Shoko, so do not write "try it on any public repo": say "install the GitHub App on your account and tick repositories".

## One line (under 80 characters)

```
Read-only search over your repos and docs for AI agents, through one MCP link.
```

78 characters.

Alternative, naming sources:

```
Let your agent search your GitHub, Jira, Confluence, Notion and Linear.
```

71 characters.

## 50 words

```
Shoko gives AI agents read-only search over a team's GitHub, Confluence, Jira, Notion and Linear. Add a library, give your agent one link, and it can glob, grep and search (keyword, semantic or hybrid) what you allow. A remote MCP server with OAuth. Free up to 100 MB. No seats.
```

50 words.

## 150 words

Variant A (paid plans not on sale yet):

```
Shoko gives AI agents read-only search over a team's GitHub, Confluence, Jira, Notion and Linear, through one remote MCP server with OAuth.

You add a library, which is one connected source, and give your agent a link. The agent sets itself up and gets five tools: list_libraries, glob, grep, search and read. Search is keyword, semantic or both. Every tool is read-only.

Access is granted per library, to people and agents, through groups. Shoko does not copy per-page permissions from the source, so anyone granted a library can search all of it.

GitHub connects through the Shoko GitHub App: install it on your account, tick repositories, no token. Linear, Notion, Jira and Confluence connect with a token you paste for now. Source tokens are encrypted, and deleting a library removes its index.

The free plan holds 100 MB and 3 libraries, synced daily. Paid plans are not on sale yet. Planned pricing is per GB of text, with a $5 monthly minimum, no seats.
```

Variant B (Stripe live): replace the last paragraph with:

```
The free plan holds 100 MB and 3 libraries, synced daily. Paid plans are per GB of extracted text per month, by sync frequency: $5 daily, $8 hourly, $12 every five minutes, with a $5 monthly minimum. No seats. Searches are not metered.
```

## Show HN

The Hacker News guidelines say not to post generated text. This section is a draft of facts for you to rewrite in your own words, not text to paste. Keep the numbers and limits exactly as true as they are here. Post only after the prerequisite in `listings.md` ("Show HN prerequisite") is settled.

Title (80 characters or fewer):

```
Show HN: Shoko, read-only search over your repos and docs for AI agents (MCP)
```

77 characters.

First comment, first person, to rewrite:

```
I built Shoko because my coding agent could not search the places where my team's knowledge lives, and the vendor MCP servers each cover one tool. Shoko is one remote MCP server in front of a library per source: GitHub, Confluence, Jira, Notion and Linear. You add a library, paste one link to your agent, and it gets five read-only tools: list_libraries, glob, grep, search (keyword, semantic or hybrid) and read.

I am a solo founder, so here are the limits.

- Shoko does not mirror per-page permissions. Access is per library, through groups. Anyone granted a library can search all of it.
- Connecting a private source means pasting a token (a GitHub fine-grained token, a Linear key, a Notion integration secret, an Atlassian API token). They are encrypted at rest and used only to sync. There are no OAuth apps for the sources yet.
- GitHub has run against the real service (a public repository in production before the GitHub App became the only way; the app's sync against a real installation in a local run). Linear, Notion, Jira and Confluence are tested against recorded responses, so expect bugs there. Tell me and I will fix them.
- It is an index, not a live query. A library syncs daily on the free plan, so results can be up to a day behind, and a deletion at the source can take up to a day to leave search.
- Large first syncs are slow right now because of the rate limit on my embedding account.
- It is one person: no SOC 2, no SSO, no uptime guarantee.

The free plan is 100 MB and 3 libraries. [Billing line: paid plans are not on sale yet / paid plans are per GB of text, $5 a month minimum, no seats.] Indexed text goes to turbopuffer for search and to Voyage AI for embeddings; hosting is on Google Cloud in the United States. Shoko does not train on your content.

It works with Claude Code, which I have tested as a client against the production service. The docs list Claude, ChatGPT, Cursor and VS Code too, from their documentation; I have not run those myself.

One design choice I am unsure about: I return indexed text inside a block with a random id on every call and tell the agent to treat it as data. It does not stop an agent from following instructions hidden in a page, and I would like to hear how others handle that.

https://stillshoko.com
```

## FAQ

Short answers for the site, directory listings and replies.

**Can Shoko change anything in my sources?**
No. All five tools are read-only and are annotated that way, and you give Shoko read-only credentials. Create them with the narrowest scope the source allows.

**Who can read a library?**
Whoever you grant it to, through groups, people or agents. Owners and admins read every library in their organization. Shoko does not copy per-page permissions from your source: a restricted Confluence page in an indexed space is searchable by everyone granted that library. Index only what the whole group may read.

**What does it cost?**
Free: 100 MB of text and 3 libraries, synced daily, no card. Paid plans are priced per GB of extracted text per month by how often it syncs ($5 daily, $8 hourly, $12 every five minutes), with a $5 monthly minimum, no seats, and searches not metered. [Variant A: Paid plans cannot be purchased yet.]

**Where does my data go, and can I delete it?**
Extracted text is stored in the search index at turbopuffer and sent to Voyage AI to compute embeddings. Hosting is on Google Cloud in the United States. Deleting a library removes its index, document records and stored token, usually within minutes. Shoko does not use your content to train models.

**How fresh are the results?**
Shoko is an index, so it lags the source by up to the sync interval: a day on the free plan. Each library gets one full sync a day. `list_libraries` returns `last_synced_at` so the agent can see how fresh a library is.

## Claims checked

| Claim | Source |
|---|---|
| Five read-only tools, annotated read-only | `packages/mcp-tools/src/server.ts` (`readOnlyHint: true`), `apps/web/content/docs/tools.md`, D3 |
| Sources and how they connect (the Shoko GitHub App for GitHub; pasted tokens otherwise, until issues #32 to #35) | D4, D25, `apps/web/app/(marketing)/page.tsx` sources list |
| Remote MCP server with OAuth; API keys for headless agents | D10, D11, `connect.md` |
| Search modes keyword, semantic, hybrid | D3, `tools.md` |
| Free 100 MB, 3 libraries, daily sync | D6, `_lib/pricing.ts` via the pricing page |
| $5 / $8 / $12 per GB, $5 minimum, no seats, searches not metered | D5, `content/pages/pricing.md` |
| Paid plans cannot be purchased yet | `kb/plan.md` phase 4; `billingNote` in `_lib/content.ts` |
| No per-page permissions | D2, `content/pages/security.md` |
| Tokens encrypted at rest | D15, `security.md` (AES-256-GCM, key in Secret Manager) |
| Deleting a library removes index, records, token within minutes | `security.md`, "Deletion" |
| turbopuffer, Voyage AI, Google Cloud US | `security.md`, "Where your data lives" |
| No training on your data | `security.md` |
| GitHub tested against the real service (the app's sync against a real installation locally, 2026-11-22); the linking screens in production not yet; other connectors against recorded HTTP | `kb/plan.md` phase 3a, issue #31 |
| Claude Code tested as a real client in production | `kb/infra.md` verification tables (Claude Code 2.1.330) |
| Other clients documented from their docs, not run | docs pages say "These follow ... guide"; no kb record of running them |
| One full sync a day, deletions at the source can take up to a day | D14a, `pricing.md` |
| Slow large first syncs; deferred large documents | `kb/owner-actions.md` action 11 |
| No SOC 2, no SSO, no uptime guarantee | `security.md`, "What we do not have" |

Left out because it could not be checked: any speed claim ("in minutes"), any user or customer count, any comparison number against a vendor server, uptime, and any claim about ChatGPT, Cursor or VS Code working in production.
