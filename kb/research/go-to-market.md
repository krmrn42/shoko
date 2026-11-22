# Shoko: go-to-market

Research date: 2026-11-21. Companion to `market-and-pricing.md`. Facts about directories and tools come from the searches cited inline; directory processes change often, so re-read each submission page before you submit. Yield figures are my estimates unless a source is named.

Constraint: $30 to launch, $20 per month until there are visitors. Note that turbopuffer's Launch plan has a **$16 per month minimum** (https://turbopuffer.com/pricing), so about $4 per month remains for everything else. Paid analytics, paid status pages and paid directories are out until revenue exists.

---

## 1. Messaging

Voice: minimal, plain, no hype words, no claims you cannot show on a screen.

### 1.1 Five headline candidates

| # | Headline | Subhead |
|---|---|---|
| 1 | Let your agent search your docs. | GitHub, Confluence, Jira, Notion, Linear. Read-only. One link. |
| 2 | Your agent can read your work. | Add a library. Send your agent one link. |
| 3 | Search for your agent. | Connect your sources. It sets itself up. |
| 4 | One link. Your agent finds the answer. | Glob, grep, regex, keyword and semantic search over the libraries you allow. |
| 5 | Give your agent only what it may read. | Libraries, groups and agent identities. Per GB pricing. |

### 1.2 The one to ship

**"Let your agent search your docs."**
Subhead: **"GitHub, Confluence, Jira, Notion, Linear. Read-only. One link."**

Why: it names the buyer's job ("your agent", "search"), names the sources in the subhead so the page is findable for each connector, and states the safety promise in two words. "Docs" is slightly narrow for code and tickets, but it is the word a non-engineer understands, and the subhead covers the rest. Headline 5 becomes the permissions page headline.

Words to avoid on every page: powerful, seamless, supercharge, unlock, revolutionary, AI-powered, next-generation, effortless, enterprise-grade, "in minutes" (until you have measured the median).

### 1.3 Product description (60 words)

> Shoko is search for AI agents. Connect GitHub, Confluence, Jira, Notion or Linear as a library, then give your agent one link. It configures itself and can glob, grep, regex, keyword and semantic search the libraries you allow, through a remote MCP server with OAuth. Access is read-only, set per agent and per group. Free to start, then per GB.

### 1.4 How it works (3 steps)

1. **Add a library.** Connect GitHub, Confluence, Jira, Notion or Linear. Pick what to include.
2. **Send your agent the link.** It reads the instructions and sets itself up.
3. **Choose who reads what.** Per agent, per group, per library.

### 1.5 Supporting lines (for pages and directories)

- One-line directory description (under 100 characters): "Read-only search over your repos and docs for AI agents. Remote MCP server with OAuth."
- Price line: "$5 per GB per month. 100 MB free. Searches are never metered."
- Trust line: "Read-only. Tokens encrypted. Deleted when you disconnect. Never used for training."

---

## 2. Zero-budget launch plan

### 2.1 Before day 1: what must exist

- Working signup to first search in one sitting, including a **public demo library** that needs no signup (see Show HN below). Candidate content: Shoko's own docs and the MCP specification repository, provided its licence allows indexing (check it).
- A public GitHub repository under your name (`stillshoko/mcp` or similar) holding the README, example configs, `server.json` and a changelog. Several directories crawl GitHub, and Glama in particular indexes public repos (search results, 2026-11-21). Shoko itself can stay closed source.
- Pages: home, pricing, docs, security, changelog, status, terms, privacy.
- A connector x client page matrix (section 2.5).

### 2.2 Directories and registries (real ones, with process)

Do these in order. Each takes under an hour. Expected yield per directory is small (a few visits a week); the value is discovery by people and agents searching for MCP servers, plus backlinks.

