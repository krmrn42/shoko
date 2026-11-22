# First week

Seven days after the first listing goes in, with a $0 budget (the monthly cap stays `kb/spend.md`: about $18 idle against $20). Nothing here costs money. Day 1 is the day the first submission is made, which is after checklist steps 1 to 11. Listings and prerequisites are in [listings.md](listings.md); text to paste is in [copy.md](copy.md).

One person runs this. Keep the time boxes: about two hours a day, plus two short triage passes.

## Day by day

| Day | Do | Done when |
|---|---|---|
| 1 | Run the checklist's "It worked when" checks for steps 3 and 4. Take the baseline numbers below (all zero except the owner's own accounts, which you exclude). Create the Gmail labels for `support@` (below). Send a test mail to `support@` and `hello@` from an outside account. Publish to the official registry (listings row 1). Submit to the Claude Connectors Directory (row 2). | The registry search returns `com.stillshoko/shoko`; the Anthropic portal shows a submission with a status |
| 2 | Submit to Smithery (row 3) and mcp.so (row 6); open the awesome-remote-mcp-servers pull request (row 5). Create the public repository from prerequisite P5 if you want rows 4, 6 and 9. First triage pass over sign-ups and mail. | Each submission has a confirmation or a URL you saved in the tracking sheet |
| 3 | Submit to Cursor (row 9). Read the Anthropic portal status. Sit down with the first real sign-ups' data (not their content): which libraries failed, why (`libraries.last_error`). Fix or document the top stall; fixes outside `kb/` follow the repository's pull request rules. | The top stall has a fix or a docs line |
| 4 | Decide on one Reddit post (row 12), only after reading the target subreddit's rules, and only if rows 1 and 2 are live. Post once, then stay in the thread. Answer questions in the communities in row 13 where Shoko actually fits. | One post, or a written decision not to post |
| 5 | Midweek review: run every query below, compare to Day 1, check spend in the three consoles. Reply to every open message. | The numbers are in the sheet; no message is older than one business day |
| 6 | Decide on Show HN (row 11). Go only if a no-signup way to try Shoko exists, and write the post yourself. Otherwise skip it and use the day for ChatGPT prep (row 10: the `/.well-known/openai-apps-challenge` route is missing today) or for the setup stall that hurt most. | A recorded yes or no with the reason |
| 7 | Weekly review. Compute activation (below). Apply `kb/research/go-to-market.md` 5.2: under 20% activation with 100 or more sign-ups means fix onboarding and stop promoting; fewer sign-ups than that means you have no signal yet, so say so and keep going. Write the changelog entry (`apps/web/app/(marketing)/_lib/changelog.ts`, needs a deploy). Plan week 2 from the three most common themes in the feedback log. | The review is in the sheet; week 2 has three items |

If a listing is rejected, record the reason and fix the cause before resubmitting. Do not resubmit unchanged.

## Numbers to watch, and where to read each one today

Production database: Neon project `damp-shape-40885855`, database `neondb`, role `neondb_owner` (`kb/infra.md`). Read it in the Neon console's SQL editor, or from a shell:

```sh
export DATABASE_URL="$(gcloud secrets versions access latest --secret database-url --project stillshoko)"
psql "$DATABASE_URL"
```

These queries are read-only. Never paste results that contain emails or library names into a public place. Exclude your own and test accounts: the production tests used `@resend.dev` addresses; add your own.

### 1. Sign-ups

Table `users`. A never-verified account is replaced by the next sign-up for its address, so unverified counts are a lower bound.

```sql
select date_trunc('day', created_at) as day,
       count(*) as accounts,
       count(*) filter (where email_verified) as verified
from users
where email not like '%@resend.dev'
group by 1 order by 1;
```

No source attribution exists: the site has no analytics and sets no cookies (the privacy page says so), and no `ref=` capture was built. The only sources you can name are the ones people tell you. Ask in the first reply ("how did you find Shoko?").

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

Also the failures: `select source_type, last_error, count(*) from libraries where status = 'error' group by 1, 2;`. This is the most useful list for finding stalls (D6 and `kb/owner-actions.md` action 11 explain the known ones).

### 3. First sync finished (a library that is searchable)

Table `sync_runs`, one row per run. An organization's first success:

```sql
select r.organization_id, min(r.finished_at) as first_success
from sync_runs r
where r.status = 'succeeded'
group by 1 order by 2;
```

### 4. Agent connected

OAuth grants are in `oauth_consents` (one per user and client) and tokens in `oauth_access_tokens` (`resources` holds the MCP URL, `created_at` is when a token was issued). Headless agents use API keys, whose `last_used_at` is set on use.

```sql
select date_trunc('day', created_at) as day, count(distinct user_id) as users, count(distinct client_id) as clients
from oauth_access_tokens
where 'https://mcp.stillshoko.com/mcp' = any(resources)
group by 1 order by 1;

select count(*) filter (where last_used_at is not null) as keys_used, count(*) as keys
from agent_api_keys where revoked_at is null;
```

Access tokens live an hour, so a connected agent produces new rows over time; a user appearing here means an agent completed sign-in, not that it searched.

### 5. First successful agent search: not recorded today

This is the activation metric in `kb/research/go-to-market.md` 3.1 and it cannot be read from the database. MCP tool calls are not audited: the `audit_log` schema mentions an `mcp.search` action, but nothing writes it (checked in `apps/` and `packages/`). The MCP service logs one line per request, without tool names or arguments (no query text, by design).

