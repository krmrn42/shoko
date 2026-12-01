# Search and site health: Google Search Console, Bing Webmaster Tools, Ahrefs, AI crawlers

Read on 2026-12-01 for issues #82 and #79 (N-03 in `kb/marketing/needs.md`). Every fact has its source URL; all were read on 2026-12-01 (vendor pages are fetched as full text and searched; where a page could not be read, the line says "not found" or "not verified"). Live checks are plain GETs of `stillshoko.com` from this machine, same day. Nothing was signed up for, verified, added to DNS or submitted.

## Answer in three lines

1. All three tools are free for a verified site, and the verified domain already exists for Google. Search Console is the one that matters (queries, indexing, email alerts to the owner); Bing and Ahrefs can both be added by import from Search Console, with no DNS change.
2. A non-human reader can use the Search Console API with a Google Cloud service account and no key file: the owner's gcloud login mints short-lived tokens for it (`iamcredentials.generateAccessToken`, scope `webmasters.readonly`). One part is not proven by Google's docs: that a service account can be added as a Restricted user (see 1.4). Ahrefs has no API or MCP on the free tier; the cheapest plan with API access is Lite at $129 a month, far above the D23 headroom.
3. Our live site blocks no AI crawler: `robots.txt` allows everyone, the markdown alternates and `llms.txt` answer 200, and no provider's docs say `llms.txt` is read.

## Recommendation

| Step | What | Cost | Who reads it |
|---|---|---|---|
| 1 | Search Console: submit `sitemap.xml` to the existing Domain property. Keep email on (owner gets alerts) | $0 | owner by email; agent via API (step 4) |
| 2 | Bing: import from Search Console (sites and sitemaps come with it) | $0 | owner in the UI; agent only if step 5 is chosen |
| 3 | Ahrefs Free: connect Search Console to verify; schedule Site Audit monthly | $0 | owner in the UI (no API on free) |
| 4 | A service account `search-reader` in the `stillshoko` GCP project, added to the property as Restricted, read through impersonation, no key | $0 (no price listed for the API, see 1.2) | marketer agent, weekly |
| 5 | Bing API key (one per user), only if the marketer should read Bing numbers; else a weekly look by the owner | $0 | marketer agent |
| 6 | AI-crawler counts from Cloud Run request logs (user agent), nothing new collected | $0 | marketer / `watch` |

