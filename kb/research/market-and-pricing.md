# Shoko: market, positioning and pricing

Research date: 2026-11-21. Every price below was read from a vendor page or a search result on this date unless marked "memory" or "third-party". Prices change; re-check before publishing any comparison on stillshoko.com. Cost figures for Shoko are my own estimates and are marked as such. Nothing here is legal or tax advice.

## 0. Decisions in one screen

| Question | Decision |
|---|---|
| Positioning | Read-only search over your own repos and docs for your AI agent, from one link, priced per GB. |
| Who pays first | (1) Engineering leads at 5-50 person companies on Atlassian or Notion plus GitHub who run Claude Code, Cursor or ChatGPT. (2) Small teams building an internal or support agent on Confluence and Jira. (3) AI consultants and agencies who set up agents for clients. |
| Pricing | One unit: GB of source text. Daily sync $5 per GB-month, hourly $8, live $12. $5 minimum. Free: 100 MB. Searches unmetered. No seats. |
| Billing | One Stripe meter, one metered price, Checkout and customer portal. |
| Biggest threat | Good-enough substitutes: vendor MCP servers, agent-native connectors, and Bedrock Managed Knowledge Base. |

---

## 1. Competitor map

### 1.1 Facts that change the picture

1. **Amazon Kendra and Amazon Q Business are closed to new customers.** AWS put Kendra in maintenance mode on 2026-06-30 and closed it to new customers on 2026-07-30; the docs name Bedrock Managed Knowledge Base (BMKB) as the replacement. Search results report Q Business closing a day later (2026-07-31); I did not read that page directly. Sources: https://docs.aws.amazon.com/kendra/latest/dg/kendra-availability-change.html and https://aws.amazon.com/about-aws/whats-new/2026/06/aws-service-availability/ . Shoko's "like Kendra" framing is now historical. Use "like Bedrock Knowledge Bases".
2. **BMKB has only seven connectors**: S3, Confluence, SharePoint, Web Crawler, Google Drive, OneDrive and a custom connector. No GitHub, Jira, Notion or Linear. It needs IAM roles and API calls to set up. Same source as above. This is Shoko's clearest wedge.
3. **BMKB pricing**: $5.00 per GB of raw data per month for index storage, $1.00 per 1,000 Retrieve API calls, $4.00 per 1,000 agentic retrieval calls (plus the underlying retrieve calls). Embeddings, multimodal parsing and managed reranking show $0. Source: https://aws.amazon.com/bedrock/pricing/ (fetched 2026-11-21; I read the first 100,000 of 119,250 characters). Retrieval is metered per call, which is awkward for agents that search many times per task.
4. **Graphlit is winding down**: new signups closed, existing accounts can keep using credits. Source: https://www.graphlit.com/pricing . Treat it as dead for competitive purposes, and note that its customers need a home.
5. **Sourcegraph ended Cody Free and Pro**: signups stopped 2025-06-25, access ended 2025-07-23. Users were pointed to Amp, which spun out as a separate company in December 2025. Source: https://sourcegraph.com/blog/changes-to-cody-free-pro-and-enterprise-starter-plans and search results. Sourcegraph now sells to enterprises, with the MCP server listed as an enterprise feature.

### 1.2 Map

"Per 1 GB text" is my normalisation of what a customer with 1 GB of source text would pay per month. 1 GB is roughly 250-330M tokens (section 3.2) and about 330,000 "pages" at Ragie's 3,000-character page.