| Directory | Process | Notes |
|---|---|---|
| **Official MCP Registry** (modelcontextprotocol.io/registry/about) | Publish `server.json` with the `mcp-publisher` CLI. Names are reverse DNS, such as `com.stillshoko/shoko`, verified by DNS TXT record (or `io.github.user/...` via GitHub). Remote servers are supported if publicly reachable. In preview: expect resets. | Do first. Downstream aggregators (marketplaces) pull from it hourly, per the docs. Needs the domain, which you own |
| **Anthropic Connectors Directory** | Submit a remote MCP server in the developer portal at claude.ai/directory/manage ("MCP connector"). You must test every tool in MCP Inspector and as a custom connector. Requirements include OAuth, a title and a `readOnlyHint` or `destructiveHint` annotation on every tool (claude.com/docs/connectors/building/submission, review criteria). Default listing is as a community connector, automated policy scan; "verified" is a separate reviewed tier. Escalation: mcp-review@anthropic.com. Sources conflict on who may submit (any paid plan versus any organisation): check the page. | Highest value for the buyer, because Claude users find connectors there. All Shoko tools are read-only, so annotate every tool `readOnlyHint: true` |
| **Smithery** | `smithery mcp publish "<server url>" -n org/name`, or the web dashboard (guides, 2026). One third-party post says Smithery's MCP proxy shut down on 2026-10-31 and it continues as a directory: verify. | Quick listing |
| **Glama** | Indexes public GitHub repos automatically; there is also a signup with GitHub OAuth (guides). Provide the public repo | Quality score depends on README and tool descriptions |
| **PulseMCP** | One guide says its submit page says it is not accepting new servers and to publish to the official registry; others describe a form. Check the live site | Likely arrives through the official registry |
| **mcp.so** | Submit button or GitHub issue; form asks for the GitHub URL (guides) | |
| **Cursor directory** | No process found in my research; check cursor.directory for a submit form | Not verified |
| **OpenAI ChatGPT apps/connectors directory** | Not researched | Check before launch; ChatGPT users are a large segment |
| Awesome-MCP lists on GitHub | Pull request adding one line | Low effort, durable backlink |

Realistic yield from all directories in the first 30 days: **30-150 visits and 3-15 signups in total.** Their main value is credibility, backlinks, and being found when someone searches "MCP Confluence".

### 2.3 Day 1-30: ship, list, and talk to ten people

| Week | Actions | Expected yield |
|---|---|---|
| 1 | Private beta to 10 people you can reach: ex-colleagues, people who answered your MCP posts, agents/consultants you know. Sit in on their setup. Fix every stall | 5 activated workspaces; list of every setup failure |
| 2 | Publish to the official MCP registry; submit to Anthropic, Smithery, Glama, mcp.so, awesome lists. Publish the first five connector pages | Listings live; first inbound signups |
| 3 | Write one real post: "Searching Confluence and Jira from Claude Code: what the vendor MCP servers do and don't do", with numbers from your own side-by-side test. Post on your own site, then share on X and LinkedIn | 100-500 visits, 5-20 signups |
| 4 | **Show HN**: see below | 500-2,000 visits if it reaches the front page (a vendor-blog estimate, dev.to, 2026; treat as anecdotal), 20-80 signups, 5-20 activated. About half of Show HN posts do not reach the front page, so plan for a quiet result |

**Show HN specifics** (news.ycombinator.com/showhn.html; guide summaries 2026):
- It must be something people can try. Sign-up pages and landing pages are off topic. So the post links to a **no-signup demo** (a public library and a public MCP URL, or a web search box).
- Write the post by hand. Moderators asked in March 2026 that Show HN text not be generated or edited by an LLM (secondary source; verify on the HN site).
- Title form: "Show HN: Shoko, search for AI agents over your repos and docs (read-only MCP)". No adjectives.
- Be in the thread for 6 hours. Do not ask for upvotes. Say the limits: no per-page permissions, index lag, no writes.
- First comment: why you built it, what it costs, what it cannot do, one design decision you are unsure about.

