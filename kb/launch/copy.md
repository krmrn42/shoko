# Launch copy

Ready to paste, except the Show HN section, which is a facts sheet to write from. Voice: plain, no hype, no exclamation marks. Every claim below was re-checked against `kb/` and the code on 2026-11-26, and the sign-up and sign-in claims again on 2026-11-27 (after Google sign-in went live); the whole file against the merged changes up to PR #314 on 2026-12-02 (webhooks, Claude Code, analytics), and again up to PR #443 on 2026-12-07 (Checkout closed, #406; query-embedding allowance, #359); the source is in the claims table at the end. Where a claim could not be checked it is left out. The promise and vocabulary follow `kb/marketing/messaging.md`.

Before pasting, two facts decide the wording. Check them on the day:

1. **Billing.** Stripe live billing has been on in production since 2026-11-23 (`kb/plan.md` phase 4, `kb/launch-checklist.md` step 11, which is still 🚧). Paid plans cannot be bought until the paid-plan bound is live (#350, #406; Checkout closed in production 2026-12-06, `PAID_PLANS_ON_SALE = false`, verified in #411). State prices only as the pricing page shows them; never invite an upgrade. Not yet shown in live mode: metered usage on a customer's invoice (issue #50), renewals and failed payments. Do not write about how billing behaves beyond the prices on the pricing page.
2. **GitHub needs the app.** Since D25 every GitHub repository, public ones included, is added by installing the Shoko GitHub App on the account that owns it. Nobody can paste an arbitrary public repository to try Shoko, so do not write "try it on any public repo": say "install the GitHub App on your account and tick repositories".

## One line (under 80 characters)

```
Read-only search over your repos and docs for AI agents, through one MCP link.
```

78 characters.

Alternative, naming sources:

```
Search your GitHub repos, Notion, Linear, Jira and Confluence from one link.
```

76 characters.

## 50 words

```
Shoko gives AI agents read-only search over every GitHub repository a team adds, plus Notion, Linear, Jira and Confluence. Add a library, give your agent one link, and it can glob, grep and search what you allow. A remote MCP server with OAuth. Free up to 100 MB. No seats.
```

50 words.

## 150 words

```
Shoko gives AI agents read-only search over every repository and doc a team adds, through one remote MCP server with OAuth. GitHub comes first; Notion, Linear, Jira and Confluence follow.

You add a library, which is one connected source, and give your agent a link. It sets itself up and gets five read-only tools: list_libraries, glob, grep, search (keyword, semantic or both) and read. Tested with Claude Code.

Access is granted per library, to people and agents, through groups. Shoko does not copy per-page permissions, so anyone granted a library can search all of it.

GitHub connects through the Shoko GitHub App: tick repositories, no token. Linear, Notion, Jira and Confluence take a pasted token for now and have only been tested against recorded responses. Tokens are encrypted; deleting a library removes its index.

Free: 100 MB, 3 libraries, synced daily. Paid, per GB of extracted text: $5 daily, $8 hourly, $12 every five minutes, $5 monthly minimum. No seats. Searches are not metered. Paid plans cannot be bought yet.
```

About 170 words.

## Show HN

**This is a facts sheet for the owner, not a post.** The Hacker News guidelines say not to post generated or AI-edited text, so write the title and the first comment yourself, in your own words. Every fact below is true as of 2026-11-26; keep the numbers and limits exactly as true as they are here. Post only after the prerequisite in `listings.md` ("Show HN prerequisite") is settled.

Title: starts with "Show HN:", 80 characters or fewer. Say what it is (read-only search over a team's repos and docs for AI agents, one MCP link). Nothing else is needed.

What it is
- One remote MCP server in front of a library per connected source. Five read-only tools: `list_libraries`, `glob`, `grep` (regex, with line numbers), `search` (keyword, semantic or hybrid) and `read` (by line range). Search runs across every library the caller may read.
- Why: a coding agent sees the repo it runs in, not the other repos, wiki or tickets, and each vendor MCP server covers one tool.
- Built and run by one person.

Limits to state plainly
- No per-page permissions. Access is per library, through groups; anyone granted a library can search all of it.
- GitHub goes only through the Shoko GitHub App (Contents read and Metadata read, nothing else, no token). It has run in production: a repository added through the app, synced, and searched by an agent with all five tools (2026-11-23). GitHub's webhooks for a repository added or removed and for an uninstall were delivered and answered 200 in production on 2026-12-01 (issues #51 and #123, `kb/launch-checklist.md` step 5); the check at each sync still decides (`apps/web/content/docs/sources/github.md:37`).
- Linear, Notion, Jira and Confluence take a pasted token, encrypted at rest, used only to sync. They have been tested only against recorded HTTP, never against the real services. OAuth for them is planned (issues #32 to #35), no date.
- It is an index, not a live query. Free plan: a library syncs daily, so results can be up to a day behind and a deletion at the source can take up to a day to leave search. Paid plans sync hourly or every five minutes. `list_libraries` shows `last_synced_at`.
- One person: no SOC 2, no SSO, no uptime guarantee.
- Only Claude Code has been run as a client against production. Claude, ChatGPT, Cursor and VS Code are in the docs, taken from their documentation, and have not been run.
- No sign-up-free way to try it: an account is needed (email and password with a verified address, or Continue with Google for Gmail and Google Workspace addresses, no password and no verification email), and a public repository cannot be indexed without installing the app on its account. Sign-in with Google is each person's choice; Shoko has no enforced single sign-on.

Numbers
- Free: 100 MB and 3 libraries, daily sync, no card. Paid: per GB of extracted text per month, $5 daily, $8 hourly, $12 every five minutes, $5 monthly minimum, no seats, searches not billed (fair-use rate limits apply, including a daily allowance of semantic-search query tokens per organization, PR #359). Stripe live since 2026-11-23; Checkout closed since 2026-12-06, so paid plans cannot be bought yet.
- Indexed text goes to turbopuffer (search) and Voyage AI (embeddings); hosting is Google Cloud in the United States; Shoko does not train on content, and Shoko has opted out of training at Voyage (`security.md`).

One open design question you may want to ask the thread
- Indexed text is returned inside a block with a random id on every call and the agent is told to treat it as data. That does not stop an agent from following instructions hidden in a page. How do others handle it?

Link: `https://stillshoko.com/?ref=show-hn` (the `ref` tag is recorded as the sign-up source, `first-week.md` query 1).

## FAQ

Short answers for the site, directory listings and replies.

**Can Shoko change anything in my sources?**
No. All five tools are read-only and are annotated that way. The Shoko GitHub App has two read permissions and no write access. For Linear, Notion, Jira and Confluence you paste a token: create it with the narrowest scope the source allows.

**Who can read a library?**
Whoever you grant it to, through groups, people or agents. Owners and admins read every library in their organization. Shoko does not copy per-page permissions from your source: a restricted Confluence page in an indexed space is searchable by everyone granted that library. Index only what the whole group may read.

**What does it cost?**
Free: 100 MB of text and 3 libraries, synced daily, no card. Paid plans are priced per GB of extracted text per month by how often it syncs ($5 daily, $8 hourly, $12 every five minutes), with a $5 monthly minimum, no seats, and searches not metered. Paid plans cannot be bought yet, so everyone is on the free plan for now.

**Where does my data go, and can I delete it?**
Extracted text is stored in the search index at turbopuffer and sent to Voyage AI to compute embeddings. Hosting is on Google Cloud in the United States. Deleting a library removes its index, document records and stored token, usually within minutes. Shoko does not use your content to train models.

**How fresh are the results?**
Shoko is an index, so it lags the source by up to the sync interval: a day on the free plan, an hour or five minutes on paid plans. Each library also gets one full sync a day. `list_libraries` returns `last_synced_at` so the agent can see how fresh a library is.

## Claims checked

| Claim | Source |
|---|---|
| Five read-only tools, annotated read-only | `packages/mcp-tools/src/server.ts` (`readOnlyHint: true`), `apps/web/content/docs/tools.md`, D3 |
| Sources and how they connect (the Shoko GitHub App for GitHub; pasted tokens otherwise, until issues #32 to #35) | D4, D25, `apps/web/app/(marketing)/page.tsx` sources list |
| Remote MCP server with OAuth; API keys for headless agents | D10, D11, `connect.md` |
| Search modes keyword, semantic, hybrid | D3, `tools.md` |
| Free 100 MB, 3 libraries, daily sync | D6, `_lib/pricing.ts` via the pricing page |
| $5 / $8 / $12 per GB, $5 minimum, no seats, searches not metered | D5, `content/pages/pricing.md` |
| Stripe live billing in production; paid plans cannot be bought until the paid-plan bound is live (#350, #406) | `kb/launch-checklist.md` step 11, `kb/plan.md` phase 4 (first real payment 2026-11-23); `packages/config/src/paid-plans.ts` (`PAID_PLANS_ON_SALE = false`); `kb/infra.md` (Checkout closed since `5152ee2`, 0 open sessions, 0 paid organizations; #411) |
| No per-page permissions | D2, `content/pages/security.md` |
| Tokens encrypted at rest | D15, `security.md` (AES-256-GCM, key in Secret Manager) |
| GitHub App: two read permissions, no token | D24, `security.md` "GitHub" |
| Listed in the Official MCP Registry as `com.stillshoko/shoko` 0.1.0, one `streamable-http` remote `https://mcp.stillshoko.com/mcp`, namespace proved by a DNS TXT record on stillshoko.com; published 2026-12-07 UTC | `server.json`; registry API `https://registry.modelcontextprotocol.io/v0.1/servers?search=stillshoko` read 2026-12-07 (`publishedAt` 2026-12-07T03:37:49Z); issue #76, comment of 2026-12-07 |
| Deleting a library removes index, records, token within minutes | `security.md`, "Deletion" |
| turbopuffer, Voyage AI, Google Cloud US | `security.md`, "Where your data lives" |
| No training on your data, Voyage opt-out | `security.md` (the opt-out is the owner's statement, `kb/launch-checklist.md` step 9) |
| GitHub through the app run in production (library added, synced, five tools); webhooks for repository add/remove and uninstall delivered and answered 200 in production on 2026-12-01 (checked as the bot account `stillshokobot`, PR #244) | `kb/launch-checklist.md` step 5, `kb/plan.md` rows 2 and "Definition of ready" 1, issues #51 (closed) and #123 |
| Linear, Notion, Jira, Confluence tested only against recorded HTTP | `kb/plan.md` phase 3a, `kb/marketing/audience.md` |
| Claude Code tested as a real client in production | `kb/plan.md` phase 3b, `kb/infra.md` (Claude Code 2.1.330 on 2026-11-22; again 2.1.334 on 2026-12-02: sign-in, the consent page and `list_libraries`, "Verified on 2026-12-02 UTC", deploys `60aa253` and `6b91bea`) |
| Other clients documented from their docs, not run | `docs/connect/claude.md:18` and `chatgpt.md:18` say the steps follow the vendor's documentation; no kb record of running them |
| One full sync a day, deletions at the source can take up to a day | D14a, `pricing.md` |
| Hourly and five-minute sync on paid plans | D5, `pricing.md` |
| No SOC 2, no SSO, no uptime guarantee | `security.md`, "What we do not have" (no SAML or enforced single sign-on; sign-in with Google is each person's own choice) |
| Sign-up by email and password or Continue with Google (Gmail and Workspace addresses; no password, no verification email); Google sees only name, email, picture | `apps/web/content/docs/quickstart.md:14-17`, `security.md:27-29`; live on stillshoko.com/sign-in since 2026-11-27 (PR #93 mounted the secrets; web revision `web-00022-gzp`, PR #107's record; page read 2026-11-27) |
| Open client registration (`POST /oauth2/register`) stores a client only if every return address is loopback `http` (`127.0.0.1`, `[::1]` or `localhost`, any port), an app's own scheme, or the documented sign-in callback of Cursor, Claude, ChatGPT or VS Code; anything else is refused with `invalid_redirect_uri` and nothing is stored; clients identified by a Client ID Metadata Document do not register this way and are unaffected; any other client connects with an API key; live since 2026-12-03 | D10; `packages/auth/src/registration-redirects.ts` (`registrationRedirectAllowed`, `VENDOR_CALLBACKS`), `packages/auth/src/server.ts` (`/oauth2/register`: `refusedRegistrationRedirect`, then `APIError` `invalid_redirect_uri`); `apps/web/content/docs/connect/other.md` "Interactive clients"; `kb/infra.md` (deploy `0def0df`, PR #315, #295, live 2026-12-03 00:13 UTC, refusal checked in production: 400, rows 2 → 2) |
| An Allow covers only the return address the consent page showed; any other address gets the page again, which names it; a loopback address counts without its port; the page shows the full return address; live since 2026-12-02 | D10, D17; `packages/auth/src/consent-return-address.ts` (`returnAddressKey`, `returnAddressAllowed`); `apps/web/lib/consent.ts` (`returnAddress`) and `apps/web/app/(auth)/consent/page.tsx` ("Returns to" / "Will return to"); `kb/infra.md` (deploy `60aa253`, PR #267, #145, live 2026-12-02 07:07 UTC) |
| An authorization error for a client the person has not approved ends on Shoko's `/auth-error` page, never at the client's address; live since 2026-12-02 | D17; `packages/auth/src/server.ts` (`/oauth2/authorize` after-hook, `AUTH_ERROR_PATH = "/auth-error"`); `kb/infra.md` (deploy `6b91bea`, PR #308, #113, live 2026-12-02 15:01 UTC: `invalid_scope`, `prompt=none` and `response_type=token` all landed on `/auth-error`) |
| "Ink on paper": near-black on off-white, faint rules between parts, no accent colour of our own (a third party's mark excepted, D21a), controls keep a visible edge, dark mode is the same reversed; live since 2026-12-02 | D21, D21a; `packages/ui/src/styles.css` (`--shoko-fg` on `--shoko-bg`, `--shoko-rule` "faint by design", `--shoko-edge` at least 3:1, a dark block, `--color-*: initial`); `kb/infra.md` (deploy `ee95fce`, PR #261, #257, live 2026-12-02 03:45 UTC) |
| A client allowed in two or more of a person's organizations (that they are still a member of) gets the consent page with the organization picker on every reconnect; a client allowed in one organization reconnects there with no page while that organization is the session's active one; live since 2026-11-28 | D17; `packages/auth/src/consent-choice.ts` (`mustChooseOrganization`); `kb/infra.md` (deploy `928d59d`, PR #155, #99, live 2026-11-28 02:04 UTC; "Verified on 2026-11-28 UTC") |
| Guide "Grep vs semantic search for AI agents" (#502), S1: Shoko is read-only; every tool is annotated read-only | D2, D3; `apps/web/content/docs/tools.md:8` ("Every one is read-only and is annotated that way"); `packages/mcp-tools/src/server.ts:129` (`readOnlyHint: true`); `kb/infra.md` (deploy `660de36`: the cited files read on `main` are those of the deploy) |
| Guide #502, S2: Shoko reads GitHub through the Shoko GitHub App, so no token is pasted | D24, D25; `apps/web/content/docs/sources/github.md:12` ("You never create, paste or store a token, and there is no way to add a repository by its URL"); `apps/web/content/pages/security.md:40`; `kb/infra.md` (deploy `660de36`) |
| Guide #502, S3: one library is one repository, on its default branch | D2; `apps/web/content/docs/sources/github.md:8` |
| Guide #502, S4: five tools, `list_libraries`, `glob`, `grep`, `search`, `read`; `grep` returns line numbers | D3; `apps/web/content/docs/tools.md:8` and the table at `:11-16` (`grep` row `:14`) |
| Guide #502, S5: `grep` takes a regular expression in ripgrep's syntax (Rust regex; no look-around or backreferences) | `apps/web/content/docs/tools.md:115` ("The syntax is ripgrep's (Rust regex)"); `packages/mcp-tools/src/tools/grep.ts` (the tool description, "ripgrep / Rust syntax") |
| Guide #502, S6: `search` ranks by keyword (BM25), semantic or hybrid; hybrid is the default | D3; `apps/web/content/docs/tools.md:166`; `packages/mcp-tools/src/tools/search.ts:19` (description), `:46` (`args.mode ?? "hybrid"`) |
| Guide #502, S7: hybrid fuses the keyword and semantic rankings with reciprocal rank fusion | D12; `packages/search/src/search-service.ts:481-486` (`multiQuery` of a keyword and a semantic query, `rerank_by: ["RRF"]`) |
| Guide #502, S8: `glob`, `grep` and `search` cover every library you can read; nothing is cloned | `apps/web/content/docs/tools.md:18`; `apps/web/content/guides/claude-code-multiple-repos.md:41` (the live guide says "Nothing is cloned"); `packages/mcp-tools/src/server.ts:32` |
| Guide #502, S9: nothing is cloned (the same sentence as the live guide) | `apps/web/content/guides/claude-code-multiple-repos.md:41` (live guide); `apps/web/content/docs/tools.md:8` ("They mirror the tools coding agents already use on files"; the tools read the index, `security.md:59`) |
| Guide #502, S10: results cite `library:path:line`; `read` takes a line range | `apps/web/content/docs/tools.md:16` (`read` row), `:20` ("Results name documents as `library:path`, with `:line` or `:start-end` after them") |
| Guide #502, S11: across libraries, `search` results take turns, each library's best hit first; scores from different libraries are not compared | `apps/web/content/docs/tools.md:193`; `packages/search/src/search-service.ts:690` (merge "by reciprocal rank: each library's first hit, then" the second) |
| Guide #502, S12: the server tells the agent to start with hybrid search for a question and use grep for an exact name, identifier or error message | `packages/mcp-tools/src/server.ts:33` (`SERVER_INSTRUCTIONS`, item 2) |
| Guide #502, S13: the index is a copy that lags the source; `list_libraries` returns `last_synced_at` | `apps/web/content/docs/sync-and-limits.md:8` ("The copy lags the source by up to the sync interval"), `:45`; `apps/web/content/docs/tools.md:59` |
| Guide #502, S14: the index skips some text files, such as lockfiles and dependency and build directories | `apps/web/content/docs/sources/github.md:50-51` (and `:47-55`, "What is skipped") |
| Guide #502, S15: the text is stored at turbopuffer; Voyage AI embeds the text and the query of a semantic or hybrid search | D12; `apps/web/content/pages/security.md:59` |

Left out because it could not be checked: any speed claim ("in minutes", "fast"), any user or customer count, any comparison number against a vendor server, uptime, and any claim about ChatGPT, Cursor or VS Code working in production. Also left out, because they are switched off or not live: the spending-limit email to owners (D32, PR #306; on in production since `353f0d5`, 2026-12-03, but it goes only to owners of paid organizations and there are none, so no claim is made; D33 removes the spending limit), and any statement about analytics other than "none today" (PostHog, D31, PR #274, is off in production; it goes live only after the privacy and subprocessor pages say so, issue #262; `kb/infra.md`, "Verified on 2026-12-02 UTC").