Not recommended: BigQuery bulk export (storage and queries are free under 10 GiB and 1 TiB a month, but it needs a billing-enabled project and nothing at 26 pages needs it; 1.5); any Ahrefs paid plan (Lite $129 a month, over the cap); Ahrefs Web Analytics and Bot Analytics (they add a script or log forwarding to a third party, against the privacy page's "no analytics scripts"; section 5). If the service-account route fails the one unproven step, fall back to the owner's option (c) in #82: a weekly export of the Performance and Pages reports. D23: all of this adds $0 to the run rate.

## 1. Google Search Console

### 1.1 Alerts it sends by itself

| Question | Finding | Source |
|---|---|---|
| Who gets property messages | "Property messages are sent to all appropriate users for a property (for example, a warning about a new indexing issue)." Also kept in the message panel for a year | https://support.google.com/webmasters/answer/9388335 |
| Email on or off | "Email preferences are set at the user level, not the property level"; "Default is 'enabled'. If unchecked, no emails will be sent to you for any of your properties, though they will be available in the message panel" | https://support.google.com/webmasters/answer/140528 |
| Restricted users | "Restricted users receive only messages that specifically affect them." So the service account gets none of the property alerts; they go to the owner | https://support.google.com/webmasters/answer/7687615 |
| Manual actions | "If your site is affected by a manual action, we will notify you in the Manual actions report and in the Search Console message center." Review progress is "informed ... by email" | https://support.google.com/webmasters/answer/9044175 |
| Indexing issues | "You'll get an email when Google has confirmed your fix on all URLs, or conversely, if Google has found remaining instances of that issue" (validation emails). The message panel page names a new indexing issue as an example property message | https://support.google.com/webmasters/answer/7440203 |
| Core Web Vitals email | Not found in the CWV report page or the email-preferences page. Not verified |  https://support.google.com/webmasters/answer/9205520 |
| Messages through the API | The API offers Search Analytics, Sitemaps, Sites and URL Inspection only: "The Search Console API provides access to Search Analytics, Sitemaps, Sites, and URL Inspection services." So an agent cannot read alerts; the owner's inbox is the channel | https://developers.google.com/webmaster-tools/v1/api_reference_index |

### 1.2 The API: quotas, cost, scope

- Quotas: Search Analytics "per-site and per-user 1,200 queries per minute", "per-project 30,000,000 queries per day"; URL Inspection "per-site 2,000 QPD and 600 QPM" (https://developers.google.com/webmaster-tools/limits). A weekly read is a handful of calls.
- Cost: the limits page and the API pages give quotas and no price. No charge was found; "free" is an inference from that. The only billing in this area is BigQuery (1.5).
- Scope: `https://www.googleapis.com/auth/webmasters.readonly` is accepted by Search Analytics query, URL Inspection `index.inspect` and the Sitemaps list (each method's page, e.g. https://developers.google.com/webmaster-tools/v1/searchanalytics/query, https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect). Submitting a sitemap needs the wider `webmasters` scope, so the agent should not submit; the owner does.
- Domain property: pass `siteUrl` as `sc-domain:stillshoko.com` ("sc-domain:example.com" in the method pages).
- Search Analytics returns up to 25,000 rows a request ("Valid range is 1-25,000; Default is 1,000").

### 1.3 Who can be added

"Restricted user: Has simple view rights on most data." They can use Performance, Rich result status and "URL Inspection (fetch only)", and view Index Coverage (https://support.google.com/webmasters/answer/7687615). The API needs a "Google Account with the necessary Search Console permissions"; "you need read permissions on that property" (https://developers.google.com/webmaster-tools/v1/prereqs). A Restricted user can do everything the weekly read needs.

### 1.4 Service account without a key file

- Impersonation is documented: "the authenticated principal gets a token for the service account, then uses that token to authenticate as the service account"; it needs `iam.serviceAccounts.getAccessToken`, "in roles like the Service Account Token Creator role (`roles/iam.serviceAccountTokenCreator`)" (https://cloud.google.com/iam/docs/impersonating-service-accounts). The `iamcredentials` API is already enabled in our project (`kb/infra.md`, "APIs").
- The token call: `POST https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/<sa-email>:generateAccessToken` with `scope[]` "Required ... At least one value required" (https://cloud.google.com/iam/docs/reference/credentials/rest/v1/projects.serviceAccounts/generateAccessToken). The caller's own token comes from `gcloud auth print-access-token` (the owner's login on the owner's machine, where agents run). Nothing long-lived is created; tokens are short-lived. Google itself says keys "can become a security risk" and to "choose a more secure alternative ... whenever possible" (https://cloud.google.com/iam/docs/best-practices-for-managing-service-account-keys).
- Not tested here (no account may be created): the exact `curl` above against the Search Console API. `gcloud auth print-access-token` in the installed gcloud 575.0.0 shows no `--scopes` flag; use the REST call or a client library's impersonated credentials with `target_scopes`.
- Workload Identity Federation is for workloads outside Google Cloud with an identity provider (we use it for GitHub Actions, `kb/infra.md`); the marketer's agent has no OIDC identity, so it adds nothing here. Not verified for this use; stated as a judgement.
- The unproven step: Search Console's own help says only that users "must have a valid Google Account" and never mentions service accounts. Google's Indexing API prerequisites do tell you to "Add your service account as an owner" in Search Console (https://developers.google.com/search/apis/indexing-api/v3/prereqs), so a service-account email is accepted as a user there. That page says Owner, not Restricted. Whether the Restricted level works for a service account is not stated by Google; community reports exist and are not primary sources. The owner finds out in one minute when adding it (step 7 below). Fallback: add it as Full user, or use (c).
- A key file is possible if impersonation fails, but an organization policy may block it (`iam.disableServiceAccountKeyCreation` exists, https://cloud.google.com/resource-manager/docs/organization-policy/restricting-service-accounts). Do not create one.
- Residual risk to name: impersonation roots the agent's access in the owner's gcloud login, which agents on this machine can already use. Grant Token Creator on this one service account only, and give the account no GCP roles, so a stolen token can read Search Console and nothing else.

### 1.5 BigQuery bulk export: not worth it

"Data is subject to Google Cloud storage and query costs, but there is a free usage level"; "You must set up a Google Cloud project with billing and enable BigQuery" (https://support.google.com/webmasters/answer/12917675). Data "will be accumulated forever ... unless you set an expiration time"; the partition expiration must be "14 days or longer" (same page). BigQuery's free tier is "The first 10 GiB per month" of storage and "The first 1 TiB of query data processed per month" (https://cloud.google.com/bigquery/pricing). Cost at our size would be $0, but it adds a billing-enabled dataset, a retention setting and a schema that "will cause the export to fail" if changed, to read what the API already returns. Revisit when the API's row limits bind.

## 2. Bing Webmaster Tools

| Question | Finding | Source |
|---|---|---|
| Import from Search Console | "supports a feature that lets you verify your sites by importing them directly from Google Search Console. The imported sites will be automatically verified"; "you can connect your verified sites and sitemaps directly to Bing Webmaster Tools". "it might take up to 48 hours to get traffic data" | https://blogs.bing.com/webmaster/september-2019/Import-sites-from-Search-Console-to-Bing-Webmaster-Tools |
| Other verification | "Domain Connect, uploading an XML file, adding a meta tag, or updating your DNS records" | same page |
| Sitemap | Import brings sitemaps. Bing: "The lastmod field in your sitemap remains a key signal, helping Bing prioritize URLs for recrawling and reindexing" (our sitemap has none; #79) | https://blogs.bing.com/webmaster/july-2025/Keeping-Content-Discoverable-with-Sitemaps-in-AI-Powered-Search |
| API access | "Using OAuth 2.0 [Recommended]" or "Using API Key"; "Only one API key can be generated per user"; "the API key is generated for a user and not a site, so a user can use the same API key for all their verified sites"; "Do not give out your API key to any 3rd party". Deleting a key breaks every application on it | https://learn.microsoft.com/en-us/bingwebmaster/getting-access (the page says it needs sign-in for some views; the text read is the public copy) |
| What it can read | `GetQueryStats`, `GetPageStats`, `GetRankAndTrafficStats`, `GetCrawlStats`, `GetCrawlIssues`, `GetFeeds`, `GetUrlInfo`, `GetUrlSubmissionQuota` | https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi |
| Call shape | `curl "https://ssl.bing.com/webmaster/api.svc/json/GetUrlSubmissionQuota?siteUrl=...&apikey=API_KEY"`: the key travels in the URL | https://blogs.bing.com/webmaster/november-2019/Accessing-Bing-webmaster-tools-api-using-cURL |
| Read-only role or service account | Not found in current Bing docs (only 2011 posts mention read-only user levels). The API key is therefore a long-lived credential for the whole account, which the owner asked to avoid. Not verified whether it is limited to read | not found |
| AI reporting | "AI Performance in Bing Webmaster Tools ... shows how publisher content appears across Microsoft Copilot, AI-generated summaries in Bing, and select partner integrations" (public preview, 2026-02-10); Total Citations, cited pages, sample grounding queries | https://blogs.bing.com/webmaster/february-2026/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview |

IndexNow: an open protocol for telling search engines a URL changed. "Search engines adopting the IndexNow protocol agree that submitted URLs will be automatically shared with all other participating search engines" (https://www.indexnow.org/documentation). Endpoints listed: Bing, Naver, Seznam.cz, Yandex, Yep (https://www.indexnow.org/faq). It needs a key file hosted on our site ("hosting at least one text file within the host"), and a submission on each change. Google's stance: not found; neither Google's sitemap guide (https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) nor its ping-deprecation post (https://developers.google.com/search/blog/2023/06/sitemaps-lastmod-ping) mentions IndexNow. At 26 pages that rarely change, a sitemap with accurate `lastmod` (#79) is enough; IndexNow would need a key file route and a call in the deploy, so leave it.

Bing's role for AI assistants, only what primary sources say: OpenAI's ChatGPT Enterprise and Edu search page says "ChatGPT searches based on prompts and may share disassociated search queries with the Bing search engine to return web results" (https://help.openai.com/en/articles/10093903-chatgpt-search-for-enterprise-and-edu). OpenAI's consumer page says only that search "sometimes partners with other search providers" and does not name Bing (https://help.openai.com/en/articles/9237897-chatgpt-search). Microsoft's own AI surfaces (Copilot, Bing summaries) are measured by the AI Performance report above. Nothing found on Claude's or Perplexity's search backends; Perplexity documents its own crawler (3). So being indexed in Bing plausibly matters for ChatGPT Enterprise/Edu and Copilot, and the sources do not support more than that.

## 3. Ahrefs Webmaster Tools (now "Ahrefs Free")

Source for the table unless stated: https://ahrefs.com/webmaster-tools ("Ahrefs Webmaster Tools is now Ahrefs Free").

| Question | Finding |
|---|---|
| What is free | "free access to 3 Ahrefs tools": Web Analytics, Site Audit ("scans your website for 170+ common technical & on-page SEO issues"), Site Explorer ("which pages and keywords bring the most organic traffic, and who links to your website"). Only for verified sites; competitor sites need a paid plan |
| Limits | "Verified websites: Unlimited"; Site Audit "5K crawl credits/month per project"; Site Explorer "1K backlinks & keywords visible at once". Credits "are only used up when you crawl an HTML page with status code 200": our 26 sitemap URLs use about 26 credits a crawl |
| Verification | Four methods: "Google Search Console (recommended); DNS record; HTML file; HTML tag". With Search Console: "As long as your website is verified in your Google Search Console, it will be automatically verified in Ahrefs", the project added "in the same mode" as in Search Console (domain vs. host mismatch gives an error). DNS: a ".txt record" at "@" or blank; "can sometimes take" time to propagate; the record "must stay" (https://help.ahrefs.com/en/articles/3275938-verifying-ownership-of-your-project-or-website). The record's exact value is shown only in the Ahrefs project; not found elsewhere |
| Site Audit schedule | A Schedule tab sets "the day, ... the time and timezone" and "how often"; "If you don't wish site audit to run automatically, toggle 'Run scheduled Crawls' off" (https://help.ahrefs.com/en/articles/9082329-how-should-i-configure-my-site-audit-settings). The allowed frequencies and whether free projects get all of them are not stated on that page. Not verified |
| What Site Audit checks | Product page: "180+ SEO & AEO issues ... scores your site twice: SEO health score for SEO, AI Discoverability Score for AEO"; categories include "AI bot access", "Machine readability", "Core Web Vitals", "Structured Data" and "hreflang" (https://ahrefs.com/site-audit). The Issues collection lists redirect chains, broken redirects, 302 redirects, 404 pages and broken images (https://help.ahrefs.com/en/collections/1539899-issues, via search, not read in full). Whether it has a check for `llms.txt` is not found; the issue list itself was not fully read, so "not verified" |
| AI-crawler access | The product page lists "AI bot access" as a Site Audit category; the per-issue wording is not verified. Separately, Bot Analytics shows real AI-bot hits but needs a log integration ("Cloudflare Logpush or Worker, Vercel, Amazon CloudFront, or Fastly") and "is free during beta, available on all paid Ahrefs plans" (https://ahrefs.com/bot-analytics). We use none of those, and it is not free-tier |
| Email alerts | An "Email Alerts" tool exists in Ahrefs' tool list, but whether it works for Ahrefs Free is not stated on the pages read. Not verified |
| API / MCP on free | None. "Ahrefs API is available on eligible paid plans. On all other plans, you'll still have access to a limited set of free test queries" (https://docs.ahrefs.com/docs/api/reference/introduction). The MCP: "a hosted MCP server that allows users with a Lite plan or higher" (https://docs.ahrefs.com/docs/mcp/introduction). Same units for API, MCP and Connect: "Lite and higher subscription plans" (https://help.ahrefs.com/en/articles/6559232-about-api-v3) |
| Cheapest plan with API | Lite, $129 a month ("Pay annually, save up to 17%"; the page does not say which price is shown, so monthly billing is not verified): 100 rows a request, 200,000 units a month, "API and MCP access" (https://ahrefs.com/pricing, https://help.ahrefs.com/en/articles/6559232-about-api-v3). Minimum request cost 50 units. Far above the D23 headroom of about $2.40 |
| Crawler | Two bots: AhrefsBot (`Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)`, token `AhrefsBot`, "Obeys robots.txt: Yes", "Obeys crawl delay: Yes") and AhrefsSiteAudit (token `AhrefsSiteAudit`) (https://ahrefs.com/robot). Our `robots.txt` allows both. AhrefsBot is Ahrefs' index crawler and will visit anyway; the Site Audit bot visits only our own projects' scheduled crawls |

So Ahrefs is a monthly look for the owner (broken links, redirects, health score, backlinks), not a data feed for agents. If the owner wants numbers in the repo, he copies the Health Score into the marketing log.

## 4. Health for AI agents

### 4.1 Who crawls and how each is controlled

| Product | Agent (robots.txt token) | Purpose, per the vendor | robots.txt | Source |
|---|---|---|---|---|
| OpenAI | `OAI-SearchBot` | "used to surface websites in search results in ChatGPT's search features"; opted-out sites "will not be shown in ChatGPT search answers, though can still appear as navigational links" | Honoured | https://developers.openai.com/api/docs/bots.md |
| OpenAI | `GPTBot` | "crawl content that may be used in training"; "Disallowing GPTBot indicates a site's content should not be used in training" | Honoured | same |
| OpenAI | `ChatGPT-User` | user-initiated visits; "Because these actions are initiated by a user, robots.txt rules may not apply" | May be ignored | same |
| Anthropic | `ClaudeBot` | training collection | Honoured, `Crawl-delay` supported | https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler |
| Anthropic | `Claude-User` | "When individuals ask questions to Claude, it may access websites using a Claude-User agent"; disabling it "may reduce your site's visibility for user-directed web search" | Honoured per the page | same |
| Anthropic | `Claude-SearchBot` | search quality; disabling "may reduce your site's visibility and accuracy in user search results" | Honoured | same |
| Perplexity | `PerplexityBot` | "to surface and link websites in search results on Perplexity. It is not used to crawl content for AI foundation models" | Honoured | https://docs.perplexity.ai/guides/bots |
| Perplexity | `Perplexity-User` | user-requested fetches; "this fetcher generally ignores robots.txt rules" | Generally ignored | same |
| Google | `Google-Extended` (token only) | "doesn't have a separate HTTP request user agent string. Crawling is done with existing Google user agent strings; the robots.txt user-agent token is used in a control capacity" | Honoured | https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers |
| Google | `Google-Agent` | "used by agents hosted on Google infrastructure to navigate the web and perform actions upon user request" | See page; not read in detail | https://developers.google.com/crawling/docs/crawlers-fetchers/google-user-triggered-fetchers |
| Apple | `Applebot`, `Applebot-Extended` | Applebot powers Spotlight, Siri, Safari search; "Web publishers can opt-out from having their content used to train generative foundation models by disallowing Applebot-Extended" | Honoured | https://support.apple.com/en-us/119829 |

For Google's AI features, "There are no additional requirements to appear in AI Overviews or AI Mode, nor other special optimizations necessary"; a page "must be indexed and eligible to be shown in Google Search with a snippet" (https://developers.google.com/search/docs/appearance/ai-features). So Search Console index health is the AI Overviews health check.

Anthropic also states it began on 2026-10-30 recognising an IETF-draft "no AI training" preference signal and that a robots.txt rule naming ClaudeBot takes priority over it (same Anthropic page). We set neither.

### 4.2 `llms.txt`

- Google: "You don't need to create new machine readable files, AI text files, markup, or Markdown to appear in Google Search ... as Google Search itself doesn't use them"; "It's completely fine if you decide to create and maintain LLMS.txt files ... for other services" (https://developers.google.com/search/docs/fundamentals/ai-optimization-guide, read 2026-12-01).
- OpenAI, Anthropic, Perplexity, Apple: the crawler pages above do not mention `llms.txt`. Not found.
- Ahrefs' own study (a vendor of SEO tools, not a provider): "97% of llms.txt files receive zero requests"; "no major AI platform has ever committed to reading it"; of the fetches that did occur, "GPTBot is top and Claude-Code is second" (https://ahrefs.com/blog/llmstxt-study/). Secondary evidence; shows coding agents do fetch it.
- Conclusion: keep ours (cheap, and coding agents fetch it) but do not count on it for search visibility, and do not report it as a ranking input.

### 4.3 Our live site (plain GETs, 2026-12-01 23:50 UTC)

| Check | Result |
|---|---|
| `https://stillshoko.com/robots.txt` | 200 `text/plain`. `User-agent: *`, `Allow: /`, `Disallow: /app/`, `/api/`, `/consent`, `/md/`; `Sitemap: https://stillshoko.com/sitemap.xml`. No per-bot rule, so every crawler in 4.1 is allowed |
| Misleads? | No. `Disallow: /md/` is the internal rewrite target, not the public `.md` URLs, so it does not match `/docs/quickstart.md`. `/md/docs/quickstart` itself answers 200 and is disallowed, which is right (a duplicate of the real page). `mcp.stillshoko.com/robots.txt` is 404, which means no rules, and the MCP endpoint answers GET with 405 (normal for MCP) |
| `sitemap.xml` | 200 `application/xml`, 26 `<loc>` URLs (home, pricing, changelog, connect, 17 docs pages, 5 legal and trust pages). No `<lastmod>` (#79). It lists HTML pages only, not the `.md` alternates; fine, since the HTML pages carry `rel="alternate" type="text/markdown"` |
| Markdown alternate | `/docs/quickstart.md`: 200, `content-type: text/markdown; charset=utf-8`, `cache-control: public, max-age=300`. The HTML page has `<link rel="canonical" ...>` and `<link rel="alternate" type="text/markdown" href=".../docs/quickstart.md"/>`. No `X-Robots-Tag` header, no `<meta name="robots">` on `/sign-up` or the home page |
| `llms.txt` | 200 `text/plain`; every `.md` link in it answers 200 (checked all 24); the one non-`.md` link, the MCP endpoint, answers 405 to GET. Home has no markdown alternate (`/index.md` is 404, as #79 says) |
| Bot user agents | Plain GET `/` with the user agents `GPTBot`, `ClaudeBot`, `PerplexityBot`, `Googlebot`, `bingbot`: all 200. The app does not filter by user agent. Whether Google's front end treats real crawler IPs differently is not testable from here and no WAF is configured in `kb/infra.md` as far as read |
| Redirects | From #79's triage (2026-11-27), not re-run here: plain http answers 302, www answers 302 then 308 to the apex |

Nothing blocks or misleads these crawlers. The things that cost a little: no `lastmod`, no markdown alternate on the home page, and user-triggered fetchers (`ChatGPT-User`, `Perplexity-User`) that ignore robots.txt anyway.

### 4.4 Counting AI-crawler hits from Cloud Run logs, nothing new collected

The apps log "one JSON line per request (`httpRequest` with method, path without query, status, latency, user agent)" and Cloud Run's own request log has the same fields (`kb/infra.md`, line 330). Pages written by `web` leave no line of their own, so the Cloud Run request log (`run.googleapis.com/requests`) is the source. A weekly count by token, read with the owner's gcloud login, for example:

```
gcloud logging read 'resource.type="cloud_run_revision" AND logName:"run.googleapis.com%2Frequests" AND httpRequest.userAgent:("GPTBot" OR "OAI-SearchBot" OR "ChatGPT-User" OR "ClaudeBot" OR "Claude-User" OR "Claude-SearchBot" OR "PerplexityBot" OR "Perplexity-User" OR "Applebot" OR "Googlebot" OR "bingbot" OR "AhrefsBot")' --freshness=7d --format='value(httpRequest.userAgent,httpRequest.requestUrl,httpRequest.status)'
```

Not run here (this is a production read for `release` or `watch`); the filter shape follows the log fields in `kb/infra.md`. Limits: the user-agent string can be spoofed, vendors publish IP lists to verify (OpenAI `searchbot.json`, `gptbot.json`, `chatgpt-user.json`; Perplexity `perplexitybot.json`; Anthropic a published list; Apple reverse DNS `*.applebot.apple.com`), and the default log bucket's retention applies (the owner let the bucket's retention expire old entries, `kb/infra.md`; the exact number of days was not read). Googlebot has no `Google-Extended` agent string, so it cannot be counted separately.

## 5. Privacy-policy impact

| Tool | Visitor data? | Source |
|---|---|---|
| Search Console | Reports on Google Search results: "click and impression data for your site in Google Search results". Data comes from Google Search, not from scripts on our pages. Verification by the existing DNS record adds nothing to our pages | https://support.google.com/webmasters/answer/7576553 |
| Bing Webmaster Tools | Import "will not allow Bing any access to the analytical data stored in your Search Console" (a third-party summary, create.net; not Bing's own words). Bing's own page says the import gives access to the list of verified sites and sitemaps. Verified by import, no page change | https://blogs.bing.com/webmaster/september-2019/Import-sites-from-Search-Console-to-Bing-Webmaster-Tools |
| Ahrefs Free: Site Audit, Site Explorer | Crawl public pages only (AhrefsSiteAudit, AhrefsBot). No visitor data | https://ahrefs.com/robot |
| Ahrefs Web Analytics | Would be a script on our pages ("Lightweight and easy to install"; "no cookies by default, no personal data collected"). Do not use it: our privacy page says "No advertising, and no analytics scripts. The public pages of this site make no requests to third parties" (https://stillshoko.com/privacy.md). Using it would also need a CSP change (`script-src` is `'self'` plus a nonce) |
| Ahrefs Bot Analytics | Needs a log feed to Ahrefs from a CDN; paid; we have no such CDN. Do not use |
| Ahrefs via Search Console import | Ahrefs asks you to "allow access to your search console data" to verify; that is the owner's Search Console data, not visitor data of ours. Which Google scope it requests was not read. If the owner prefers, use the DNS method instead |

Result: no visitor data, so `/privacy` needs no change if the owner uses only Search Console, Bing, and Ahrefs Site Audit and Site Explorer, and verifies by import or DNS. The tools are not subprocessors of our users' data (they hold our site's search data, not customers' source content); whether to list them on `/subprocessors` is for the `shoko-docs` and legal review, not decided here. Not verified: the vendors' own privacy policies on their analytics of the owner's account, which were not read.

## Owner steps (about 15 minutes)

Order matters. Signed in as the Google account that owns the `stillshoko.com` Domain property (the one the `google-site-verification` TXT belongs to; two such values are on the apex today).

1. Search Console, open the `stillshoko.com` Domain property, Sitemaps, "Add a new sitemap": `sitemap.xml`, Submit. Status should show Success and a discovered-pages count. Settings, Users and permissions: check you are Owner.
2. Search Console, avatar, User settings, Email preferences: "Enable notification by email" on (it is on by default).
3. Bing Webmaster Tools, sign in (Microsoft, Google or Facebook ID), My Sites, Import, sign in to Google Search Console, Allow, select `stillshoko.com`, Import. Then Sitemaps: check `https://stillshoko.com/sitemap.xml` was imported; if not, Submit sitemap with that URL. Data takes up to 48 hours.
4. Ahrefs, sign up for Ahrefs Free, add the project `stillshoko.com` in the same mode as Search Console (the domain), verify with "Google Search Console" (no DNS change). Settings of Site Audit: Schedule, set monthly or the lowest frequency offered, URL sources: Auto-detected sitemaps on. Run one crawl and note the Health Score. If you want DNS instead: choose "DNS record" in the Ahrefs project, copy the exact record it shows, and in Route 53 add it as a new line in the existing apex TXT record set (never replace the set; the apex already carries Workspace SPF and two `google-site-verification` values, `kb/owner-actions.md`). Value format for the Google method, for reference: `"google-site-verification=<token>"`; Ahrefs' format is shown only in its project, not found in public docs.
5. Comment `done` on #82 with what you saw (Search Console sitemap status, Bing import status, Ahrefs Health Score).
6. Decide on #82's question, now narrowed: (b) a service account with no key (steps 7 to 9), or (c) weekly export. And for Bing: an API key (step 10) or look at it yourself.
7. Only if (b): in the `stillshoko` GCP project, create a service account `search-reader` with no roles (console, IAM, Service accounts; do not create a key). Enable the Search Console API (`searchconsole.googleapis.com`) on the project.
8. Grant the gcloud identity agents use on this machine (yours) `roles/iam.serviceAccountTokenCreator` on `search-reader` only.
9. Search Console, Settings, Users and permissions, Add user: the `search-reader` email, permission Restricted. If Search Console refuses the address or the later read returns 403, add it as Full user once, and tell the agent which worked. Then the agent can run the token call in 1.4 and read Search Analytics, URL Inspection and Sitemaps. Keep step 9's result in the #82 comment; the first read is its proof.
10. Only for Bing numbers: Bing Webmaster Tools, Settings, API Access, accept terms, "Generate API Key". Put it in `.env.marketing` as `BING_WEBMASTER_API_KEY` (file path, never in chat or the repo). It is per user, covers every site on the account, and "Do not give out your API key"; if it leaks, delete it and generate a new one.

## Open questions

- Does Search Console accept a service account as a Restricted user, and does the API return data to it? Google's docs do not say (1.4). Settled by owner step 9.
- Does Ahrefs Free send email alerts, and which Site Audit frequencies does it offer? Not stated on the pages read.
- Does Ahrefs Site Audit have an explicit `llms.txt` or AI-crawler check? The product page lists an "AI bot access" category; the issue list was not read in full.
- Google's stance on IndexNow: not found in Google's docs. Bing and the four other engines are listed by IndexNow.
- Bing's API: whether the key can write (submit URLs) and cannot be scoped to read-only; no Bing service-account or read-only-key option found.
- Does Core Web Vitals send its own email? Not found.
- The retention of the Cloud Run request log in days (needed to know how far back a crawler count can reach).
- Ahrefs's Lite price: $129 is shown next to "Pay annually, save up to 17%"; monthly billing not verified.