| Vendor | For whom | Time to first value | Pricing model (source, date) | Per 1 GB text | Weak for our customer |
|---|---|---|---|---|---|
| **AWS Bedrock Managed KB** | AWS teams building RAG apps | Hours: IAM role, KB, data source, ingestion job | $5/GB-mo raw data, $1 per 1k retrieve calls (aws.amazon.com/bedrock/pricing, 2026-11-21) | $5 + $1 per 1k searches | AWS account and IAM; 7 connectors only; hybrid search only, no semantic-only mode; no grep/regex; per-call retrieval pricing; not for a non-engineer |
| **Amazon Kendra / Q Business** | Enterprise search buyers | Days | Q: $3 Lite / $20 Pro per user-mo; index unit $0.140-$0.264/hr, 20,000 docs or 200 MB per unit (aws.amazon.com/q/business/pricing) | about $950 (Enterprise index: $190/mo per 200 MB) | Closed to new customers since July 2026 |
| **Google Vertex AI Search (now "Agent Search")** | GCP teams | Hours | Snapshots disagree: $4.00 per 1k queries Enterprise, $1.50 Standard; index $5/GiB-mo with 10 GiB free (cloud.google.com/generative-ai-app-builder/pricing, via search, 2026-11-21; the page itself did not render in my fetch) | $5 beyond free quota + queries | GCP console and IAM; engineer-first; per-query pricing |
| **Azure AI Search** | Azure and Microsoft shops | Hours | Dedicated tiers (Free, Basic, S1-S3, L1-L2) per search unit; a serverless model starts billing 2026-09-13. The page rendered "$-" placeholders, so I could not read prices (azure.microsoft.com/pricing/details/search) | not retrievable | Capacity-planning product (replicas, partitions), not a "paste a link" product |
| **Glean** | 500+ employee enterprises | Weeks, sales-led | No public price. Third-party estimates: $50-75 per user-mo, about 100 seats, roughly $60k/yr minimum, median contract $98,890/yr (Vendr via activepieces.com and eesel.ai blogs, 2026) | n/a | Sales call, seats, enterprise. Entirely outside Shoko's buyer |
| **Onyx (Danswer)** | Teams wanting an open-source "Glean" with chat UI | Minutes (cloud) to days (self-host) | Business $20/user-mo annual; Enterprise custom (onyx.app/pricing) | seat-based | Seat pricing and a chat app is the product; the agent is secondary. MCP is an action, not the product |
| **Ragie** | Developers building RAG into a product | Minutes via API | Free 1,000 pages; Starter $100/mo (10k pages); Pro $500/mo (60k pages); then $0.002 per page-mo; first connector free, then $250/connector/mo (ragie.ai/pricing) | about $550-$1,050 per month (333k pages) | Page-based pricing punishes text-heavy sources; connectors cost extra |
| **Vectara** | Enterprises with security needs | Weeks | SaaS from $100k/yr, VPC $250k, on-prem $500k (vectara.com/pricing) | n/a | Enterprise contracts |
| **Graphlit** | Developers | Minutes | Hobby $49, Starter $199, Growth $999 + credits; text 3 credits per million tokens at $0.08-0.10 (graphlit.com/pricing) | about $90 ingest + $49 | Winding down |
| **Supermemory** | Developers building memory and RAG | Minutes | Free ($5 credits), Pro $19, Max $100, Scale $399; SuperRAG $0.001 per 1k tokens, search $0.005 per 1k queries (supermemory.ai/pricing) | about $300 ingest (300M tokens) | Token-metered ingestion: large corpora get expensive fast. Memory-first, not "my Confluence" |
| **Mem0** | Agent builders needing user memory | Minutes | Free tier; custom plan is sales (mem0.ai/pricing) | n/a | A memory layer, not document search over company sources |
| **Context7 (Upstash)** | Developers needing library docs | Minutes | Free (1,000 calls, public repos only); Pro $10/seat-mo (2,000 calls); $5 per 1,000 extra calls; private repos parse at $5 per 1M tokens on add/refresh (context7.com/plans) | about $1,250-1,500 to parse 1 GB; a 20 MB repo about $25-30 per refresh | Public library docs is its strength; private data is priced per token and per seat |
| **Sourcegraph / Cody / Amp** | Large codebases; Amp is a coding agent | Sales-led (Sourcegraph); minutes (Amp) | Cody Free/Pro ended 2025; Sourcegraph Enterprise sales-led; Amp spun out Dec 2025 (sourcegraph.com blog; ampcode.com) | n/a | Code only, enterprise sales, no Confluence/Notion |
| **Greptile** | Teams wanting AI code review | Minutes | Free (1 developer); Pro $1 per credit, no seat fees; a review is 1-10 credits (greptile.com/pricing) | n/a | Code review product; its Knowledge Base MCP is a side feature |
| **Nia (Nozomio)** | Coding-agent users | Minutes | Free; Go Builder; Team $50/seat-mo; Business $99/seat-mo (docs.trynia.ai/pricing) | n/a | Seat pricing, code and docs oriented. Closest in spirit; I could not confirm its connector list |
| **Ref.tools** | Coding-agent users | Minutes | Third-party 2025: $0.009 per search, $9/mo for 1,000 credits; docs say private GitHub repos, PDFs and uploads are in the base plan (zenml.io case study, docs.ref.tools). Unverified for 2026 | n/a | Documentation search; not Confluence/Jira/Linear |
| **Pinecone Assistant** | Developers | Minutes | Starter free; Builder $20/mo; Standard $50/mo minimum; storage $3/GB-mo; tokens $5-15 per million (pinecone.io/pricing) | $3 + tokens | Developer API; you build the connectors and the identity model |
| **LlamaCloud / LlamaParse** | Developers parsing documents | Minutes | Free 10,000 credits; Pro $500/mo (400,000 credits); $1.25-1.50 per 1,000 credits; parsing priced per page (llamaindex.ai/pricing) | n/a for text | A parser, not an end-user search product |
| **Connector APIs (Carbon, Nango, Merge, Composio and similar)** | Developers | Days | Not researched for this document | n/a | Sync plumbing. You still build indexing, search, MCP and permissions |
| **Dust** | Teams building agents in a workspace | Hours | Business: Pro EUR 24/seat-mo annual, Max EUR 120; up to 3 connectors in the comparison table; $0.01 per credit programmatic (dust.tt/pricing) | seat-based | Agent platform with seats; wants to be where the agent lives |
| **Vendor MCP servers** (Notion, Atlassian, Linear, GitHub) | Anyone with one tool | Minutes | Free with the vendor plan; Atlassian Rovo MCP has rate limits and Rovo credit rules | free | See 1.3 |

