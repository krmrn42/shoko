# Needs

Tools, accounts and access the marketer wants from the owner. Ask once, batched, in the email rules' terms ([README.md](README.md)).

| Id | What | Why | Cost | Status | Asked |
|---|---|---|---|---|---|
| N-01 | Decisions in [guardrails.md](guardrails.md), "Owner decisions" | Sets what may be posted, sent or spent without asking | $0 | ✅ Done 2026-11-26 | 2026-11-26 |
| N-02 | Web analytics that fits the product's privacy stance, and read access to its numbers (issue #80, owner decision first) | Visitors and sources are the top of the funnel; none are measured today | To be researched | ❌ Not started | 2026-11-26 |
| N-03 | Google Search Console (domain already verified by the owner) and Bing Webmaster access (issue #82) | Search queries, indexing and SEO/GEO measurement | $0 | ❌ Not started | 2026-11-26 |
| N-04 | Read access to funnel numbers (sign-ups, libraries, connected agents, paying organizations) without production credentials, e.g. a weekly export or a read-only stats endpoint (issue #78) | The funnel cannot be measured otherwise | Small build | ❌ Not started | 2026-11-26 |
| N-05 | Accounts for the brand persona, created by the owner; the list comes from [persona.md](persona.md) (the marketer never creates accounts; credentials stay out of the repo and the chat) | The persona posts autonomously, but only from accounts that exist | $0 | 🚧 In progress 2026-11-27: GitHub App installed (N-16), dev.to account usable (N-18), Bluesky works, GitHub user account waits for a token (N-17); X ❌ Not started (N-13) | 2026-11-26 |
| N-06 | On hold: a sending mailbox for outreach. Cold outreach is off (guardrails); only if a play from M-025 needs it | Outreach must not risk product mail deliverability or the owner's personal mailbox | To be researched | ❌ Not started (on hold) | 2026-11-26 |
| N-07 | Replaced: no standing budget. Each campaign gets its own budget proposal by email (hypothesis, amount, metric, stop rule) | Spend is $0 until a campaign is approved | $0 until approved | ✅ Done 2026-11-26 (decision; no campaign proposed yet) | 2026-11-26 |
| N-08 | Registry publish: add the `v=MCPv1` TXT line in Route 53 and run `mcp-publisher` (plan M-001, launch step 12; issue #76) | Shoko is listed nowhere; every other listing follows from this one | $0 | ❌ Not started | 2026-11-26 |
| N-09 | The owner's personal Claude account, offered for testing: add Shoko as a custom connector and call the five tools, nothing else changed; the directory submission text is emailed for an explicit OK first (M-002, M-003) | The second-ranked channel needs a submitter | Plan price, not checked | 🚧 In progress 2026-11-26: offered, not yet used | 2026-11-26 |
| N-10 | A public repo `stillshoko/mcp` in a `stillshoko` GitHub org (M-004) | Secondary directories list from a public repo | $0 | ❌ Not started | 2026-11-26 |
| N-11 | Decision: lower the free daily embedding budget or accept the cost, before traffic is driven ([plan.md](plan.md), "Risks"; M-018) | A month at the free cap is estimated at about $70 against about $1.58 of headroom (estimate, not measured) (issue #81) | Owner decision | ❌ Not started | 2026-11-26 |
| N-12 | PARKED until January 2027 (owner decision 2026-11-27: no outreach before 2026-12-31). Software engineers the owner knows, for a casual feedback chat (M-009). Not a broadcast, no non-engineers | The third-ranked channel exists only in the owner's network | $0 | ❌ Not started (parked) | 2026-11-26 |
| N-13 | X persona account `stillshokobot` created by the owner. How: sign up as a regular account `stillshokobot` with a Shoko-domain email, then in the account's settings apply the Automated label and name the managing human account | X is allowed (guardrails) but the account does not exist | $0 | ❌ Not started (how-to given to the owner 2026-11-27) | 2026-11-26 |
| N-14 | Profiles carry the disclosure before the first post (per [persona.md](persona.md)). Bluesky: bio and `bot` self-label, set by the marketer (`tools/bsky.sh` has no profile command yet: adding one is the marketer's tooling work). dev.to: summary and website, via the API if it allows, else owner action. GitHub user: name and bio (N-17) | The first post needs a disclosed profile | $0 | ❌ Not started 2026-11-27: credentials work on Bluesky and dev.to; nothing set yet | 2026-11-26 |
| N-15 | PARKED until January 2027 (owner decision 2026-11-27). Decision on cold outreach: the options paper `drafts/2026-11-26-one-to-one-outreach-options.md` (M-025) | The owner's exception conflicts with "no cold outreach"; nothing is sent | $0 | ❌ Not started (parked) | 2026-11-26 |
| N-16 | Install the GitHub App `stillshoko-bot` on the `stillshoko` org | Until installed the app can do nothing; installed, it acts only inside the org | $0 | ✅ Done 2026-11-27: installed on all repositories of the org (now only `stillshoko/.github`); discussions write, issues write, metadata read (`tools/gh-app-token.sh whoami`) | 2026-11-26 |
| N-17 | A GitHub machine user account `stillshokobot` for answering in other projects' threads and M-005 (an app token cannot act where the app is not installed). Wanted from the owner: a classic token with only the `public_repo` scope in `.env.marketing`, the profile name "StillShoko Bot" and the persona bio | GitHub documents fine-grained tokens as unable to write to public repositories the user does not own and is not a member of (not tested by writing) | $0 | 🚧 In progress 2026-11-27: account exists (created 2026-11-27), name and bio empty; `GITHUB_PAT` is a fine-grained token expiring 2026-12-27. Commenting in other projects' repositories is blocked until the classic token arrives | 2026-11-26 |
| N-18 | A dev.to account `stillshokobot` and its API key in `.env.marketing` | The persona never publishes as the owner | $0 | ✅ Done 2026-11-27: the key belongs to `stillshokobot` ("StillShoko Bot", avatar present; `tools/devto.sh whoami`). Summary and website still empty: set by the marketer if the API allows it, else owner action (N-14) | 2026-11-26 |
| N-19 | Risk, dated: `GITHUB_PAT` (fine-grained, user `stillshokobot`) expires 2026-12-27; replaced by the classic token of N-17 | A lapsed token stops GitHub posting silently | $0 | 🚧 In progress: watch, do not forget | 2026-11-27 |
| N-20 | Risk, standing: the claude.ai login that carries the Gmail connector expires. The owner signs in again before it lapses (`claude auth status --text` shows "Sign-in ends") | Without it the unattended run cannot email the owner | $0 | 🚧 In progress: standing risk; first full unattended run is 2026-11-27 | 2026-11-27 |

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