### 2.4 Day 31-60: communities and content

| Channel | What to post | Rules | Expected yield |
|---|---|---|---|
| r/mcp, r/ClaudeAI, r/cursor, r/LocalLLaMA (check which still allow tool posts) | The side-by-side comparison; a question-and-answer post on "how do I give my agent my Confluence"; answers to other people's questions, with Shoko only when it fits | Read each subreddit's self-promotion rule. A launch post once; otherwise be a user | 50-300 visits per good post; 5-20 signups |
| r/atlassian, r/Confluence, Atlassian Community forums | Answers about getting Confluence content into agents | Answer first, link rarely | 10-50 visits per thread; high intent |
| Linear, Notion and GitHub communities | Same, per connector | Same | Low, durable |
| X and LinkedIn | Build-in-public: weekly changelog thread, one screenshot, one number. Tag nobody | Personal account | 5-30 visits per post; the value is the people who reply |
| Product Hunt | Launch once at about day 45, after the product is stable. B2B developer tools tend to get modest traffic there; yield not researched: **my estimate 100-400 visits, 5-20 signups**. Skip if time is tight | Needs a maker account and assets | Low |
| Dev.to and personal blog | The 5-minute guide; the pricing explainer ("what a GB of text costs us") | | Low, compounding |
| Newsletters (MCP and AI engineering) | Pitch one-line item with the demo | Free | Uncertain |

### 2.5 Programmatic and docs pages

Build a matrix of **connector x agent client**: sources (GitHub, Confluence, Jira, Notion, Linear) x clients (Claude, Claude Code, Cursor, ChatGPT, Codex, VS Code, Windsurf) gives about 35 pages. Each page must be real documentation: exact steps, a screenshot, the exact MCP URL, a known-limits section, and the vendor-MCP comparison for that source. Titles take the form "Search Confluence from Claude Code with MCP".

- Generate from one template plus a data file, but write the "known limits" and "when to use the vendor's own server" section by hand for each source. Thin pages that differ only by a keyword rank poorly and damage trust.
- Add an `llms.txt` and plain, crawlable HTML; agents read docs too.
- Make Shoko's own docs a public demo library, so the docs are searchable by an agent through Shoko.
- Expected yield by day 90: search engines take weeks to index a new domain. **Plan for tens of organic visits per week by day 90, not hundreds.** It compounds after that.

### 2.6 Day 61-90: convert and learn

- Email every activated free workspace once with one question (section 3.3).
- Publish a pricing explainer: what a GB is and what it costs Shoko (the table from the pricing document in plain words). Transparent costs are the "no sales calls" brand.
- Ask each paying customer for a one-line quote and permission to name them.
- Apply to the verified tier of Anthropic's directory once there are real users.
- Write a "migrating off Graphlit / Cody / Kendra" page if those names get search traffic. Kendra and Q Business closed to new customers in July 2026 (AWS docs), and Graphlit is winding down; those users are looking.
- Decide using the kill criteria in section 5.

### 2.7 Budget

| Item | Cost |
|---|---|
| Domain (owned) | $0 more |
| Email at your domain | Cloudflare Email Routing or similar free forwarding (memory; verify), or a paid mailbox only when needed |
| Hosting | Cloud Run plus turbopuffer $16 minimum |
| Directories, Show HN, Reddit, X, LinkedIn | $0 |
| Analytics | $0 (section 3.6) |
| Status page | $0 (section 3.5) |

---

## 3. Activation and satisfaction

### 3.1 Activation metric and target

**Activated workspace = at least one library fully indexed AND at least one successful search call from an agent identity, within 7 days of signup.**

```mermaid
flowchart LR
    A[Signup] --> B[Library added]
    B --> C[First sync complete]
    C --> D[Agent connected: first OAuth token]
    D --> E[First successful search]
    E --> F[Week 4: still searching weekly]
```