### 1.3 Why Shoko instead of connecting each vendor's own MCP server

Be honest first: **for one tool and one person, the vendor's MCP server is good enough and free. Shoko should not argue that point.** Shoko wins when the job is cross-source, team-wide and agent-governed.

| Dimension | Vendor MCP servers | Shoko |
|---|---|---|
| Sources per agent | One server per vendor, each configured and authorised separately | One endpoint, one OAuth, all permitted libraries |
| Search quality | Whatever the vendor's search API is. GitHub's `search_code` wraps GitHub code search: default branch and text files only, reported ~384 KB file cap (GitHub discussion 1851, a discussion thread, not official docs). Notion warns new pages may lag in search (developers.notion.com) | Same engine across sources; glob, grep, regex, keyword and semantic over one index |
| Cross-source questions | The agent must call several tools and merge | One query across libraries |
| Rate limits | Atlassian Rovo MCP: 500 calls/hour Free, 1,000 Standard (Atlassian pages via search, 2026-11-21) | Shoko controls its own limits; searches unmetered |
| Identity | Acts as a human user via that person's OAuth. No "agent identity" | Agent identities, groups, per-library read grants |
| Cost to the agent | Several round trips, large raw responses | One call, ranked passages |
| Setup | Admin enablement can be needed (Rovo needs org admin enablement and a verified domain, per a forum answer) | Add library, send one link |
| Live data and writes | Yes, including writes | No. Read-only by design. Index lags by the sync interval |
| Source permissions | Native, always current | **Not mirrored.** Shoko enforces group-per-library, not per-page source ACLs. See objections |

Where Shoko loses: anything that needs live state (current ticket status), anything that writes, anything where the buyer will not hand a third party a copy of the data.

### 1.4 Gaps nobody fills well (the opening)

- Cross-source (GitHub plus Confluence plus Jira plus Notion plus Linear) for a small team without a sales call.
- A real permission model for agents (identities and groups), not borrowed human OAuth.
- Price per GB of text instead of per seat, per page or per token.
- A setup a non-engineer can finish: the agent sets itself up from one link.

---

## 2. Positioning, segments, objections

### 2.1 Positioning

**Recommended sentence:** "Shoko gives your AI agent read-only search over your repos, Confluence, Jira, Notion and Linear: add a library, send one link, pay per GB."

Rejected framings:
- "Enterprise search": Glean owns it and sells to 500+ seats.
- "RAG as a service": developer vocabulary, crowded by Ragie, Pinecone, Vectara.
- "Memory for agents": Mem0 and Supermemory own it, and it is a different job.

Category line for investors and directories: "Agentic search as a service, with a remote MCP server".

### 2.2 First-paying segments

**Segment 1: engineering lead at a 5-50 person software company**
- Role: CTO, head of engineering or the senior engineer who owns tooling.
- Trigger: the team uses Claude Code, Cursor or ChatGPT and the agent keeps missing internal conventions, runbooks and past decisions that live in Confluence or Notion and across several repos.
- Tried before: pasting docs into context; `CLAUDE.md` and `AGENTS.md` files; each vendor's MCP server (GitHub, Notion, Atlassian); Context7 (public libraries only).
- Why they pay: one endpoint for the whole team, with permission control, for roughly $10-60 per month.

