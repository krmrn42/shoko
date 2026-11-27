# Needs

Tools, accounts and access the marketer wants from the owner. Ask once, batched, in the email rules' terms ([README.md](README.md)).

| Id | What | Why | Cost | Status | Asked |
|---|---|---|---|---|---|
| N-01 | Decisions in [guardrails.md](guardrails.md), "Owner decisions" | Sets what may be posted, sent or spent without asking | $0 | ✅ Done 2026-11-26 | 2026-11-26 |
| N-02 | Web analytics that fits the product's privacy stance, and read access to its numbers (issue #80, owner decision first) | Visitors and sources are the top of the funnel; none are measured today | To be researched | ❌ Not started | 2026-11-26 |
| N-03 | Google Search Console (domain already verified by the owner) and Bing Webmaster access (issue #82) | Search queries, indexing and SEO/GEO measurement | $0 | ❌ Not started | 2026-11-26 |
| N-04 | Read access to funnel numbers (sign-ups, libraries, connected agents, paying organizations) without production credentials, e.g. a weekly export or a read-only stats endpoint (issue #78) | The funnel cannot be measured otherwise | Small build | ❌ Not started | 2026-11-26 |
| N-05 | Accounts for the brand persona, created by the owner; the list comes from [persona.md](persona.md) (the marketer never creates accounts; credentials stay out of the repo and the chat) | The persona posts autonomously, but only from accounts that exist | $0 | 🚧 In progress 2026-11-26: GitHub App created (capabilities being verified); Bluesky and dev.to credentials received (profile check pending); X not started (N-13) | 2026-11-26 |
| N-06 | On hold: a sending mailbox for outreach. Cold outreach is off (guardrails); only if a play from M-025 needs it | Outreach must not risk product mail deliverability or the owner's personal mailbox | To be researched | ❌ Not started (on hold) | 2026-11-26 |
| N-07 | Replaced: no standing budget. Each campaign gets its own budget proposal by email (hypothesis, amount, metric, stop rule) | Spend is $0 until a campaign is approved | $0 until approved | ✅ Done 2026-11-26 (decision; no campaign proposed yet) | 2026-11-26 |
| N-08 | Registry publish: add the `v=MCPv1` TXT line in Route 53 and run `mcp-publisher` (plan M-001, launch step 12; issue #76) | Shoko is listed nowhere; every other listing follows from this one | $0 | ❌ Not started | 2026-11-26 |
| N-09 | The owner's personal Claude account, offered for testing: add Shoko as a custom connector and call the five tools, nothing else changed; the directory submission text is emailed for an explicit OK first (M-002, M-003) | The second-ranked channel needs a submitter | Plan price, not checked | 🚧 In progress 2026-11-26: offered, not yet used | 2026-11-26 |
| N-10 | A public repo `stillshoko/mcp` in a `stillshoko` GitHub org (M-004) | Secondary directories list from a public repo | $0 | ❌ Not started | 2026-11-26 |
| N-11 | Decision: lower the free daily embedding budget or accept the cost, before traffic is driven ([plan.md](plan.md), "Risks"; M-018) | A month at the free cap is estimated at about $70 against about $1.58 of headroom (estimate, not measured) (issue #81) | Owner decision | ❌ Not started | 2026-11-26 |
| N-12 | Software engineers the owner knows, for a casual feedback chat: show the tool, ask for feedback (M-009). Not a broadcast, no non-engineers | The third-ranked channel exists only in the owner's network | $0 | ❌ Not started | 2026-11-26 |
| N-13 | X persona account `stillshokobot` created by the owner and linked through the Automated label to the owner's human-managed account | X is allowed (guardrails) but the account does not exist | $0 | ❌ Not started | 2026-11-26 |
| N-14 | Bluesky and dev.to: profile fields, avatar and the `bot` label (Bluesky) set per [persona.md](persona.md) after the read-only credential check | Credentials are received; the profiles must carry the disclosure before the first post | $0 | ❌ Not started (check pending) | 2026-11-26 |
| N-15 | Decision on cold outreach: discuss the options paper `drafts/2026-11-26-one-to-one-outreach-options.md` (M-025) | The owner's exception conflicts with "no cold outreach"; nothing is sent until a play is agreed | $0 | ❌ Not started | 2026-11-26 |

## Issues filed (label `marketing`)

| Issue | What | Needs row |
|---|---|---|
| #76 | Publish `com.stillshoko/shoko` to the MCP Registry (also `owner-action`) | N-08 |
| #77 | CI: `kb/**`-only PRs skip the code-focused jobs and still auto-merge | none |
| #78 | Funnel numbers without production credentials | N-04 |
| #79 | Technical SEO fixes from `baseline.md` | none |
| #80 | Decide on privacy-compatible traffic measurement (also `owner-action`) | N-02 |
| #81 | Free sign-ups against the monthly budget cap (also `owner-action`) | N-11 |
| #82 | Search Console and Bing Webmaster (also `owner-action`) | N-03 |
| N-16 | Install the GitHub App `stillshoko-bot` on the `stillshoko` org (checked 2026-11-26: the key works, 0 installations; permissions: discussions write, issues write, metadata read) | Until installed the app can do nothing; once installed it acts only in the org's own repos | $0 | ❌ Not started | 2026-11-26 |
| N-17 | A GitHub machine user account `stillshokobot` created by the owner, with a fine-grained token in `.env.marketing` | An app token cannot comment or open a pull request in a repo where the app is not installed ([tools/README.md](tools/README.md)); answering in other projects' threads and M-005 need a user account | $0 | ❌ Not started | 2026-11-26 |
| N-18 | A dev.to account `stillshokobot` and its API key in place of the personal one in `.env.marketing` | The key received is the owner's personal account; the persona never publishes as the owner | $0 | ❌ Not started | 2026-11-26 |
