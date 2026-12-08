# First week

Seven days after the first listing goes in, with a $0 budget (the monthly cap stays `kb/spend.md`: about $18.60 idle against $20, `kb/spend.md` line 27). Nothing here costs money. Day 1 is the day the first submission is made, which is after the checklist's steps 1 to 11 (steps 5, 9 and 11 are still 🚧 in `kb/launch-checklist.md`: finish or consciously accept each first). Listings and prerequisites are in [listings.md](listings.md); text to paste is in [copy.md](copy.md).

One person runs this. Keep the time boxes: about two hours a day, plus two short triage passes.

## Day by day

| Day | Do | Done when |
|---|---|---|
| 1 | Run the checklist's "It worked when" checks for steps 3 and 4. Take the baseline numbers below (all zero except the owner's own accounts, which you exclude). Create the Gmail labels for `support@` (below). Send a test mail to `support@` and `hello@` from an outside account. Publish to the official registry (listings row 1). Submit to the Claude Connectors Directory (row 2). | The registry search returns `com.stillshoko/shoko`; the Anthropic portal shows a submission with a status |
| 2 | Submit to mcp.so (row 6); open the awesome-remote-mcp-servers pull request (row 5; it needs the Glama badge, so only after row 1 has been picked up, and the classic token, N-17). Smithery has no way to submit (row 3, superseded 2026-11-27). Create the public repository from prerequisite P5 if you want rows 6 and 9. First triage pass over sign-ups and mail. | Each submission has a confirmation or a URL you saved in the tracking sheet |
| 3 | Submit to Cursor (row 9). Read the Anthropic portal status. Sit down with the first real sign-ups' data (not their content): which libraries failed, why (`libraries.last_error`). Fix or document the top stall; fixes outside `kb/` follow the repository's pull request rules. | The top stall has a fix or a docs line |
| 4 | Decide on one Reddit post (row 12), only after reading the target subreddit's rules, and only if rows 1 and 2 are live. Post once, then stay in the thread. Answer questions in the communities in row 13 where Shoko actually fits. | One post, or a written decision not to post |
| 5 | Midweek review: run every query below, compare to Day 1, check spend in the three consoles. Reply to every open message. | The numbers are in the sheet; no message is older than one business day |
| 6 | Decide on Show HN (row 11). Go only if a no-signup way to try Shoko exists, and write the post yourself. Otherwise skip it and use the day for ChatGPT prep (row 10: the `/.well-known/openai-apps-challenge` route is missing today) or for the setup stall that hurt most. | A recorded yes or no with the reason |
| 7 | Weekly review. Compute activation (query 5). Apply `kb/research/go-to-market.md` 5.2: under 20% activation with 100 or more sign-ups means fix onboarding and stop promoting; fewer sign-ups than that means you have no signal yet, so say so and keep going. Write the changelog entry (`apps/web/app/(marketing)/_lib/changelog.ts`, needs a deploy). Plan week 2 from the three most common themes in the feedback log. | The review is in the sheet; week 2 has three items |

If a listing is rejected, record the reason and fix the cause before resubmitting. Do not resubmit unchanged.

## Numbers to watch, and where to read each one today

Production database: Neon project `damp-shape-40885855`, database `neondb`, role `neondb_owner` (`kb/infra.md`). Read it in the Neon console's SQL editor, or from a shell:

```sh
export DATABASE_URL="$(gcloud secrets versions access latest --secret database-url --project stillshoko)"
psql "$DATABASE_URL"
```

These queries are read-only. Never paste results that contain emails or library names into a public place. Exclude your own and test accounts: the production tests used `@resend.dev` addresses; add your own.

### 1. Sign-ups

Table `users`. A never-verified account is re-claimed in place by the next sign-up for its address (same row, same `created_at`; third security review R1), so unverified counts are a lower bound. Accounts made with Continue with Google are created verified and carry `signup_source` like the others (D26).

```sql
select date_trunc('day', created_at) as day,
       count(*) as accounts,
       count(*) filter (where email_verified) as verified
from users
where email not like '%@resend.dev'
group by 1 order by 1;
```