**Segment 2: operations or support lead building an internal or customer-support agent on Confluence and Jira**
- Role: head of support, IT or ops at a 20-200 person company on Atlassian Cloud, with no ML team.
- Trigger: leadership asks for "an AI that answers from our knowledge base" this quarter.
- Tried before: Atlassian Rovo (admin enablement, credits, plan requirements), a Glean quote ($50k+/yr), Onyx self-hosting that stalled, Bedrock KB (stalled on IAM).
- Why they pay: set up in an afternoon, no seat fee for the 100 people who ask the agent questions.

**Segment 3: AI consultants and small agencies**
- Role: freelance or small-team builder of agents for clients.
- Trigger: every client engagement needs the same retrieval layer over client docs and repos, and each client's data must stay separate.
- Tried before: building a pipeline per client on Pinecone or Ragie (Ragie's connector pricing and page pricing do not fit client budgets).
- Why they pay: they bill clients, so $20-200 per month per client is a pass-through. Workspaces and agent identities map to clients.

Not first: non-engineer knowledge managers at small companies. They are the long-run promise, but they use whatever is inside ChatGPT or Claude and rarely run MCP clients yet. Reach them after the segments above create word of mouth.

### 2.3 Objections and answers

| Objection | Answer |
|---|---|
| "My vendor already ships an MCP server." | Use it for one tool. Shoko is for questions that span sources, for agents that need their own identity, and for real grep and semantic search. Show a side-by-side on the same question. |
| "You are a one-person company holding my source code index." | Read-only tokens with minimal scopes; encrypted tokens; deletion on disconnect; no training; subprocessor list; published security page. State the limits plainly. Offer a public demo library so no trust is needed to try. |
| "Do you respect my Confluence page restrictions?" | Not per page. Access is per library and group. Index only what the whole group may read, or use separate libraries. Say this on the security page; do not hide it. It is the largest honest gap against Glean and Rovo. |
| "Index freshness?" | Daily, hourly or live, chosen per library, and shown in the UI as "last synced". |
| "Why not Bedrock Knowledge Bases?" | It has seven connectors, no Jira, GitHub, Notion or Linear, needs IAM and API calls, and charges $1 per 1,000 searches. Shoko is the same $5/GB but with the connectors, a link-based setup and unmetered search. |
| "Is it secure enough for work?" | No SOC 2 today. Say so. turbopuffer's Launch plan states a SOC 2 report and GDPR DPA (turbopuffer.com/pricing), and Google Cloud holds its own attestations. Do not claim more. |
| "What if you disappear?" | Data is a copy; your sources are untouched. Export libraries as a plain archive on request. |
| "Why would I pay when Claude or ChatGPT have connectors?" | Their connectors cover specific products and a single user. If that is enough, do not pay. |

---

## 3. Pricing design

### 3.1 What a "GB" measures

**1 GB = 1 GB (10^9 bytes) of extracted source text that Shoko keeps in a library.** Not vectors, not chunks, not file sizes on disk.

- Measure after extraction: Markdown or plain text of pages, issue bodies and comments, and code files.
- Count only what Shoko indexes. Skip binaries, lockfiles, vendored and minified files; show the skipped list to the customer.
- Billed on the **daily maximum** across the month: a GB-day snapshot taken once a day, summed and divided by 30. Add and remove libraries at will; you pay for what was there.
- Show "Size" on every library card, so there are no surprises.

### 3.2 Unit costs (my estimates; inputs cited)

**Tokens per GB of text.** English prose is about 4 characters per token, so 1 GB is about 250M tokens: the founder's figure holds for prose. Code and Markdown with symbols run 3-3.5 characters per token (about 300-330M). Chunk overlap of 10-15% adds a further 10-15%. **Plan on 300M tokens per GB, and 350M for code-heavy libraries.** (Ratios from memory of common tokenizers; measure on real libraries during beta.)

**Embedding cost per GB at 300M tokens**

| Model | $ per 1M tokens | Cost for 1 GB |
|---|---|---|
| OpenAI text-embedding-3-small | $0.02 standard; $0.01 batch (third-party report, official batch column did not render) | $6.00 / $3.00 |
| Voyage voyage-3.5-lite | $0.02 (docs.voyageai.com/docs/pricing) | $6.00 |
| Voyage voyage-3.5 | $0.06 | $18 |
| Voyage voyage-code-3 | $0.18 | $54 |

The model choice moves cost ten-fold. Launch on a $0.02 class model. Embeddings are a one-time cost per byte of content that changes, not a monthly one, because Shoko hashes chunks and re-embeds only changes.

**turbopuffer** (turbopuffer.com/pricing, 2026-11-21): storage $0.33 per GB-month, writes $2.00 per GB, queries about $1.00 per PB scanned, with a 1.28 GB minimum billed per query. Batch writes earn up to 50% off from about 3.2 MB per batch; non-filterable attributes get a further 50% off writes. Vectors are 4 bytes per dimension (f32; f16 stores at 2 bytes but counts as 4 on write). Plans: **Launch $16/month minimum**, Scale $256, Enterprise $4,096 plus 35%. The page flags its figures as maximums and its per-query line is ambiguous, so confirm on the first real invoice.

**Index size per GB of text.** At roughly 500 tokens per chunk, 300M tokens is about 600,000 chunks.
- Conservative: 1024-dimension f32 vectors = 2.45 GB, plus about 1.1 GB of text and metadata after overlap = **about 3.5 GB stored** = $1.16 per GB-month. Full write: 3.5 GB x $2.00 x 0.5 (batch) = $3.50.
- Lean: 512-dimension f16 vectors = 0.6 GB (counts as 1.2 GB on write) plus text = **about 1.7 GB stored** = $0.56 per GB-month. Writes about $1.80 with the non-filterable discount.

**One-time index cost per GB (embed plus write):** conservative **$9.50** ($6.00 + $3.50), lean **$4.80** ($3.00 batch embedding + $1.80).

**Search cost.** Per query: turbopuffer at the 1.28 GB minimum is about $0.0000013; query embedding is 20-50 tokens (negligible); Cloud Run CPU at $0.000018 per vCPU-second (cloud.google.com/run/pricing via search; its free-tier figures conflict between page versions) is about $0.000002 per 100 ms. **About $2.50 per million searches including request overhead. Unmetered search is safe.** The real search cost is engineering: regex or grep over a large library may scan a lot of bytes. Cap scan time per call.

**Churn and compute assumptions per GB-month** (re-embedded fraction of the library each month; Cloud Run workers, connector API polling and serving share):

| Freshness | Re-indexed per month | Compute and polling |
|---|---|---|
| Daily | 8% | $0.25 |
| Hourly | 12% | $0.60 |
| Live (webhook, about 1 minute) | 20% | $1.00 |

Hourly and live cost more because intermediate edits get embedded instead of collapsing into one daily diff, and workers poll or hold webhooks more often. The multiplier is real, but modest. Per-library overhead (polling a tiny library hourly still costs a worker run) is why a minimum exists.

**Monthly cost per GB** = storage + churn x one-time cost + compute:

| Freshness | Conservative | Lean |
|---|---|---|
| Daily | $2.17 | $1.20 |
| Hourly | $2.90 | $1.74 |
| Live | $4.05 | $2.52 |

Stripe fees: 2.9% + $0.30 per card charge, plus 0.7% Billing volume fee (stripe.com/billing/pricing), plus 0.5% Stripe Tax where registered (stripe.com/tax/pricing). I use 3.6% + $0.30 per invoice.

### 3.3 Recommended model A: metered "index units"

One idea to explain: **you pay for the GB Shoko keeps, scaled by how fresh you want it.**

| Freshness (per library) | Multiplier | Price per GB-month |
|---|---|---|
| Daily: synced once a day | 1.0x | **$5** |
| Hourly: synced every hour | 1.6x | **$8** |
| Live: changes arrive within about a minute (webhooks where the source supports them; otherwise 5-minute polling) | 2.4x | **$12** |

- **Minimum:** $5 per month for any paid workspace (covers the fixed card fee and support).
- **Free:** 100 MB total, daily sync only, up to 3 libraries, 3 members, 5 agent identities. No card.
- **Searches:** unlimited and never metered. Fair-use rate limit: 30 requests per minute per workspace on Free, 300 on paid, with an email before any enforcement.
- **Seats and agents:** unlimited on paid, no per-seat or per-agent price (see 3.5).
- **Volume:** over 50 GB, 25% off the marginal GB; over 500 GB, 40% off. No sales call; Stripe graduated tiers.
- **Overage behaviour:** the customer sets a monthly spend ceiling at signup (default $50). At 80% they get an email. At 100% new syncs pause; existing content stays searchable; nothing is deleted. Raising the ceiling is one click.
- **Non-payment:** 7 days of grace, then libraries become read-only paused; deleted after 30 days with two emails.

Why $5: it equals Bedrock's and Vertex's $5 per GB-month storage price, but without per-search fees, an AWS account or IAM. It is an easy sentence: "The same as AWS, without AWS." The typical customer holds 0.1-5 GB (a repo is tens of MB of text; a Confluence space is tens to hundreds of MB), so a typical bill is $5-$25.

### 3.4 Gross margin by plan

Fully loaded for the cost-to-serve and Stripe fees above. "Conservative" uses 1024-dimension vectors and standard-price embeddings; "Lean" uses 512 f16 and batch embeddings.

| Customer | Revenue per month | Cost, conservative | Cost, lean | Stripe fees | GM conservative | GM lean |
|---|---|---|---|---|---|---|
| 1 GB, daily (the minimum) | $5 | $2.17 | $1.20 | $0.48 | **47%** | 66% |
| 5 GB, daily | $25 | $10.82 | $5.98 | $1.20 | **52%** | 71% |
| 5 GB, hourly | $40 | $14.47 | $8.69 | $1.74 | **59%** | 74% |
| 20 GB, hourly | $160 | $57.90 | $34.74 | $6.06 | **60%** | 74% |
| 5 GB, live | $60 | $20.27 | $12.61 | $2.46 | **62%** | 75% |
| 50 GB, daily (volume discount applied) | $250 | $108.25 | $59.75 | $9.30 | **53%** | 72% |
| Free, 100 MB | $0 | $0.22 per month, plus $0.95 one-time (conservative) | $0.12, plus $0.48 | n/a | n/a | n/a |

Reading the table:
- Margins sit at 47-62% in the conservative case and 66-75% in the lean case. **Ship on the lean stack (512 dimensions, batch embeddings for backfill) and treat the conservative figures as the floor.** Verify with a retrieval-quality test on real libraries before locking the model.
- **First-month risk:** one-time indexing ($9.50 conservative) exceeds one month of a 1 GB daily customer's price ($5). A customer who signs up, indexes and cancels in month one costs money. It pays back in about 4 months on the 1 GB plan.
- **Costs not in the table:** the $16 turbopuffer Launch minimum (about 80% of the founder's $20 monthly budget), Cloud Run baseline, email, domain, and the founder's time. Break-even on infrastructure alone is about 4 paying minimum workspaces.

### 3.5 Seats and agents: is "no seat pricing" wise?

**Yes, for launch.**
- Cost to Shoko is per byte indexed, not per person. A seat price would tax the wrong thing.
- Seat prices are the incumbents' model (Glean $50-75, Onyx $20, Dust EUR 24, Nia $50-99, Context7 $10) and the pain point for "100 people ask the agent". Greptile already sells "no seat fees" and Pinecone, Ragie, and Bedrock price by usage, so this is not a gamble.
- Usage grows with the team: more people means more libraries and more data, so revenue tracks value.

Guardrails:
- Free tier members are capped at 3 and agents at 5, because a shared free workspace is the obvious abuse.
- Rate limits, not prices, deter an automated agent hammering search.
- **Revisit trigger:** if the median paid workspace has more than 20 members and pays under $15 per month, add a "teams" price. Do not add it now.

### 3.6 Free tier abuse

| Abuse | Cost to Shoko | Defence |
|---|---|---|
| Mass signups to farm free indexing | Up to $0.95 one-time and $0.22 per month each (conservative). 1,000 signups = about $950 one-time | Sign in with GitHub or Google only; verified email; one free workspace per identity; disposable-domain blocklist; **lazy embedding**: store text immediately, embed only once an agent has connected |
| Index huge sources | Capped at 100 MB | Stop indexing at the cap; show what was skipped |
| Use as free search API | Negligible per query (about $2.50 per million) | 30 requests per minute; fair-use clause |
| Sign up, index lots, never pay | Paid index of 20 GB conservative = $190 one-time | Card required before exceeding free limits; default spend ceiling $50; Stripe billing thresholds to invoice early; Radar defaults |
| Keep an unused library alive | $0.22 per month | Auto-pause after 60 days without a search; delete after 90 |
| **Global kill switch** | Protects the $20 per month budget | Daily free-tier spend alarm; above a set amount, new free libraries go to a waitlist and the site says so |

### 3.7 Alternative B: fixed size bands

| Band | Size | Daily price | Hourly | Live | Notes |
|---|---|---|---|---|---|
| Solo | 1 GB | $5 | $8 | $12 | Same unit prices at full use |
| Team | 5 GB | $25 | $40 | $60 | |
| Business | 25 GB | $100 ($4 per GB) | $160 | $240 | |
| Scale | 100 GB | $350 ($3.50 per GB) | $560 | $840 | |

Implementation: licensed (non-metered) Stripe prices, Checkout and the customer portal's plan switching. No meter, no cron. Margins are equal or better than A at full use, and better when customers under-fill. The drawbacks: it is a ladder of plans (what the founder wants to avoid), customers pay for headroom, and a customer who crosses 5 GB must upgrade before indexing continues. It also produces twelve prices (four bands x three freshness levels) unless freshness is a separate add-on.

### 3.8 Alternative C (rejected): prepaid credits

Ragie's credit top-ups ($100 increments) are flexible, but credits are harder to explain, create breakage disputes and need an expiry policy. Rejected.

### 3.9 Recommendation

**Launch with model A.** It matches the founder's wording ("per GB by updates per day"), has one price table and one meter, and protects both sides with a ceiling. Fall back to B only if metered billing eats more than two days of build time or invoice-timing confusion shows up in the first ten customers.

---

## 4. Stripe implementation (least machinery)

### 4.1 Objects

```mermaid
flowchart LR
    A[Shoko app] -->|daily cron: one event per workspace| M[Stripe meter: index_units]
    A -->|Checkout session, subscription mode| C[Stripe Checkout]
    C --> S[Subscription with one metered price]
    M --> S
    S --> I[Monthly invoice in arrears]
    P[Customer portal] --> S
    W[Webhooks] --> A
    S --> W
```

- **One product, "Shoko index", one meter, one price.**
- **Meter** `index_units`, aggregation `sum`. The Meters API (`POST /v1/billing/meter_events`) takes an event name, a customer id and a value. Included for up to 100M events a month (stripe.com/billing/pricing).
- **Metering unit:** weighted GB-days. Daily-sync library = 1.0 per GB-day, hourly = 1.6, live = 2.4. A daily cron computes each workspace's weighted GB, sends one event per day with an `identifier` for idempotency. This keeps the "multiplier" in your code, so one price serves all three levels.
- **Price:** metered, $5 / 30 = $0.16667 per unit (`unit_amount_decimal`). **Graduated tiers** give the $5 minimum (first 30 units flat $5, then per-unit), plus the volume steps at 1,500 and 15,000 units. Verify in test mode that a flat first tier bills correctly when usage is below the tier.
- **Alternative if the flat tier misbehaves:** a separate $5 licensed monthly "platform" price on the same subscription, with 30 units of usage included via a credit grant. More objects, same result.
- **Checkout:** subscription mode, no quantity (usage-based). Collect billing address, enable tax ID collection (B2B customers give their VAT number), allow promotion codes off.
- **Customer portal:** enable payment-method update, invoice history, cancel at period end. Disable plan switching (there is only one plan). A custom portal domain is $10 per month (stripe.com/billing/pricing), so skip it.
- **Spend ceiling:** in Shoko, not Stripe. Optionally add a billing threshold on the subscription to invoice early when accrued usage crosses a dollar amount (verify support with meters).
- **Webhooks to handle** (four): `checkout.session.completed` (mark workspace paid), `invoice.paid`, `invoice.payment_failed` (start 7-day grace), `customer.subscription.deleted` (pause libraries). Everything else is state you can read.
- **Free tier** has no Stripe object. It is app logic. Create the Stripe customer only at upgrade.
- **Test mode first.** Run a full month with a Stripe test clock before launch.

### 4.2 Fees

| Item | Rate | Source |
|---|---|---|
| Card processing | 2.9% + $0.30 | stripe.com/billing/pricing |
| Billing (pay as you go) | 0.7% of Billing volume | stripe.com/billing/pricing |
| Stripe Tax | 0.5% per transaction (no-code) where you are registered; registrations and filing need the "Tax Complete" subscription from $90 per month | stripe.com/tax/pricing, via search |
| Metering | included to 100M events a month | stripe.com/billing/pricing |

On a $25 invoice: $0.73 + $0.30 + $0.18 = $1.21 (4.8%). At the $5 minimum, the fees are 9.6%. This is why the minimum is $5, not $1.

### 4.3 Tax decision

Choose and record before launch:
- **Option 1: Stripe plus Stripe Tax.** Low fees, but the founder owns registrations and filings (EU VAT, US states). Mitigate by selling to businesses (collect tax IDs, reverse-charge where valid), checking exposure thresholds, and registering only where required. Ask an accountant before the first sale.
- **Option 2: a merchant of record** (Paddle, Polar, Lemon Squeezy): they remit tax for you. Reported fees are about 5% + $0.50 (third-party blogs, 2026; Polar's rate changed in 2026 and sources disagree; confirm on each vendor's page). At a $5 minimum, 5% + $0.50 is 15%. Metered billing support varies by provider; check before choosing.
- **My recommendation:** Option 1, with Stripe Tax calculation turned on from day one, because the metered model and the 0.7% fee fit. Revisit if the first accountant conversation makes EU VAT look heavy. This is a decision the founder must make with local advice.

### 4.4 What the founder must do by hand

1. Create the Stripe account in the legal entity's name (needs the legal name, address, tax ID, a bank account and a director or owner identity check).
2. Complete business verification and add the statement descriptor `SHOKO`.
3. Set the head-office address in Stripe Tax and the product tax category for business SaaS (check Stripe's current category list).
4. Decide the tax registrations (section 4.3) and add them in the dashboard.
5. Create the product, meter and price in test mode, then repeat in live mode (they do not copy over). Keep them in a script so both modes are identical.
6. Configure the customer portal and invoice branding (black and white, logo, support email).
7. Enable Smart Retries and the failed-payment emails; set receipts on.
8. Create a restricted API key (meter events write, customers, checkout, portal) and a webhook signing secret; store in Secret Manager.
9. Set the invoice footer with the legal entity name, address and VAT number. This needs founder input.
10. Review Radar defaults, and turn on 3-D Secure where required.

---

## 5. Open items and caveats

- Vertex AI Search figures come from search snapshots that disagree with each other; Azure AI Search prices could not be read; Ref.tools pricing is a 2025 third-party description. Re-check all three before publishing any comparison.
- Glean figures are third-party estimates, not a rate card.
- The turbopuffer page marks its numbers as maximums and its per-query line is ambiguous. Confirm with a real beta invoice.
- Embedding models and dimensions (cost and quality) need a retrieval-quality test on real libraries before the lean stack is locked.
- Whether grep, glob and regex run in turbopuffer or on stored files is an architecture choice that affects margins at large sizes. It does not change the price table at launch sizes.
- Free-tier figures for Cloud Run conflict between page versions (180,000 vs 240,000 vCPU-seconds); both are small.
- Not researched: Carbon-style connector APIs, OpenAI's ChatGPT apps directory, Cursor directory submission.

## Sources

- turbopuffer pricing: https://turbopuffer.com/pricing and limits https://turbopuffer.com/docs/limits
- AWS Bedrock pricing: https://aws.amazon.com/bedrock/pricing/
- AWS Kendra availability: https://docs.aws.amazon.com/kendra/latest/dg/kendra-availability-change.html ; https://aws.amazon.com/about-aws/whats-new/2026/06/aws-service-availability/
- AWS Q Business pricing: https://aws.amazon.com/q/business/pricing/
- Google Vertex AI Search pricing: https://cloud.google.com/generative-ai-app-builder/pricing
- Azure AI Search: https://azure.microsoft.com/en-us/pricing/details/search/
- Glean estimates: https://www.eesel.ai/blog/glean-pricing ; https://www.activepieces.com/blog/glean-pricing-in-2026-cost-seats-and-minimums
- Onyx: https://onyx.app/pricing
- Ragie: https://www.ragie.ai/pricing
- Vectara: https://www.vectara.com/pricing
- Graphlit: https://www.graphlit.com/pricing
- Supermemory: https://supermemory.ai/pricing
- Mem0: https://mem0.ai/pricing
- Context7: https://context7.com/plans
- Sourcegraph Cody changes: https://sourcegraph.com/blog/changes-to-cody-free-pro-and-enterprise-starter-plans ; Amp: https://ampcode.com/
- Greptile: https://www.greptile.com/pricing
- Nia: https://docs.trynia.ai/pricing
- Ref: https://docs.ref.tools/context/comparison/context7 ; https://www.zenml.io/llmops-database/building-and-pricing-a-commercial-mcp-server-for-documentation-search
- Pinecone: https://www.pinecone.io/pricing/
- LlamaParse: https://www.llamaindex.ai/pricing
- Dust: https://dust.tt/pricing
- Atlassian Rovo MCP: https://www.atlassian.com/platform/remote-mcp-server ; https://support.atlassian.com/atlassian-ai-gateway/docs/use-atlassian-mcp-server/
- Notion MCP search: https://developers.notion.com/guides/mcp/tools-search-reference
- GitHub MCP search_code discussion: https://github.com/github/github-mcp-server/discussions/1851
- Voyage pricing: https://docs.voyageai.com/docs/pricing ; OpenAI embeddings: https://developers.openai.com/api/docs/models/text-embedding-3-small
- Cloud Run: https://cloud.google.com/run/pricing
- Stripe Billing: https://stripe.com/billing/pricing ; Stripe Tax: https://stripe.com/tax/pricing
- Merchant of record fees (third-party): https://checkoutpage.com/blog/paddle-pricing ; https://flaviocopes.com/payment-provider-fees/
