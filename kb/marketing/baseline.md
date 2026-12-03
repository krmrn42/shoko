# Marketing baseline: what Shoko's public surface looks like and what can be measured today

Measured: 2026-11-26 (live GETs at 2026-11-27 01:3x UTC; code from branch `marketing/bootstrap`)

Update 2026-12-02 (code read on `main` at `4079560`; live pages not re-fetched). What changed since the measurement above: (1) Analytics is now decided, not absent: D31 (PR #264) picks PostHog Cloud EU, cookieless and first-party, and PR #274 ships the code, but production has it switched off (no `POSTHOG_PROJECT_KEY`; no analytics code or request on any page, `kb/infra.md`, "Verified on 2026-12-02 UTC"). So section 3's "no analytics exists" and the privacy page's "no analytics scripts" are both still true today; section 3's "no analytics decision in `kb/decisions.md`" is not (D31). Go-live waits on the policy pages and a 30-day notice (issue #262). Gaps 2 and 3 are 🚧: the funnel events and the marketer's read key are issue #78 (open). Gap 4 is 🚧: D31 chooses a keyless Search Console reader (issue #263, open) and the owner's sitemap and Bing step is #82 (open). (2) The look changed (PR #261): warm paper and ink, not black and white; page text is unchanged, and `og.png` still shows the tagline and the sources line on a dark ground (`og.png/route.tsx:24,40,51`). (3) Gaps 5 to 7 and 9 are unchanged in code (no `lastmod`, JSON-LD, `noindex` or `/index.md` anywhere under `apps/web`; issues #79, #138, #139 open).
Status labels: ✅ Done, 🚧 In progress, ❌ Not started. "V" = verified by me (file or URL); "I" = inferred.

## 1. Public pages

Routes: `apps/web/app/(marketing)/page.tsx`, `pricing/page.tsx`, `connect/page.tsx`, `changelog/page.tsx`, `docs/page.tsx` (permanent redirect to `/docs/quickstart`, `docs/page.tsx:4`), `docs/[...slug]`, `(legal)/[slug]`, plus `robots.txt`, `sitemap.xml`, `llms.txt`, `og.png` route handlers. Content: 17 docs in `apps/web/content/docs/` (quickstart, tools, billing, sync-and-limits, teams-and-access, troubleshooting, 6 under `connect/`, 5 under `sources/`) and 7 in `apps/web/content/pages/` (connect, pricing, privacy, terms, security, subprocessors, data-processing). Auth pages `/sign-up`, `/sign-in` are outside the marketing group.

All 28 URLs below returned HTTP 200 (V, `curl` of https://stillshoko.com/...) except `/docs` (308 to `/docs/quickstart`). Every page: one `<h1>`, `<link rel=canonical>` to itself, 9 `og:` tags, 4 `twitter:` tags (`card=summary_large_image`), image `https://stillshoko.com/og.png` (200, 47 KB, one shared image for every page), `<html lang="en">`, **no JSON-LD on any page** (0 matches of `application/ld+json`). Metadata built in `_lib/metadata.ts:191-219`.

| Page | Title | Meta description (start) | h1 | Primary CTA |
|---|---|---|---|---|
| `/` | "Shoko. Let your agent search your docs. · Shoko" (tagline repeated, brand twice) | "Shoko gives AI agents read-only search over a team's GitHub, Confluence, Jira, Notion and Linear through one remote MCP server." (sitewide default) | Let your agent search your docs. | "Start free" to `/sign-up` (header + 2 in body); secondary "Read the quickstart" |
| `/pricing` | Pricing · Shoko | "Per GB of extracted text per month: $5 daily, $8 hourly, $12 every five minutes. 100 MB free. No seats." | Per GB. Nothing else. | "Start free" to `/sign-up` |
| `/connect` | Connect your agent · Shoko | "Give your agent one link. It reads the instructions and sets itself up." | Give your agent one link. | none (links to `/connect.md`, 6 client docs); header "Start free" only |
| `/changelog` | Changelog · Shoko | 36-char description | Changelog | header "Start free" only |
| `/docs/*` (17) | "<Name> · Shoko" | one-line, 42 to 90 chars | page name | header "Start free" only |
| legal (5) | "<Name> · Shoko" | one line | page name | header "Start free" only |
| `/sign-up`, `/sign-in` | "Create account · Shoko", "Sign in · Shoko" | none | Create account, Sign in | the form. No canonical, no OG, no `noindex` (V), so indexable |

Other V facts: `/connect` is only in the footer, not the header nav. The home page has no `<link rel=alternate type=text/markdown>`; `/pricing` and `/connect` do. Home, pricing and sign-up send `cache-control: private, no-cache, no-store` (rendered per request), so no CDN caching. No `<img>` tags on any page (0), so no alt-text issues and no product screenshots; the only imagery is the OG card. Home body contains a rendered sample of tool output (text, in the HTML).

## 2. Crawl and AI discoverability

| Item | Finding | Evidence |
|---|---|---|
| robots.txt | 200. `User-agent: *`, `Allow: /`, `Disallow: /app/ /api/ /consent /md/`, `Sitemap:` line. No per-bot rules, so GPTBot, ClaudeBot, PerplexityBot, Googlebot, Bingbot are all allowed. `/md/` is the internal rewrite target, not the public `.md` URLs (those are crawlable) | https://stillshoko.com/robots.txt; `(marketing)/robots.txt/route.ts:6-17` |
| sitemap.xml | 200, 26 URLs, matches every route and content file (4 fixed + 17 docs + 5 legal). **No `<lastmod>`** (0). Not submitted anywhere that I can see (see section 3) | https://stillshoko.com/sitemap.xml; `sitemap.xml/route.ts:40-44` |
| llms.txt | 200 `text/plain`. Follows llmstxt.org (H1, quote, H2 link lists). 24 distinct `.md` links all return 200 `text/markdown`. The 25th URL is the MCP endpoint in the summary text (GET returned 405, expected for a POST-only endpoint). Content is accurate to the code (tools, endpoint, 5 sources). Cache 5 minutes | https://stillshoko.com/llms.txt; `llms.txt/route.ts` |
| Markdown pages | `/pricing.md`, `/connect.md`, `/docs/<slug>.md`, legal `.md` work (200, `text/markdown`). `/index.md` and `/md/pricing` are 404; home has no markdown version. Implemented as rewrites in `next.config.ts:42-50` | curl |
| server.json | In repo root, name `com.stillshoko/shoko`, version `0.1.0`, one `streamable-http` remote `https://mcp.stillshoko.com/mcp`. **Not served** at `https://stillshoko.com/server.json` (404) and not published | `server.json`; curl |
| MCP discovery | `GET https://mcp.stillshoko.com/health` 200 `{"status":"ok","service":"mcp"}`; `/.well-known/oauth-protected-resource/mcp` 200, `resource` correct, `resource_documentation` points to `/connect.md` | curl |
| security.txt | 200 at `/.well-known/security.txt` | curl |
| favicon | `/favicon.ico` 404; `app/icon.svg` exists (browsers use it) | curl; file |

## 3. Measurement

Code and config search (`apps/web`, `packages`, `infra`, `scripts`, `.env.example`, `kb/`): **no web analytics, no tag manager, no pixel, no event tracking, no conversion tracking, no Search Console or Bing verification meta tag** (V, grep for plausible, posthog, gtag, googletagmanager, umami, fathom, mixpanel, sentry, msvalidate, google-site-verification in code: 0 hits).

| Question | Answer | Evidence |
|---|---|---|
| Stance on trackers | Public policy forbids them: "no analytics scripts... public pages make no requests to third parties and set no cookies" and "Shoko has no analytics or advertising vendors". Adding any tracker means changing the privacy and subprocessor pages first. No analytics decision in `kb/decisions.md` (D1 to D25 read) | `content/pages/privacy.md:28`; `subprocessors.md:23` |
| CSP blocks third-party scripts | `script-src 'self' 'nonce' 'strict-dynamic'; connect-src 'self'; img-src 'self' data: blob:`. A tag or pixel would need CSP edits | live header on `/robots.txt`; `lib/security-headers.ts` |
| Referrer/UTM capture | Only `?ref=` or `?utm_source=` (`[a-z0-9_-]{1,64}`), first touch, kept in tab session storage by `SourceCapture` (mounted in `(marketing)/layout.tsx:27`), sent with sign-up, stored in `users.signup_source`. Other UTM fields, `Referer` header, landing page and the visit itself are not recorded. Direct-to-MCP-URL listings show as `(none)` | `_components/source-capture.tsx`; `packages/auth/src/signup-source.ts`; `packages/db/src/schema/auth.ts:25`; `kb/launch/first-week.md:45` |
| Search Console | Domain was verified once (DNS TXT `google-site-verification` on the apex, for Cloud Run domain mapping) by the owner's Google account(s). No evidence the sitemap was submitted or anyone reads Search Console data. Bing: not found | `kb/owner-actions.md:104-107`; `kb/launch-checklist.md` step 1 |
| Cloud Run request logs | Per-request JSON line (method, path without query, status, latency, user agent). Cloud Run's own log is stripped of URLs carrying tokens or invitation ids. Gives page-view counts by path, 404s, bot user agents, and nothing per visitor | `kb/infra.md:311`, `:91`; `infra/logging.tf` |

Funnel numbers obtainable today (all read-only, `kb/launch/first-week.md` "numbers to watch"). **Who: the owner only.** Production Postgres (Neon, `neondb_owner`) and the Stripe, Cloud Logging, turbopuffer and Voyage dashboards need the owner's credentials; the marketing agent has no access (I: nothing in the repo grants it).

| Metric | Source | Query or place |
|---|---|---|
| Sign-ups, verified | `users` (`created_at`, `email_verified`) | first-week.md query 1; exclude `@resend.dev` |
| Sign-ups by source tag | `users.signup_source` | query 1b; migration 0010 applied 2026-11-22 (`kb/infra.md:105`) |
| Libraries added, errors | `libraries` (`source_type`, `status`, `last_error`) | query 2 |
| First sync done | `sync_runs` (`status='succeeded'`) | query 3 |
| Agent connected | `oauth_access_tokens`, `oauth_consents`, `agent_api_keys.last_used_at` | query 4 |
| First successful search | `mcp_tool_days` (org, day, tool, principal type, counts; no query text) | query 5; "activated" = target 35%, floor 20% |
| Paying orgs, revenue | `subscriptions`, `billing_paid_invoices`, Stripe Dashboard | Stripe live since 2026-11-23 (`kb/launch-checklist.md` step 11, 🚧 In progress: one $5 owner test payment, refund pending) |
| Page views by path, 404s, bots | Cloud Run request logs | `gcloud logging read` |

Impossible today: visitors, unique visitors, sessions; traffic by channel or referrer; home to sign-up click-through; sign-up form starts vs. submits; which page or listing a visitor came from (except `ref` tags); time on page, scroll, CTA clicks; pricing calculator use; docs engagement; organic search impressions, clicks, rankings (Search Console not wired for reading); AI-crawler traffic split (only user-agent grep in logs, I); which conversion is from a listing (MCP registry links bypass the website); funnel drop-off between verification email and first library.

## 4. Conversion path (from code and `kb/architecture.md`; no sign-up performed)

Update 2026-11-27: sign-up also offers Continue with Google (Gmail and Google Workspace addresses); that path has no password and no verification-email step (`apps/web/content/docs/quickstart.md`).

```mermaid
flowchart TD
  A["Landing: / or listing or docs"] --> B["Click Start free"]
  B --> C["/sign-up form"]
  C --> D["Verification email"]
  D --> E["Link opened: choose password if other browser"]
  E --> F["/app dashboard, create org"]
  F --> G["Connect a source (OAuth) and add a library"]
  G --> H["First sync succeeds"]
  H --> I["Connect an agent via /connect or docs"]
  I --> J["First successful search: mcp_tool_days"]
  J --> K["Hit free limit (100 MB, 3 libraries)"]
  K --> L["Billing: Stripe Checkout, paid org"]
```

| Step | Recorded today? | Drop point nothing records |
|---|---|---|
| A to B (visit, click) | Only as a path hit in Cloud Run logs | Bounce, CTA ignored, pricing viewed and left |
| C form start to submit | No | Abandoned form; invalid or taken email |
| C submit | `users` row, `signup_source` | none |
| D email to verified | `users.email_verified` | Mail in spam, never opened (Resend delivery is in the Resend dashboard, owner only; I) |
| F to G org, library | `organizations`, `libraries` | Person who never adds a source; the GitHub App and other connectors (Jira, Confluence, Notion, Linear authorization is ❌ Not started, `kb/launch-checklist.md` step 5a) limit what can be added |
| G to H sync | `sync_runs`, `libraries.last_error` | Failed or stalled syncs |
| I to J agent and search | `oauth_access_tokens`, `mcp_tool_days` | Client misconfiguration; "connected" but never searched |
| K to L upgrade | `subscriptions`, Stripe | Checkout abandoned (Stripe records sessions; the app does not) |

## 5. Technical SEO (GET only)

| Signal | Result |
|---|---|
| Response time | Marketing pages 0.14 to 0.22 s total, 35 to 82 KB HTML (V, one request each from one location; I: warm instance, scale-to-zero cold start not tested) |
| http to https | `http://stillshoko.com/` 302 to https apex (temporary, not 301/308) |
| www | `https://www.stillshoko.com/` 308 to apex. `http://www.` 302 to `https://www.` then 308 to apex: two hops |
| Trailing slash, case | `/pricing/` 308 to `/pricing`; `/PRICING` 404 |
| 404 | Real 404 status, title "Not found · Shoko", `noindex` (V) |
| Server-rendered | Yes: h1, body text, nav links, JSON-free content present in raw HTML for all pages (V); pricing calculator is a client component but the rates are in the HTML |
| Headings | One h1 per page; docs pages show 18 to 25 `<h2>` each (V count, includes sidebar/nav headings; I: not all are content) |
| Internal links | Home links to quickstart, tools, 5 source docs, teams, pricing, sign-up, footer legal. `/connect` is footer-only. No links from home to `/connect`-style "for agents" except footer `connect.md`, `llms.txt` |
| Titles | Home title repeats the tagline plus brand (47 chars; fine length, duplicate brand); descriptions are 36 to 90 chars, shorter than the usual 120 to 155 |
| Structured data, images | None; no logo, `Organization`, `SoftwareApplication`, `FAQPage`; no screenshots |
| Third-party requests | None in HTML (all scripts `/_next/static/`, CSP `'self'`) |

## 6. Is the brand findable

| Check | Result |
|---|---|
| Web search "Shoko MCP server stillshoko" (WebSearch, 2026-11-26) | Not found. Results: Shoko anime media server (shokoanime), unrelated MCP servers (Shiori, Odoo, Shinzo). No stillshoko result |
| Web search "stillshoko.com" | Not found. Results: shoko-shop.com (clothing), still.shop, unrelated |
| Name collision | "Shoko" is the established anime media manager (Shoko Server): a branded query is dominated by it (V from search results) |
| Official MCP Registry | `GET https://registry.modelcontextprotocol.io/v0.1/servers?search=stillshoko` and `?search=shoko` return `{"servers":[],"metadata":{"count":0}}` (V). Launch step 12 is confirmed: not listed |
| Other directories | `kb/launch/listings.md` rows 1 to 14 are all ❌ Not started (file states "Nothing here has been submitted"). Not independently checked in each directory (I). Prerequisite P5 (a public GitHub repo for several directories) is open: the repo is private |
| DNS TXT for registry (`v=MCPv1`) | Not checked by me (a `dig` is not an allowed GET). `/.well-known/mcp-registry-auth` is 404 |

## Gaps (ranked)

| # | Gap | Why it costs sign-ups or blinds measurement | Smallest fix | Who | Status |
|---|---|---|---|---|---|
| 1 | Not in any directory; not in the official MCP Registry | Zero discovery by agents and people; brand search finds nothing. Every other channel depends on a listing | Owner: add the `v=MCPv1` TXT to apex (append, do not replace), `mcp-publisher login dns`, `publish`. Then public repo and rows 2 to 6 of `listings.md` with one `?ref=` tag each | Owner only (DNS, CLI login, GitHub account); marketing agent prepares copy | ❌ Not started |
| 2 | No traffic or conversion measurement at all (visits, referrers, CTA clicks, form abandonment) | Cannot tell which post or listing worked, or where visitors drop | Decide a privacy-preserving, cookieless, first-party counter. Smallest: read Cloud Run request logs weekly; next: cookieless self-hosted or hosted analytics (needs privacy, subprocessor and CSP change) | Owner decides; implementer agent for code; marketing agent for the log digest | ❌ Not started |
| 3 | Agent has no read access to funnel data (DB, Stripe, logs) | Funnel numbers exist but only the owner can pull them; a marketing agent cannot self-serve | Owner runs the 5 queries weekly into a sheet, or provisions a read-only Postgres role and a Stripe restricted read key (decision on exposing emails first) | Owner only | ❌ Not started |
| 4 | Search Console not used (sitemap not submitted, no query data) and no Bing Webmaster | No impressions, queries or index coverage; slower indexing | Owner opens the existing verified Domain property, submits `sitemap.xml`, adds Bing import; grants the agent export access | Owner only | ❌ Not started |
| 5 | Sitemap has no `lastmod`; home has no markdown version and no markdown alternate link; `server.json` not served on the site | Weaker crawl scheduling and AI-agent retrieval of the home page | Add `lastmod` (content file date), `/index.md` rewrite, serve `server.json` | Implementer agent (code PR) | ❌ Not started |
| 6 | No structured data and one shared OG image | No rich results or entity signals; weak share cards | Add `SoftwareApplication` + `Organization` JSON-LD on home; per-page OG text | Implementer agent (code PR); marketing agent supplies the copy | ❌ Not started |
| 7 | Home title repeats tagline and brand; descriptions 36 to 90 chars; no CTA on docs and connect body | Weaker SERP snippets; readers of docs/connect have no in-page next step | Rewrite titles and descriptions; add a "Start free" line at the end of quickstart, connect, source docs | Marketing agent (content PR; titles/CTA in `content/` or page files) | ❌ Not started |
| 8 | Name collision with the anime "Shoko" and a brand with no own results | Branded searches land elsewhere | Use "Shoko MCP" and "stillshoko" consistently in titles, README, listings; ask for the registry/directory backlinks | Marketing agent (content) | ❌ Not started |
| 9 | `/sign-up` and `/sign-in` indexable; http redirects are 302; www http takes two hops | Thin pages in the index; minor crawl waste | `noindex` on auth pages; 301/308 for http and www hop | Implementer agent (code PR); redirects may be Cloud Run/DNS (owner) | ❌ Not started |
| 10 | Listing links to the MCP URL bypass the site so `ref` tags are lost | Cannot attribute directory sign-ups (`(none)`) | Ask "how did you find Shoko?" in first reply; link directories to `/?ref=<tag>` where allowed | Marketing agent | 🚧 Partly (rule written in `first-week.md`, not in use) |

NOT COMPLETE as a measurement setup: no analytics exists, only database counts reachable by the owner.

Method note: one stray `GET https://mcp.stillshoko.com/mcp` (405) occurred while checking llms.txt links; nothing else touched the MCP host beyond `/health` and the OAuth metadata.