- **Target: 35% of signups activated in 7 days**, with a median signup-to-first-search time under 15 minutes. Self-selected developer tools commonly land at 25-40% (my estimate). Below 20%, fix onboarding before spending any effort on marketing.
- **Second metric:** week-4 retention of activated workspaces, meaning a search in each of weeks 3 and 4. Target 50%.
- **Third metric:** paid conversion of activated workspaces within 30 days. Target 10-15%.
- Track the funnel's biggest drop: library added to first sync complete (token problems, size) and first sync to agent connected (the "send your agent a link" step).

### 3.2 In-app empty states

| Where | Text |
|---|---|
| No libraries | **No libraries yet.** Add GitHub, Confluence, Jira, Notion or Linear. [Add a library] |
| Library syncing | **Indexing.** 1,240 of about 3,000 pages. You can leave this page. |
| Library ready, no agent | **Ready to search.** Send your agent this link. [Copy link] |
| Library ready, agent not yet connected after 24 h | **Your agent has not connected yet.** Paste this into your agent: (link and one sentence). Stuck? Reply to the setup email. |
| No agents | **No agents.** An agent is a name that can read chosen libraries. [Create an agent] |
| No groups | **No groups.** Put agents and people in a group, then give the group read access to a library. |
| No searches yet | **No searches yet.** Ask your agent: "Search Shoko for how we deploy." |
| Search with no results | **Nothing found.** Try fewer words, or check what the library skipped. [See skipped files] |
| Library paused at spend ceiling | **Paused at your limit of $50.** Search still works. [Raise limit] |
| Free limit reached | **100 MB used.** New content is not indexed. [Upgrade to continue] |

### 3.3 Onboarding emails (plain text, three)

Sender: a real address you read, such as `hello@stillshoko.com`. No images, no tracking pixels.

**Email 1: sent immediately after signup**

> Subject: Add your first library
>
> Welcome to Shoko.
>
> One step: add a library. GitHub, Confluence, Jira, Notion or Linear.
> https://app.stillshoko.com/libraries/new
>
> When it finishes, you get one link. Give it to your agent.
>
> If anything blocks you, reply to this email. I read every one.
>
> [Name], Shoko

**Email 2: 24 hours later, only if no agent has connected**

> Subject: Your library is ready. Your agent is not connected
>
> Your library [name] is indexed. Your agent has not used it yet.
>
> Paste this to your agent:
> [link]
>
> It should set itself up. If it did not, tell me which agent you use (Claude, Cursor, ChatGPT, something else) and what it said. I will fix it or tell you straight if it cannot work yet.
>
> [Name]

**Email 3: day 7**

> Subject: One question
>
> You signed up a week ago. One question, answer in a sentence:
>
> What did you want your agent to find?
>
> If Shoko did not do it, I want to know why. If it did, I want to know what else you would add.
>
> Also: if you have not added a second library, nothing is lost. The free plan includes 100 MB.
>
> [Name]

If the workspace is activated, swap email 2 for a short "what you can do next" with the groups and agent-identity features. Never send a fourth email.

### 3.4 Feedback, support and changelog

- **Feedback channel:** `feedback@` plus a footer link "Tell me what is wrong" that opens a one-field form (text and optional email). Show the form after the first search and after a failed sync. No pop-ups, no NPS.
- **Support policy:** one person, said openly. "Email support@stillshoko.com. Reply within one business day (Europe or your time zone; state it). Outages: status page first." Do not promise 24/7 or a chat widget. Publish the hours.
- **Response promise:** first reply within 1 business day, weekdays. Track it in a spreadsheet; if you miss it twice in a month, change the promise before you break it again.
- **Changelog:** a page at `/changelog` in plain Markdown, one entry per change with a date, an RSS feed, and a link in the footer. Post the weekly entry to X and LinkedIn. Never rewrite history.
- **Public roadmap:** skip it. A short "not planned" list is more honest: writes, per-page source permissions, SSO.