The closest signals, in order of strength:

1. Request lines in Cloud Logging from the `mcp` service. Clients on the 2026-07-28 protocol send an `mcp-method` header that the service logs as `mcpMethod`, so `tools/call` is visible for them. Check one real log line first to confirm the field names, then:

```sh
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="mcp"
  AND httpRequest.requestMethod="POST" AND httpRequest.requestUrl="/mcp" AND httpRequest.status=200' \
  --project stillshoko --freshness 1d --limit 200 --format 'value(timestamp,httpRequest.userAgent)'
```

2. A user in query 4 plus a ready library in query 3 in the same organization: connected and able to search.
3. Ask. In the first reply, ask what the agent found.

Follow-up worth doing after launch (code, not done here): write an `mcp.tool` audit row per call with the tool name and no arguments, so activation and per-client use can be read with SQL. It must never store query text.

Activation for the weekly review, by hand: sign-ups who have a ready library (query 3) and a connected agent (query 4), divided by verified sign-ups, within 7 days. Target 35%, floor 20%.

### 6. Voyage spend

- Actual: the Voyage AI dashboard (the project of the key in the repo `.env`, `VOYAGEAI_PROJECT_ID`), Usage and Billing. `voyage-4-lite` is about $5.50 per GB embedded, and `kb/spend.md` records a 200M-token free allowance. Watch tokens used against that allowance daily. I could not check what Voyage does when a card-less account passes it; look at the dashboard before it can.
- Estimate from the database (bytes ingested by finished syncs; includes re-syncs):

```sql
select date_trunc('day', finished_at) as day,
       round(sum(bytes_ingested) / 1e6, 1) as mb,
       round(sum(bytes_ingested) / 1e9 * 5.5, 2) as usd_estimate
from sync_runs where status = 'succeeded' group by 1 order by 1;
```

- The free-plan daily budget (global 200 MB a day, 150 MB per person; D6): table `counters`, keys `free-embed-bytes:<day>`, `free-embed-person:<day>:<owner>` and `free-embed-reserve:<day>`.

```sql
select key, count as bytes, window_start from counters where key like 'free-embed-%' order by window_start desc limit 20;
```

- Brake: if spend or the budget runs hot, lower `FREE_DAILY_EMBED_BYTES` in the worker's configuration (`infra/`, deploy with `infra/deploy.sh`); the worker refuses to start unless it exceeds 175 MB, so lowering it below that needs the reserve settings changed too.

### 7. turbopuffer spend

- The turbopuffer dashboard: plan and usage. Owner action 2 is still open: confirm the plan is Launch at the $16 monthly minimum (`kb/spend.md`). Watch whether usage passes the minimum.
- Namespaces in use equals live libraries: `select count(*) from libraries where deletion_requested_at is null;`.

### 8. Everything else, once a day

- Google Cloud spend: Cloud console, Billing, Reports, project `stillshoko`. The $5 monthly budget alert should stay quiet (expected about $0.25).
- Neon storage: the free plan caps a branch at 1 GiB of logical size (`kb/infra.md`). Console, project `damp-shape-40885855`, Monitoring. The manifest stores paths and hashes, not text, but sign-ups and tokens grow too.
- Errors: `gcloud logging read 'resource.type="cloud_run_revision" AND severity>=WARNING' --project stillshoko --freshness 1d`. 4xx are expected; look for 5xx and `sync failed`.
- Support: count of open mails and the oldest age.

## Feedback: collect and answer

Collect. Everything goes to `support@stillshoko.com` (also printed on every page and as the error-message contact in the docs), a Google Workspace mailbox that reaches the owner (checklist step 10). Security reports go to `security@`, and are acknowledged the same day. Nothing else is needed: no form, no widget, no NPS (`kb/research/go-to-market.md` 3.4).

Label. Create these Gmail labels once: `shoko/setup` (could not connect or add a library), `shoko/bug`, `shoko/idea`, `shoko/question`, `shoko/security`, `shoko/waiting` (you replied, they owe an answer). Mark mail done by archiving it.

Triage routine, twice a day (start and end of the day), 20 minutes:

1. Open unlabelled mail. Label it. Security first, then setup, then bugs.
2. Reply to everything within one business day. State your time zone once on the contact line if you have not.
3. For a setup problem, ask for: which client and version, what the agent printed, and the library's name. Look up the library's `status` and `last_error` yourself (query 2); never ask for tokens or keys, and tell them to revoke one if pasted.
4. For a bug, reproduce it or say you could not. If it is a docs error, fix the docs the same day.
5. Add one line per message to a plain sheet: date, label, source (how they found Shoko), client, one-line theme, state. This is the only feedback log.
6. On Day 5 and Day 7, count themes. The top three drive the next week. Two mails about the same thing is a bug until proven otherwise.

Reply tone: short, plain, first person, no apology paragraphs, no exclamation marks. Say plainly what Shoko cannot do (per-page permissions, writes, SSO). Do not promise dates.

Do not email people who have not written to you, other than the verification and reset mail Shoko sends. The research's three onboarding emails were not built, and the privacy page should be reread before sending any new kind of mail. If you want the Day-7 question ("What did you want your agent to find?"), send it only as a reply to someone who already wrote.

Stop conditions: any report of one organization reading another's data, or a leaked token, takes priority over everything above. Follow `kb/security-review.md` and the rotation notes in `kb/infra.md`.
