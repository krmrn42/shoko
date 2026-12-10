# Launch listings

Checked on 2026-11-22 against each service's live documentation. Directory processes change often: re-read the cited page on the day you submit. Nothing here has been submitted. Every row is ❌ Not started.

Cost rule: every listing must cost $0. Paid options exist on some services (named below) and are skipped.

## Do these first, in this order, on launch day

All listings need the final URLs, so they come after checklist step 4 ("Switch the public URLs", `kb/launch-checklist.md`) and are step 12 of it.

Prerequisites that apply to every row:

- P1. `https://stillshoko.com` and `https://mcp.stillshoko.com` answer with valid certificates, and `curl https://mcp.stillshoko.com/.well-known/oauth-protected-resource/mcp` shows `resource: https://mcp.stillshoko.com/mcp` (checklist step 4).
- P2. Legal pages final: no draft marker and no `[TODO` on terms, privacy, subprocessors (checklist step 9). Directories link to the privacy policy.
- P3. `support@`, `security@` and `hello@stillshoko.com` reach you (checklist step 10).
- P4. The billing sentence: Paid plans cannot be bought until the paid-plan bound is live (#350, #406). State prices only as the pricing page shows them; never invite an upgrade. (Checkout was closed in production on 2026-12-06, PR #406, verified by `release` in PR #411.)
- P5. A public GitHub repository, for the rows that need one. `kb/research/go-to-market.md` 2.1 suggests `stillshoko/mcp` holding a README, example configs, `server.json` and a changelog. The Shoko repository is private and stays so. Copy `server.json` (repository root) into it.

## Ordered table

| # | Where | Submission URL | What it needs (from the cited page) | Cost | What must be true first | Status |
|---|---|---|---|---|---|---|
| 1 | Official MCP Registry | CLI, no web form: `mcp-publisher publish` ([quickstart](https://modelcontextprotocol.io/registry/quickstart)) | `server.json` with a `remotes` entry (see below); name `com.stillshoko/shoko` proved by a DNS TXT record on the apex of `stillshoko.com`; the remote URL must be publicly accessible; `description` at most 100 characters ([remote servers](https://modelcontextprotocol.io/registry/remote-servers), [authentication](https://modelcontextprotocol.io/registry/authentication)). Registry is in preview: data resets can happen | $0 | P1 to P3, and the TXT record published (see "Registry: ownership and publishing") | ✅ Live since 2026-12-07 (UTC; registry `publishedAt` 2026-12-07T03:37:49Z): `com.stillshoko/shoko` 0.1.0 published by the owner (evidence: issue #76 comment, 2026-12-07; re-checked 2026-12-07, see "Check 2026-12-07"). 0.1.1 live since 2026-12-10 (icons), both versions active: see "Check 2026-12-10" |
| 2 | Claude Connectors Directory | [claude.ai/directory/manage](https://claude.ai/directory/manage), Submit new, MCP connector ([submission](https://claude.com/docs/connectors/building/submission)) | Remote HTTPS URL; OAuth 2.0; every tool has a `title` and `readOnlyHint` or `destructiveHint` (Shoko sets title and `readOnlyHint: true` on all five, `packages/mcp-tools/src/server.ts`); you ran every tool as a custom connector or in MCP Inspector; documentation URL (`https://stillshoko.com/docs`), privacy policy URL (`https://stillshoko.com/privacy`), support contact (`support@stillshoko.com`), icon; listing: name up to 100, one-liner up to 200, description up to 2,000 characters; the seven compliance acknowledgments (read them: they cover prompt injection and conversation data). Your account must be on a paid Claude plan. Listed as "Community" after an automated scan; "Verified" is a separate review. Escalation: `mcp-review@anthropic.com` | $0 (needs a paid Claude plan you already hold; not verified that the owner has one) | P1 to P3. Auth metadata must be reachable from Anthropic's egress range `160.79.104.0/21`, so no WAF rule may block it ([authentication](https://claude.com/docs/connectors/building/authentication)). Shoko serves DCR and CIMD (D10) | ❌ Not started |
| 3 | Smithery | **Superseded 2026-11-27: no known way to submit** (see "Survey 2026-11-27"). Old command: `smithery mcp publish ...` | Smithery's own notice says the CLI, accounts and API keys shut down on 2026-10-31 and the site stays as a public directory run by Arcade.dev. No submission path is stated | n/a | Do not use | ❌ Not started (skip) |
| 4 | Glama | **Superseded 2026-11-27: follows from row 1, no repository needed** (see "Survey 2026-11-27"). Fallback: Add Connector on glama.ai/mcp/connectors (sign-in) | Glama's FAQ: "A hosted server needs no repository" and "No separate Glama submission is needed if you publish to the official MCP Registry." Hourly sync | $0 (boosted listings are paid: skip) | Row 1 done | ✅ Listed (checked 2026-12-07, see "Check 2026-12-07"); nothing to submit. ✅ Claimed by us (DNS TXT), Healthy with 5 tools on one check (2026-12-08 06:32 UTC); Glama's test key is agent `glama-health` in "DevTest Account". Claim, key and how to revoke: "Glama: ownership and health check" |
| 5 | awesome-remote-mcp-servers | Pull request to [punkpeye/awesome-remote-mcp-servers](https://github.com/punkpeye/awesome-remote-mcp-servers) (the larger, active list; see "Survey 2026-11-27") and optionally [jaw9c/awesome-remote-mcp-servers](https://github.com/jaw9c/awesome-remote-mcp-servers) | jaw9c: add a table row: name, category, URL, authentication, maintainer. Its README's own auth rules disagree with each other (OAuth only, or OAuth or API key); Shoko offers both. punkpeye: rules in the survey section | $0 | P1, P2. For punkpeye, row 4 first (Glama badge required). Do not open a pull request against awesome-mcp-servers: its CONTRIBUTING.md says remote-only servers belong in the remote list | ❌ Not started. punkpeye: not submittable yet (needs a stillshoko.com page linking to the Glama listing, #529, and the owner's decision on the star). jaw9c: decided not to submit. See "Check 2026-12-10" |
| 6 | mcp.so | [mcp.so/submit](https://mcp.so/submit) | Form: repository URL (required), name, type (choose Remote Server). A $39 "publishing fee" option exists: skip it, use the standard submission | $0 (standard) | P5 (the form asks for a repository URL) | ❌ Not started |
| 7 | PulseMCP | none | The submit page says it is not accepting submissions and that servers published to the official registry are picked up automatically once it reopens | $0 | Row 1 done | ❌ Not listed yet (checked 2026-12-07); submissions paused, nothing to submit |
| 8 | VS Code | none | No submission form found. VS Code's `@mcp` gallery reads the official registry (GitHub blog, not confirmed on a VS Code page). Row 1 is the action | $0 | Row 1 done | 🚧 Cannot tell (2026-12-07: no public page to check); nothing to submit |
| 9 | Cursor | [cursor.directory/plugins/new](https://cursor.directory/plugins/new) (found by search; the page returned 429 when fetched) | Sign in with GitHub or Google, give a public GitHub repo URL; components are detected from files such as `.mcp.json`; automated security scan. A Cursor staff reply on the forum says to ship an MCP server as a plugin. Review backlog reported | $0 | P5 with a `.mcp.json` pointing at the endpoint. Not verified: current form fields | ❌ Not started |
| 10 | ChatGPT (OpenAI) | [platform.openai.com/plugins](https://platform.openai.com/plugins), "Upload new or existing plugin" ([submission](https://developers.openai.com/apps-sdk/deploy/submission)) | Organization owner or Apps Management Write; individual or business verification in organization settings; stable public HTTPS endpoint; website, support, privacy and terms URLs; a file with a challenge token at `/.well-known/openai-apps-challenge` on the MCP host or an eligible parent domain; a test account that needs no MFA or email codes; 5 positive and 3 negative test cases; a demo video; icons; a ZIP with a plugin manifest | No fee mentioned on the page. Not verified whether identity or business verification costs anything | P1 to P3. **Gap:** neither `apps/mcp` nor `apps/web` serves `/.well-known/openai-apps-challenge` today; it needs a route (a small code change, not made here). Needs a pre-verified test account and a recorded video | ❌ Not started |
| 11 | Show HN | [news.ycombinator.com/submit](https://news.ycombinator.com/submit), title starting "Show HN" ([rules](https://news.ycombinator.com/showhn.html)) | The page says Show HN is for something people can try, ideally without signups, and that sign-up and landing pages are off topic. The guidelines say not to post generated text (so the owner must write the post by hand; `copy.md` has a facts sheet, not post text) and not to ask for upvotes ([guidelines](https://news.ycombinator.com/newsguidelines.html)) | $0 | A no-signup way to try it (see below). Be present for about 6 hours | ❌ Not started |
| 12 | Reddit: r/mcp, r/ClaudeAI, r/cursor, r/LocalLLaMA | reddit.com/r/<name>/submit | I could not fetch Reddit, so no rule was verified. Read each subreddit's rules for self-promotion first. Research says one launch post, then be a user | $0 | Rows 1 and 2 live; the post must show something concrete | ❌ Not started |
| 13 | Atlassian Community, Linear, Notion and GitHub communities | each forum's own sign-up | Answer questions first, link rarely (go-to-market 2.4). Not checked today | $0 | Real answers to give | ❌ Not started |
| 14 | Product Hunt | producthunt.com | Research says launch around day 45, not day 1. Not checked today | $0 | Stable product, maker account | ❌ Not started (not for launch week) |

Skipped as not $0 or not applicable: mcp.so paid publishing ($39), Glama boosted listings, any paid newsletter placement.

## Survey 2026-11-27 (M-031): other $0 places

Read on 2026-11-27 from each place's own page, file or API (GitHub repository metadata from `api.github.com`). Quotes are verbatim and short. "Not verified" means the primary page could not be read or did not say. Nothing was submitted.

Classes: **(a)** agent now: `gh pr` or `gh issue` in the brand's own org, no browser, no new account. **(b)** after token: needs `stillshokobot` with a classic `public_repo` token (N-17). The classic `repo` token the test-accounts README describes for that account (PR #227) is the agents' test token for `testshoko`, held for `release` and `journey-tester` only (`.claude/tools/test-accounts/README.md`, PRs #227 and #242), so it does not satisfy (b). **(c)** after #76: follows from the Official MCP Registry listing. **(d)** needs browser or owner. **(e)** not eligible or skip.

**No place is class (a).** Every PR or issue route is in someone else's repository, so it needs (b). The only own-org repository is `.github` (`channels.md`).

### What the Official MCP Registry feeds

- The registry's own text: "The MCP Registry is intended to be consumed primarily by downstream aggregators, such as MCP server marketplaces", pulled "on a regular but infrequent basis (for example, once per hour)" ([about](https://modelcontextprotocol.io/registry/about), [aggregators](https://modelcontextprotocol.io/registry/registry-aggregators)). It also states: "The MCP Registry supports both open-source and closed-source servers", and a publicly accessible remote server qualifies. It is still "in preview" ([FAQ](https://modelcontextprotocol.io/registry/faq)). The API is frozen at v0.1 ([repository](https://github.com/modelcontextprotocol/registry)).
- Verified from the consumer's own page to import: **Glama** ("Glama syncs published Streamable HTTP endpoints on an hourly schedule, without manual review.", [FAQ](https://glama.ai/mcp/faq)). API Tracker lists the registry as a source ([apitracker.io/mcp-servers](https://apitracker.io/mcp-servers)); whether a publisher must also submit there is not stated.
- Third-party claim only (apideck, a blog): PulseMCP, goose and API Tracker read the registry. PulseMCP's own page confirms it ("published to the official registry are picked up", see row 7).
- GitHub MCP Registry and VS Code: GitHub's launch post says it is working "to eventually allow for self-publication" ([changelog](https://github.blog/changelog/2025-09-16-github-mcp-registry-the-fastest-way-to-discover-ai-tools/)). No submission route is documented. Not verified that a registry entry flows in.

### Table

| Place | Submit by | Cost | Rules (verbatim, short) | Self-promotion, bots | Alive? (date) | Reach (stated) | Class |
|---|---|---|---|---|---|---|---|
| Official MCP Registry ([quickstart](https://modelcontextprotocol.io/registry/quickstart)) | CLI `mcp-publisher publish` (row 1) | $0 ("free and requires no application", stackone blog, secondary) | Namespace proved by DNS, GitHub or HTTP. "does not support private servers" | none stated; moderation policy exists | Docs read 2026-11-27 (still "preview"); last push date not read | Aggregators consume it | (d): DNS TXT line and `mcp-publisher` run by the owner (#76). After the DNS line, the agent may run the CLI only if given the key |
| Glama connectors ([FAQ](https://glama.ai/mcp/faq)) | Automatic from the registry; or "Add Connector" (sign-in) | $0 (boost is paid: skip) | "A hosted server needs no repository"; URL must be HTTPS and streamable-http; OAuth servers "can be listed", then add a test account for health checks | Imported connectors "are not manually reviewed"; claim by DNS TXT, `glama.json` or GitHub | Alive: listing page shows 131,859 servers, read 2026-11-27 | 131,859 listings (page text) | (c) for the listing. Claiming it is (d) |
| punkpeye/awesome-remote-mcp-servers ([CONTRIBUTING](https://github.com/punkpeye/awesome-remote-mcp-servers/blob/main/CONTRIBUTING.md)) | Pull request | $0 | "The endpoint has to answer an MCP `initialize` request. CI checks this on every PR." "The badge is required. PRs that add an entry without one are not merged." (Glama connector badge.) "Be usable by anyone. Public sign-up is fine. Private, invite-only, and single-tenant endpoints are not." "Star the repository. This is required". Entry: "One entry, three lines", description up to 120 characters, name links to the homepage, auth marker (🔐 OAuth) | Nothing on bots or agents. Merged PRs from many vendors, some marked with robot emojis. Not verified what the emojis mean | Alive: pushed 2026-11-26; 2,091 merged PRs | 4,260 stars (GitHub) | (b), and only after Glama (c). Not verified: whether the star can be made with a `public_repo` classic token |
| Docker MCP Catalog ([docs](https://docs.docker.com/ai/mcp-catalog-and-toolkit/catalog/), [CONTRIBUTING](https://raw.githubusercontent.com/docker/mcp-registry/main/CONTRIBUTING.md)) | Pull request to `docker/mcp-registry` | $0 | Remote entries need `server.yaml`, `tools.json`, `readme.md`; "Use `streamable-http` or `sse`"; prerequisite "A publicly accessible MCP server endpoint", OAuth details if needed. "Make sure that the license of your MCP Server allows people to consume it." "Every pull request requires a review from the Docker team before merging." Not stated: whether a closed-source hosted server qualifies | Nothing on bots or self-promotion | Alive: pushed 2026-11-27; a search for merged PRs with "remote" in the title or body found 36, latest 2026-11-10 (a "synter-remote MCP server" PR, 2026-11-03) | 590 stars (GitHub); "within 24 hours" after approval | (b) if closed-source remote is accepted: not verified. Ask by issue first |
| jaw9c/awesome-remote-mcp-servers | Pull request | $0 | "Authentication requirements (Only OAuth 2.0, following the MCP spec is supported)"; quality: "OAuth 2.0 or API Key support required" (the two conflict) | Nothing on bots | Slowing: 85 merged PRs, latest merge 2026-11-09, one before it 2026-06-23; 1,203 stars | 1,203 stars | (b). Lower value than punkpeye's list |
| mcp.so ([submit](https://mcp.so/submit)) | Web form | $0 standard; $39 "one-time publishing fee" skipped | Form: "Repository URL*", name, type (MCP Server, Remote Server, ...). "remote MCP servers (a hosted endpoint URL)" are accepted | Not stated | Not verified | Not stated | (d): form, sign-in not stated |
| mcpservers.org ([submit](https://mcpservers.org/submit)) | Web form | $0 ("Review within 2 weeks"); $39 premium skipped | Form: name, category, description, "Repository, Website or Documentation" link, optional "Official MCP Registry Name", email, checkbox "This server supports remote connections" | Not stated | wong2's list says: "We do not accept PRs. Please submit your MCP on the website" | Not stated | (d): form. Not verified that a form without a browser is possible |
| wong2/awesome-mcp-servers | none | n/a | "We do not accept PRs" | n/a | Pushed 2026-07-13 | 4,422 stars | (e) no PRs, use mcpservers.org |
| punkpeye/awesome-mcp-servers ([CONTRIBUTING](https://raw.githubusercontent.com/punkpeye/awesome-mcp-servers/main/CONTRIBUTING.md)) | Pull request | $0 | Scope: "a public GitHub repository — something you install and run yourself." "If your server is remote-only (just a hosted URL, no installable package), it belongs in" the remote list. "PRs must include a backlink to your https://glama.ai/mcp/servers MCP server listing." "If you are an agent, start by contributing the backlink to the original project repository." | Agents are addressed by the file | Alive: pushed 2026-11-26; 5,293 merged PRs | 98,573 stars | (e) for Shoko today (remote-only, private repo). Revisit only if `stillshoko/mcp` holds code people install |
| appcypher/awesome-mcp-servers | none | n/a | Archived by the owner | n/a | Archived (pushed 2026-05-06) | 5,850 stars | (e) dead |
| PulseMCP ([submit](https://pulsemcp.com/submit)) | Registry pickup | $0 | "We are not accepting new MCP server or client submissions right now", "Last updated: September 3, 2026" | n/a | Paused | Not stated | (c) when it reopens (row 7) |
| Smithery ([notice](https://smithery.ai/future)) | none known | n/a | "The Smithery CLI and SDKs" and "Smithery accounts and API keys" shut down 2026-10-31. "Smithery will remain as a public (non-proxied) MCP registry." No submission path stated | n/a | Directory alive, publishing path closed | Not stated | (e) no known way in. Corrects row 3 |
| Cline MCP Marketplace ([README](https://github.com/cline/mcp-marketplace)) | GitHub issue with the template | $0 | "A direct link to the MCP server's repository", "A 400×400 PNG", confirm Cline can set it up from `README.md` or `llms-install.md`. Remote servers not mentioned | Not stated | Doubtful: last push 2025-06-24, 3,802 open issues | 801 stars | (e) dormant, and needs a repository link. Not verified that it is closed |
| MCP Market ([submit](https://mcpmarket.com/submit)) | Web form | The page shows only "$29, paid once" | "Enter the full URL to the GitHub repository"; "we'll review it for inclusion" | Not stated | Not verified | Not stated | (e) as far as read: only a paid option shown. Apideck (secondary) says a free queue takes 4 to 6 weeks: not verified |
| LobeHub MCP marketplace ([lobehub.com/mcp](https://lobehub.com/mcp)) | Sign in, then CLI or an agent prompt | Not stated | Criteria not found; its skill page returned only a sign-in page | Not stated | Alive (listing pages exist) | Not stated | (d) not verified |
| Cursor directory ([plugins/new](https://cursor.directory/plugins/new)) | Web form | $0 | HTTP 429 again; row 9 stands. Apideck (secondary): Cursor Marketplace needs a publisher application and "open source" plugins | Not stated | Not verified | Not stated | (d) not verified |
| GitHub MCP Registry (github.com/mcp) | none documented | n/a | No submission text on its page or launch post | n/a | n/a | n/a | not verified (class (c) at best) |
| VS Code `@mcp` gallery | none documented | n/a | See row 8 | n/a | n/a | n/a | not verified |
| Microsoft MCP Center | GitHub issue comment (search result of a Microsoft blog) | n/a | Repository `microsoft/mcp-center` returned 404; rules not read | n/a | Not verified | n/a | not verified, (d) |
| API Tracker ([mcp-servers](https://apitracker.io/mcp-servers)) | "Submit" form | $0 (apideck, secondary) | Rules not read | Not stated | Alive (page loads, registry as source) | Not stated | (c) by import; form is (d). Not verified |
| Windsurf (docs moved to [docs.devin.ai](https://docs.devin.ai/desktop/cascade/mcp)) | none | n/a | The page describes config files and private registries only. No public store to submit to | n/a | n/a | n/a | (e) |
| mcp.run | none | n/a | Redirects to turbomcp.ai, which describes a self-run registry | n/a | Pivoted | n/a | (e) |
| mcp-get | none | n/a | Repository archived: "mcp-get is no longer maintained." | n/a | Archived (pushed 2026-06-17) | n/a | (e) dead |
| OpenTools, HiMCP, mcpserverfinder | not found | n/a | OpenTools page rendered no listings; HiMCP page has no submit text; mcpserverfinder: no primary page found | n/a | Not verified | n/a | not verified |
| Claude Connectors Directory, ChatGPT apps | rows 2 and 10 | | Row 2 re-read 2026-11-27: unchanged. Row 10 not re-read | | | | (d) |

Not covered: Composio, Pipedream and similar hubs, AI-tool directories, modelcontextprotocol/servers (its third-party list is retired in favour of the Registry: confirmed from its README on 2026-12-05, see the re-check).

### Consequences

- Publishing to the Official Registry (row 1) is the root: it brings Glama (verified), PulseMCP when it reopens (verified), API Tracker (partly verified).
- The Glama connector badge then unlocks punkpeye's remote list, the one list with a stated place for hosted, closed-source servers. The PR needs the classic token (b).
- The agent can prepare drafts now (list entry of at most 120 characters, a Docker `server.yaml`) but cannot submit any of them.

## Re-check 2026-12-05

Method: WebFetch of each place's own page, WebSearch for gaps; repository push dates and issue counts not re-read (`gh api` is not allowed in the run). Nothing submitted, no sign-in. All read 2026-12-05. The quotes for modelcontextprotocol/servers, GitHub's registry post and API Tracker were re-fetched independently the same day: found verbatim.

| Place | Change since 2026-11-27 | Evidence (quote, URL) | Class now | Still not verified |
|---|---|---|---|---|
| mcp.so | None. A "Remote Server" type exists; form shows "Repository URL" (required) and name | $39 "one-time publishing fee" is the paid path (skip). [submit](https://mcp.so/submit) | (d) | Sign-in need on the free path; remote-server fields; any API |
| mcpservers.org | None. Free, no API | "Review within 2 weeks"; optional "Official MCP Registry Name" field. [submit](https://mcpservers.org/submit) | (d) | Sign-in need |
| Cline MCP Marketplace | None. Issue from the template, repository link, 400x400 PNG | "Create a new issue in this mcp-marketplace repository." [repo](https://github.com/cline/mcp-marketplace) | (e): needs a repository link (P5) | Whether intake is open |
| MCP Market | None: only a paid option | "$29 one-time"; GitHub repository URL needed. [submit](https://mcpmarket.com/submit) | (e) | A free queue (secondary claim only) |
| LobeHub | None. Log in, then CLI or agent prompt; `skill.md` shows only a sign-in page | "Log in and publish new versions with the official CLI." [mcp](https://lobehub.com/mcp) | (d) | Cost, rules, remote servers |
| Cursor directory | Still HTTP 429 | [plugins/new](https://cursor.directory/plugins/new) | (d) | Form fields, review |
| GitHub MCP Registry | New route found (GitHub blog, 2025-10-24): publish to the Official Registry, then email GitHub. Self-publication still "eventually" | "email partnerships@github.com and request for your server to be included"; "downstream registries (like GitHub's) automatically pick up updates." [post](https://blog.github.com/ai-and-ml/generative-ai/how-to-find-install-and-manage-mcp-servers-with-the-github-mcp-registry/) | (c) after #76, plus one email from the owner or `support@` (d) | Whether GitHub acts on such emails |
| VS Code `@mcp` gallery | None. Docs name an "Experimental" GitHub Feed source, no listing route | [docs](https://code.visualstudio.com/docs/copilot/customization/mcp-servers) | not verified | Any route; follows GitHub's registry at best |
| Microsoft MCP Center | `microsoft/mcp-center` still 404; a Microsoft post (2025-07-30) names an issue-comment route | "comment under the following GitHub issue: MCP Server Onboarding Request". [post](https://techcommunity.microsoft.com/blog/integrationsonazureblog/-/4438016) | (b) in principle; target not readable | Whether the issue exists; eligibility |
| API Tracker | Moved: free form with no sign-in; the Official Registry is an import source | "No GitHub account is needed."; "Basic listings and factual updates are free." [submit](https://apitracker.io/submit); sources include "the Official MCP Registry" [list](https://apitracker.io/mcp-servers) | (c) by import after #76; the form is (d) | Import cadence |
| OpenTools, HiMCP, mcpserverfinder | None. No submit route on OpenTools or HiMCP; mcpserverfinder not found | [himcp.ai](https://himcp.ai), [opentools.com](https://opentools.com) | not verified | All three |
| modelcontextprotocol/servers list | Confirmed retired (primary page) | "If you are looking for a list of MCP servers, you can browse published servers on the MCP Registry." [README](https://github.com/modelcontextprotocol/servers/blob/main/README.md) | (e) | none |

So what: #76 (the registry publish) now also unlocks API Tracker (verified import source) and, with one email to GitHub, the GitHub MCP Registry. Nothing moved to (a) or (b): no place the agent can submit to alone today. Paid paths stay skipped (mcp.so $39, mcpservers.org $39, MCP Market $29).

## Check 2026-12-07

Registry now live. Method: WebFetch of each public page and WebSearch; no sign-in, nothing submitted. Quotes are from the fetch tool's reading of the page.

- Registry: `GET https://registry.modelcontextprotocol.io/v0.1/servers?search=stillshoko` returned count 1: name `com.stillshoko/shoko`, version `0.1.0`, status `active`, remote `streamable-http` `https://mcp.stillshoko.com/mcp`. The publish date is 2026-12-07 UTC, from the registry's own `publishedAt` (2026-12-07T03:37:49Z); issue #76's "2026-12-06" is the owner's local day.

| Place | URL checked | What was seen | Result |
|---|---|---|---|
| Glama | https://glama.ai/mcp/connectors?query=stillshoko | One result: title "Shoko", namespace "com.stillshoko", link `/mcp/connectors/com.stillshoko/shoko`, "Read-only search over GitHub, Confluence, Jira, Notion and Linear for AI agents." | Listed (a general web search did not find it; the connectors search did) |
| PulseMCP | https://www.pulsemcp.com/servers?q=stillshoko | "No servers found." / "Showing 0 - 0 of 0 servers for 'stillshoko'" | Not yet (submissions paused; pickup is on reopening) |
| API Tracker | https://apitracker.io/mcp-servers?q=stillshoko and https://apitracker.io/mcp-servers | Query page: "0 results", "No matching listings" (filter may not have applied); list page: 165,941 results, no mention of Shoko | Cannot tell (search not shown to apply; import cadence unknown) |
| GitHub MCP Registry | https://github.com/mcp?query=stillshoko | First 20 of 1,142 servers, none matching; query seemingly not applied | Cannot tell; the email is still owed (below) |
| VS Code `@mcp` gallery | none public | No web page lists the gallery | Cannot tell |

Owner step still open: the 2026-12-05 re-check says the GitHub MCP Registry route is "email partnerships@github.com and request for your server to be included". Nothing was sent. Next check: 2026-12-14 (M-008).

## Check 2026-12-10

All read 2026-12-10 by the marketer's agents. Nothing submitted, nothing sent.

| Place | What was seen (URL) | State |
|---|---|---|
| Official MCP Registry | [search](https://registry.modelcontextprotocol.io/v0/servers?search=com.stillshoko/shoko): `com.stillshoko/shoko` has two versions, both active: 0.1.0 (`publishedAt` 2026-12-07T03:37:49Z) and 0.1.1 (`publishedAt` 2026-12-10T08:27:41Z, `isLatest`, four icons, no `repository` field). The icons came with #515 (PR #518, the new logo) | ✅ 0.1.1 is latest |
| mcptry | [listing](https://mcptry.com/servers/com.stillshoko/shoko): a directory that imports the registry and checks remote servers itself. Version 0.1.1, score 73/100 (58/100 on 2026-12-07, per its email to hello@), category Developer Tools (also Productivity), status "auth required" (up), uptime 100% over 30 and 90 days, icon shown, no source repository, not claimed. [Methodology](https://mcptry.com/methodology): icon +4, source repository link +3, claiming +5 (DNS record, a file on the domain, or GitHub account) | ✅ Listed. Open: a repository link needs a public repo (P5, N-10); claiming needs the owner (DNS or a file on stillshoko.com). Not asked of the owner yet |
| Glama | [connector](https://glama.ai/mcp/connectors/com.stillshoko/shoko): Healthy, 100% uptime over the last 24 h, last tested 2026-12-10 16:25, 5 tools, TDQS A 4.3 (scored 2026-12-08), ownership verified. Badge: `https://glama.ai/mcp/connectors/com.stillshoko/shoko/badges/score.svg` | ✅ Healthy |
| punkpeye/awesome-remote-mcp-servers | [CONTRIBUTING](https://github.com/punkpeye/awesome-remote-mcp-servers/blob/main/CONTRIBUTING.md). Rules, verbatim: "We only merge PRs that show your website links back to your Glama connector listing." (added 2026-12-01, commit a0497d); "The badge is required. PRs that add an entry without one are not merged."; "Star the repository. This is required — PRs are not merged unless the account opening them has starred the repo."; "One entry, three lines" (name linked to homepage, endpoint in backticks, Glama badge on line 2, auth marker 🔓/🔑/🔐 then a description of at most 120 characters ending in a period); "Alphabetical within each category, case-insensitive." Active: last merge #7805 on 2026-12-09, merges within minutes, about 5,172 open PRs | ❌ Not submittable. Needs (1) a stillshoko.com page that links to the Glama listing (none does on 2026-12-10; marketing issue #529, filed 2026-12-10) and (2) the owner's decision on the star (`persona.md` says the persona never stars). Draft entry goes in Search & Data Extraction, between Shapers and Simplescraper |
| jaw9c/awesome-remote-mcp-servers | [CONTRIBUTING](https://github.com/jaw9c/awesome-remote-mcp-servers/blob/main/CONTRIBUTING.md) requires "Proven track record of uptime and performance" and "Active user community and support channels". Last merge 2026-11-09 (before that 2026-06-23), about 2,706 open PRs | Decision: not submitted. Looks unmaintained, and Shoko cannot claim an uptime record yet. Revisit only if merges resume |

## Registry: ownership and publishing

What the current docs say, and what it means here.

- **Name.** `com.stillshoko/shoko`. Domain-based names are the reverse-DNS form of the domain. The schema pattern is `^[a-zA-Z0-9.-]+/[a-zA-Z0-9._-]+$`.
- **Ownership is proved with a DNS TXT record on the apex `stillshoko.com`**, not on a subdomain or selector such as `_mcp-auth.`. The registry does not check that the remote URL is on your domain.
- **It can only be published once DNS is live and the TXT record has propagated.** `mcp-publisher login dns` reads the record. The remote URL must also answer publicly, so do it after checklist step 4.
- **Route 53 caution.** The apex already has a TXT record set with other values in it (owner-actions.md, "Custom domain: DNS records": two existing values, plus the `google-site-verification` one). A name has one TXT record set holding every value, so add the `v=MCPv1; ...` string as another line of that set. Do not replace it. This is the same care as checklist step 1.
- **Alternative with no DNS edit:** HTTP authentication serves `/.well-known/mcp-registry-auth` on `stillshoko.com` (plain text, status 200, no redirect, under 4096 bytes). That needs a route in `apps/web`, which does not exist. DNS is the simpler path.
- **Commands** (from the authentication page, Ed25519, needs OpenSSL 3). Run in a scratch directory, never in the repository, and keep `key.pem` out of git:

```sh
MY_DOMAIN="stillshoko.com"
openssl genpkey -algorithm Ed25519 -out key.pem
PUBLIC_KEY="$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
echo "${MY_DOMAIN}. IN TXT \"v=MCPv1; k=ed25519; p=${PUBLIC_KEY}\""
# add the quoted value as a new line of the apex TXT record set in Route 53, wait, then:
dig TXT stillshoko.com +short          # the MCPv1 line must appear
PRIVATE_KEY="$(openssl pkey -in key.pem -noout -text | grep -A3 "priv:" | tail -n +2 | tr -d ' :\n')"
mcp-publisher login dns --domain "${MY_DOMAIN}" --private-key "${PRIVATE_KEY}"
mcp-publisher validate                  # from the directory holding server.json
mcp-publisher publish
curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=com.stillshoko/shoko"
```

- **Install the CLI:** `brew install mcp-publisher`, or the release binary from github.com/modelcontextprotocol/registry/releases.
- **Where `server.json` lives.** The docs run `mcp-publisher init` and `mcp-publisher publish` in the server's project directory, with `server.json` there. It is at the repository root: `server.json`. No other location is required by the docs. Whether `publish` accepts a path argument was not checked.
- **What it contains.** Schema `2025-12-11` (the newest in the registry's changelog). Name, title, an 80-character description (limit 100), version `0.1.0` (matches `SERVER_INFO` in `packages/mcp-tools/src/server.ts`), `websiteUrl`, and one `streamable-http` remote at `https://mcp.stillshoko.com/mcp`. No `repository` field: the repository is private, and a link that does not open is worse than none. Add it if you publish the public repository from P5. No `icons`: the docs require an HTTPS URL of at most 255 characters and I did not confirm the icon's public URL. No `headers`: OAuth is discovered by the client, and API keys are optional.
- **Validated** on 2026-11-22 against the published schema with Ajv: valid.
- **Versioning.** A published version cannot be edited. To change the text, bump `version` (the docs page "Versioning Published MCP Servers" has the rules; not read in full).

## Glama: ownership and health check

The connector page [glama.ai/mcp/connectors/com.stillshoko/shoko](https://glama.ai/mcp/connectors/com.stillshoko/shoko), read 2026-12-08 06:32 UTC by the lead ([#449 comment](https://github.com/krmrn42/shoko/issues/449#issuecomment-7508347927)) and again at 06:34 (the same check): "Healthy", "Ownership verified", "Last Tested 2026-12-08 06:30" (no timezone shown), 5 tools (`glob`, `grep`, `list_libraries`, `read`, `search`), uptime "9.1% over the last 24 hours". Healthy on two checks in a row: not verified yet ([#449](https://github.com/krmrn42/shoko/issues/449), criterion 3).

- **We own the listing, by DNS.** The owner claimed it in the owner's Glama account with a TXT record at `_glama-claim.stillshoko.com` holding Glama's `glama_claim_…` value. It is in Route 53, set by hand: not in Terraform (`infra/` has no Route 53 resource). It is a name of its own, so the apex TXT set (MCPv1, SPF, two `google-site-verification`) was not touched; the lead's `dig` on 2026-12-08 confirmed both.
- **The record must stay.** Glama's [FAQ](https://glama.ai/mcp/faq): "Glama re-checks domain and endpoint verifications daily." "If it can no longer find your token, it emails you and starts a seven-day grace period before removing access." "Restore the same token during that period to keep ownership."
- **The credential Glama holds.** Test profile type "API Key", sent as `Authorization: Bearer <key>`. The owner copied the value from Secret Manager `glama-health-agent-key` (project `stillshoko`). It is the one key of agent identity `glama-health` in organization "DevTest Account" (the smoke-test organization), which reads only `testshoko/testpublic` and is not in Everyone ([#451](https://github.com/krmrn42/shoko/issues/451), `## Live`). That the profile holds this key is partly inferred: the page lists tools, which an anonymous check cannot reach (`/mcp` answers 401), and the key's last-used time was not checked. FAQ: "Each hourly check initializes a session and lists tools, prompts, and resources"; "Checks do not invoke tools (`tools/call`)". So the key spends no embeddings.
- **Revoke it:** `kb/infra.md`, "Production smoke test", "The Glama health-check agent" ([link](../infra.md#production-smoke-test)). That section also says what must never be done with the agent.

## Show HN prerequisite

The Show HN rules ask for something people can try without barriers. Today Shoko needs a sign-up with a verified email before anything works, and there is no public demo library. `kb/research/go-to-market.md` also puts Show HN in week 4, after listings and a private beta. Until a no-signup demo exists, a Show HN risks being treated as a landing page. Options, all small: a public library of Shoko's own docs with a read-only public endpoint (needs product work, not done here), or a post that links to the quickstart and says plainly that an account is needed. Since D25 a public repository cannot be indexed without the app installed on its account, so a "try it on this repo" demo needs the owner's own installation. Do not post before choosing.

## Not verified today

- Smithery's and Glama's submission pages: resolved on 2026-11-27 by Smithery's notice and Glama's FAQ (see the survey). The `smithery mcp publish` command is gone.
- Survey 2026-11-27, still open after the re-check of 2026-12-05: Cursor (429), mcp.so sign-in need, MCP Market's free option, LobeHub rules, Microsoft MCP Center's issue. GitHub MCP Registry onboarding: resolved 2026-12-05 (registry, then email).
- Reddit rules (Reddit cannot be fetched from here).
- Cursor's current form fields (429).
- Whether OpenAI's verification step costs money.