### 3.5 Status page

Use a hosted free tier: Better Stack's free plan lists one status page and 10 monitors with email and Slack alerts (betterstack.com community comparison, 2026; vendor-authored, verify limits). Alternatives: Instatus free tier (one page) or self-hosted Uptime Kuma, which is free but you must keep it running separately from the thing it watches. Monitors: marketing site, app, MCP endpoint `/healthz`, an end-to-end canary search every 5 minutes, sync worker heartbeat. Custom domain support on the free plan is unconfirmed; start on the provider's subdomain and link it from the footer.

### 3.6 Analytics: free and privacy-respecting

- **Product analytics: first-party events in your own database.** Signup, library_added, sync_complete, agent_connected, first_search, search count by day, upgrade. These are server-side, need no cookie and no consent banner, and are the numbers that matter. Do not send customer content to any analytics vendor.
- **Marketing site: no cookies.** Options: Cloudflare Web Analytics (free, cookieless; from memory, verify), GoatCounter (free for non-commercial use, which Shoko is not, so budget $5 per month: toolradar, 2026), Plausible ($9 per month, GDPR by default; capterra and toolradar, 2026), Umami (free to self-host; cloud pricing sources conflict). **Pick: server access logs plus Cloudflare Web Analytics until revenue, then Plausible.**
- Tag every external link with a `ref=` parameter you control (`ref=hn`, `ref=registry`), so first-party signup events carry a source without third-party scripts.

### 3.7 What to measure in week one (after launch)

1. Signups per day, by `ref`.
2. Activation rate and median time from signup to first search.
3. Funnel drop by step, and the most common sync failure reason.
4. Sync health: success rate, median indexing time per 100 MB, retries.
5. Search latency p50 and p95, and zero-result rate.
6. Cost: embedding and turbopuffer spend per signup. Free-tier spend against the kill-switch budget.
7. Support: count, first-reply time, top five themes.
8. Which MCP clients connect (user-agent): Claude, Cursor, ChatGPT, other.
9. Qualitative: five calls or emails with activated users and five with users who stalled.

---

## 4. Launch-readiness checklist

"Founder input" means a real-world fact only the founder can supply. Have a lawyer review before the first paid customer. Drafts from a template or an assistant are a starting point, not advice.

### 4.1 Legal pages

| Item | Status needed | Founder input |
|---|---|---|
| **Terms of service** | Governing law, liability cap, acceptable use, fees, termination, data deletion, free-tier limits, no warranty on search results | Legal entity name, country and venue, contact address |
| **Privacy policy** | What you collect (account email, OAuth identifiers, usage events), what you do not, retention, rights, sub-processors, transfers | Entity name, address, data-protection contact, country of establishment |
| **DPA** (data processing agreement) | For business customers, you are a processor of their source content. Standard clauses, sub-processor list, deletion and breach terms; offer it as a downloadable PDF and accept it by click | Entity name, signatory, address |
| **Subprocessors page** | List: Google Cloud (hosting), turbopuffer (search index), embedding provider (OpenAI or Voyage, whichever you ship), Stripe (billing), email sender, status page provider, analytics (if any). State the purpose and region of each. Give 30 days' notice of changes | Final vendor list and regions |
| **Security page** | Plain statements, section 4.3; no claim you cannot evidence. State "no SOC 2 yet", and link turbopuffer's and Google's attestations as theirs | Whether any compliance claim is true |
| **Refund and cancellation** | Cancel any time; no refunds for partial months, except mistakes | Refund policy |
| **Acceptable use / abuse contact** | Do not index data you may not share; takedown route | |
| **Imprint** (required in some EU countries) | Address and registration number | Registered address, company number, VAT ID |

### 4.2 Cookie stance