Sign-ups by source. Links you share carry `?ref=<tag>` (lower case, `[a-z0-9_-]`, at most 64 characters; `utm_source` is the fallback), for example `https://stillshoko.com/?ref=show-hn`. Use one tag per listing or post (`smithery`, `mcp-so`, `reddit-mcp`, ...) and record it in the tracking sheet. The marketing pages remember the tag in the browser tab (session storage, no cookie, nothing sent; true while analytics is off, as it is today. When PostHog goes live, D31 keeps `ref` and `utm_*` as the only query parts it sends, `apps/web/lib/analytics/pages.ts:90`), and the sign-up form stores it on `users.signup_source` (`kb/dev-guide.md`, "Activation and sign-up source"). First touch wins; a re-claiming sign-up replaces it. Listings that link straight to the MCP URL (the registry, the directories) never pass the website, so their sign-ups show as `(none)`; ask those people in the first reply ("how did you find Shoko?"). Migration `0010_activation` is deployed (production has migrations through 0023, applied in the deploy of `3d0d957` and `e3b7bdf`, PR #428; the checklist header's "through 0022" is its 2026-12-02 figure), so `signup_source` exists.

```sql
select coalesce(u.signup_source, '(none)') as source,
       count(*) as signups,
       count(*) filter (where u.email_verified) as verified,
       count(*) filter (where exists (
         select 1 from organization_states s
         join mcp_tool_days d on d.organization_id = s.organization_id
         where s.created_by_user_id = u.id)) as activated
from users u
where u.email not like '%@resend.dev'
group by 1 order by 2 desc;
```

### 2. Libraries added

Table `libraries`. A deleted library's row is removed, so this undercounts churn.

```sql
select source_type, status, count(*) as libraries,
       round(sum(stored_bytes) / 1e6, 1) as mb
from libraries
where deletion_requested_at is null
group by 1, 2 order by 1, 2;

select date_trunc('day', created_at) as day, count(*) from libraries group by 1 order by 1;
```

Also the failures: `select source_type, last_error, count(*) from libraries where status = 'error' group by 1, 2;`. This is the most useful list for finding stalls (D6 explains the `limit_reached` ones; the Voyage rate cap that once slowed first syncs was removed on 2026-11-23).

### 3. First sync finished (a library that is searchable)

Table `sync_runs`, one row per run. An organization's first success:

```sql
select r.organization_id, min(r.finished_at) as first_success
from sync_runs r
where r.status = 'succeeded'
group by 1 order by 2;
```

### 4. Agent connected

OAuth grants are in `oauth_consents` (one per user, client and organization since #99: a client allowed in two organizations has two rows; `approved_redirect_uris` holds the return addresses allowed, #145) and tokens in `oauth_access_tokens` (`resources` holds the MCP URL, `created_at` is when a token was issued). Headless agents use API keys, whose `last_used_at` is set on use.

```sql
select date_trunc('day', created_at) as day, count(distinct user_id) as users, count(distinct client_id) as clients
from oauth_access_tokens
where 'https://mcp.stillshoko.com/mcp' = any(resources)
group by 1 order by 1;

select count(*) filter (where last_used_at is not null) as keys_used, count(*) as keys
from agent_api_keys where revoked_at is null;
```

Access tokens live an hour, so a connected agent produces new rows over time; a user appearing here means an agent completed sign-in, not that it searched.

### 5. First successful agent search

Table `mcp_tool_days` (migration `0010_activation`, deployed): one row per organization, UTC day, tool and principal type (`user` for OAuth clients, `agent` for API keys), with the count of tool calls that did not return an error. Errors, rate-limited and denied calls are not counted. It holds no query text, pattern, path, result or principal id (the privacy and security pages promise this). Tools: `list_libraries`, `search`, `grep`, `glob`, `read`; a first `list_libraries` alone means connected, not searched.

Which organizations have searched, and when first:

```sql
select organization_id, min(first_call_at) as first_search, sum(calls) as calls
from mcp_tool_days
where tool <> 'list_libraries'
group by 1 order by 2;
```

Calls per day per tool (add `and principal_type = 'agent'` for API-key agents only):

```sql
select day, tool, sum(calls) as calls, count(distinct organization_id) as organizations
from mcp_tool_days
group by 1, 2 order by 1 desc, 2;
```

The count is written fire-and-forget after the call: a failed write logs `activity counter write failed` in the `mcp` service and the call is unaffected, so search for that line in Cloud Logging if the numbers look low. `audit_log` still records dashboard actions only.

Activation for the weekly review: the `activated` column of query 1 (the person created an organization that has had a successful tool call) divided by `verified`, for sign-ups in the last 7 days (add `and u.created_at > now() - interval '7 days'`). Target 35%, floor 20%.

### 6. Voyage spend

- Actual: the Voyage AI dashboard (the project of the key in the repo `.env`, `VOYAGEAI_PROJECT_ID`), Usage and Billing. `voyage-4-lite` is $0.02 per million tokens, about $7.70 per GB embedded (range $5.50 to $8.80, `kb/spend.md`), after a 200M-token free allowance. The account has a payment method since 2026-11-23 and the worker's rate cap is removed, so past the allowance every GB is charged to the card. Watch tokens used against the allowance daily.
- Estimate from the database (bytes ingested by finished syncs; includes re-syncs):

```sql
select date_trunc('day', finished_at) as day,
       round(sum(bytes_ingested) / 1e6, 1) as mb,
       round(sum(bytes_ingested) / 1e9 * 7.7, 2) as usd_estimate
from sync_runs where status = 'succeeded' group by 1 order by 1;
```

- The free-plan daily budget (global 200 MB a day, 150 MB per person; D6): table `counters`, keys `free-embed-bytes:<day>`, `free-embed-person:<day>:<owner>` and `free-embed-reserve:<day>`.

```sql
select key, count as bytes, window_start from counters where key like 'free-embed-%' order by window_start desc limit 20;
```

- Brake: if spend or the budget runs hot, lower `FREE_DAILY_EMBED_BYTES` in the worker's configuration (`infra/`, deploy with `infra/deploy.sh`); the worker refuses to start unless it exceeds 175 MB, so lowering it below that needs the reserve settings changed too.

### 7. turbopuffer spend

- The turbopuffer dashboard: plan and usage. The plan is Launch at $16 a month, confirmed by the owner on 2026-11-22 (`kb/spend.md`, owner action 2). Watch whether usage passes the minimum.
- Namespaces in use equals live libraries: `select count(*) from libraries where deletion_requested_at is null;`.

### 8. Everything else, once a day

- Google Cloud spend: Cloud console, Billing, Reports, project `stillshoko`. Expected about $0.79 a month (`kb/spend.md`). Three budget alerts exist: "Shoko monthly" $5 on project `stillshoko`, "$10 Monthly Budget Alert" on every project, and "GenAI" $100 (`kb/infra.md`, "Budgets"). None should fire.
- Neon storage: the free plan caps a branch at 1 GiB of logical size (`kb/infra.md`). Console, project `damp-shape-40885855`, Monitoring. The manifest stores paths and hashes, not text, but sign-ups and tokens grow too.
- Errors: `gcloud logging read 'resource.type="cloud_run_revision" AND severity>=WARNING' --project stillshoko --freshness 1d`. 4xx are expected; look for 5xx and `sync failed`.
- Support: count of open mails and the oldest age.

## Feedback: collect and answer

Collect. Everything goes to `support@stillshoko.com` (also printed on every page and as the error-message contact in the docs), a Google Workspace mailbox that reaches the owner (the owner says it exists; not tested by an agent, checklist step 10, so Day 1's test mail matters). Security reports go to `security@`, and are acknowledged the same day. Nothing else is needed: no form, no widget, no NPS (`kb/research/go-to-market.md` 3.4).

Label. Create these Gmail labels once: `shoko/setup` (could not connect or add a library), `shoko/bug`, `shoko/idea`, `shoko/question`, `shoko/security`, `shoko/waiting` (you replied, they owe an answer). Mark mail done by archiving it.

Triage routine, twice a day (start and end of the day), 20 minutes:

1. Open unlabelled mail. Label it. Security first, then setup, then bugs.
2. Reply to everything within one business day. State your time zone once on the contact line if you have not.
3. For "I signed up but cannot sign in": sign-in answers an account waiting for verification exactly as a wrong password, and the sign-in page then offers "Send it again", which emails a new verification link. A verification link signs in only in the browser that signed up; opened on another device or browser (a phone, a mail app's browser) it asks the person to choose a password, which verifies the address and signs in. Signing up again with the same address before verifying is also fine: it replaces the earlier sign-up, and links already in the inbox keep working. Since 2026-11-27 sign-in also offers Continue with Google (Gmail and Google Workspace addresses). A Google-only account has no password: it uses Continue with Google, or Settings, Account, "Email me a link to set a password" (or Forgot password?). Google refusals, removing a Google account and the limits are in `apps/web/content/docs/troubleshooting.md`.
4. For a setup problem, ask for: which client and version, what the agent printed, and the library's name. Look up the library's `status` and `last_error` yourself (query 2); never ask for tokens or keys, and tell them to revoke one if pasted.
5. For a bug, reproduce it or say you could not. If it is a docs error, fix the docs the same day.
6. Add one line per message to a plain sheet: date, label, source (how they found Shoko, or their `signup_source`), client, one-line theme, state. This is the only feedback log.
7. On Day 5 and Day 7, count themes. The top three drive the next week. Two mails about the same thing is a bug until proven otherwise.

Reply tone: short, plain, first person, no apology paragraphs, no exclamation marks. Say plainly what Shoko cannot do (per-page permissions, writes, SSO). Do not promise dates.

Do not email people who have not written to you, other than the verification and reset mail Shoko sends. The research's three onboarding emails were not built, and the privacy page should be reread before sending any new kind of mail. If you want the Day-7 question ("What did you want your agent to find?"), send it only as a reply to someone who already wrote.

Stop conditions: any report of one organization reading another's data, or a leaked token, takes priority over everything above. Follow `kb/security-review.md` and the rotation notes in `kb/infra.md`.