**No trackers, no consent banner.** Use only a strictly necessary session cookie for login (and Stripe's own cookies on its hosted pages). State this on the privacy page in one sentence: "Shoko sets one cookie to keep you signed in. No advertising or analytics cookies." Confirm with a lawyer that your jurisdiction accepts the strictly-necessary exemption.

### 4.3 Data-handling promises that matter to this buyer

Each of these must be true in the code before it goes on the page. Make each one a testable commitment.

1. **Read-only.** Request the narrowest read scopes (GitHub: contents and metadata read only; Atlassian and Notion: read scopes only). Shoko never writes to a source. Every MCP tool is annotated `readOnlyHint`.
2. **Deletion on disconnect.** When you disconnect a source or delete a library, the index, the stored text and tokens are deleted within 24 hours; confirm to the customer. State backup behaviour truthfully (ideally, no backups of customer content).
3. **Token encryption.** Source OAuth tokens encrypted at rest with envelope encryption (Cloud KMS), never logged, never shown in the UI after creation.
4. **No training on customer data.** Shoko does not train models on customer content, and neither do the subprocessors. **You must check the embedding provider's terms for retention and training** (OpenAI and Voyage both publish API data terms; confirm current wording and sign up with zero retention where offered; not verified in this research).
5. **Isolation.** One turbopuffer namespace per library; tenancy enforced in code and tested.
6. **Permission scope is per library and group,** not per source page. Say so, on the security page and in the connect flow: "Everyone in this group can read everything in this library."
7. **Indexed content is untrusted.** A page can contain instructions aimed at an agent. State how results are delimited and that agents should treat them as data. Honest limitations beat silence.
8. **Audit trail:** a log of which agent searched which library, visible to workspace owners.
9. **Export:** a plain archive of a library's extracted text on request.
10. **Breach notice:** notify affected customers within 72 hours of confirmation.

### 4.4 Security and contact basics

- **`/.well-known/security.txt`** (RFC 9116): `Contact: mailto:security@stillshoko.com`, `Expires:` (one year ahead, calendar the renewal), `Preferred-Languages: en`, `Canonical: https://stillshoko.com/.well-known/security.txt`. Add `Policy:` pointing to a short disclosure policy.
- **Addresses to create:** `hello@`, `support@`, `security@`, `privacy@`, `abuse@`, `billing@` (can all forward to one inbox). Publish `security@` and `privacy@` in the policies.
- HTTPS everywhere with HSTS; DMARC, SPF and DKIM on the sending domain (otherwise the onboarding emails land in spam).
- Secrets in Secret Manager; least-privilege service accounts; no customer content in logs.
- Rate limits on the MCP endpoint and on signup. Dependency scanning on the repo.
- A written incident checklist, even half a page.
- Backups of your own database; a tested restore.

### 4.5 Founder input needed (summary)

Legal entity name and type; registered address (consider a business address service if working from home, since it is published); country of establishment and VAT status; a bank account for Stripe; support hours and time zone; whether you want a trading name; the final subprocessor list; confirmation of every compliance claim; the accountant's decision on tax (see the pricing document, section 4.3).

---

## 5. Risks and kill criteria

### 5.1 Risks, ranked

1. **Good-enough substitutes (biggest strategic risk).** Vendor MCP servers are free and improving. Anthropic and OpenAI ship native connectors. Bedrock now has a managed KB at the same $5 per GB, and may add connectors (it has seven today). The market could be: people who need cross-source and agent governance are few, and enterprises that need it want SOC 2.
2. **Trust.** A new one-person company holding read access to private code and wiki content. No SOC 2. Mitigated by read-only scopes, plain promises, the public demo, but it caps who will try you with sensitive data.
3. **Permission gap.** No per-page source ACLs. A single leak story from a mis-scoped library could end the company.
4. **Margin and abuse.** One-time indexing cost exceeds the first month's revenue at the $5 minimum; free-tier abuse; embedding model choice moves cost ten-fold.
5. **Budget floor.** The turbopuffer $16 minimum consumes most of the $20 monthly budget; there is no room for a paid tool.
6. **Single founder.** Support, security response, tax and sales all on one person. Burn-out is a risk before any market risk.
7. **Distribution.** Directory traffic is small; Show HN is a single throw. The SEO matrix takes months.
8. **Platform and dependency.** turbopuffer pricing or terms change; embedding provider policy changes; Atlassian, Notion or Linear tighten API terms on bulk reads (read each vendor's API terms before launch; not researched here).

### 5.2 Day-90 decision rules

Measured at day 90 from the first public listing (the official MCP registry publish).

| Signal at day 90 | Decision |
|---|---|
| 10 or more paying workspaces, **and** MRR of $250 or more, **and** at least 3 customers who found you without a personal introduction, **and** week-4 retention of activated workspaces at 50% or more | **Continue.** Raise the free-tier ceiling carefully; start the security work buyers ask for (SOC 2 readiness, an external pen test when revenue pays for it) |
| 50 or more activated workspaces but fewer than 5 paying | **Pivot pricing or segment.** The product works and people will not pay: test a higher minimum, a team plan, or a connector-specific offer; interview ten activated non-payers |
| Under 20% activation (of 100 or more signups) | **Fix onboarding for 30 days.** Do not spend on acquisition. If the setup step ("send your agent a link") fails across clients, narrow the supported clients to one |
| One connector or one client drives most activations (for example Confluence plus Claude Code) | **Narrow.** Rename and re-page around that pair; drop the others from the headline |
| Fewer than 5 activated workspaces by day 60 despite directory listings and one Show HN | **Stop, or put in maintenance.** Keep the service up for existing users, stop new work, and write down the lesson |
| 0 paying customers at day 90 with 50 or more activated | **Stop or pivot hard.** The willingness to pay is not there at $5 per GB for this audience |
| A platform vendor ships native cross-source agent search for your three sources, free, with agent identities | **Stop or re-aim** at what they do not cover (self-hosted sources, per-agent governance) |
| Free-tier spend exceeds $15 per month for two months with no paid conversion | **Tighten the free tier** (smaller, waitlist) before anything else |

### 5.3 Leading indicators, weekly

Signups; activated count; paying count; MRR; free-tier spend; support first-reply time; sync failure rate; the number of unprompted inbound messages. If three of the eight are flat for four weeks in a row, stop adding features and talk to users.

---

## Sources

- turbopuffer pricing: https://turbopuffer.com/pricing
- Official MCP Registry: https://modelcontextprotocol.io/registry/about
- Anthropic Connectors Directory submission: https://claude.com/docs/connectors/building/submission ; review criteria https://claude.com/docs/connectors/building/review-criteria ; FAQ https://support.claude.com/en/articles/11596036-anthropic-mcp-directory-faq
- Directory guides (third-party, 2026): https://geekflare.com/guides/mcp-server-directories/ ; https://www.apideck.com/blog/mcp-server-directories ; https://tallyfy.com/how-to-list-mcp-server-registry-smithery-glama-pulsemcp/ ; https://dev.to/vdalhambra/from-0-to-27-directories-in-1-week-the-honest-mcp-distribution-playbook-2497
- Show HN guidelines: https://news.ycombinator.com/showhn.html ; guides https://dev.to/iris1031/how-to-launch-on-hacker-news-the-show-hn-guide-real-data-461e ; https://www.flowjam.com/blog/hacker-news-vs-x-launch
- Kendra availability change: https://docs.aws.amazon.com/kendra/latest/dg/kendra-availability-change.html
- Graphlit status: https://www.graphlit.com/pricing
- Status pages: https://betterstack.com/community/comparisons/open-source-status-page-tools/ ; https://onlineornot.com/status-page-tools
- Analytics comparison: https://toolradar.com/compare/goatcounter-vs-plausible ; https://comparetiers.com/compare/plausible-vs-umami
- Companion document: `market-and-pricing.md` (same folder)
