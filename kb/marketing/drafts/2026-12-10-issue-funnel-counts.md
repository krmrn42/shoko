Filed by: marketer, https://github.com/krmrn42/shoko/blob/main/kb/marketing/plan.md (daily run 2026-12-10, plan "Next up" 8, backlog M-022)

## Problem

The funnel has never been measured: visitor, sign-up, library added, agent connected, paying organization. Every funnel cell of `kb/marketing/metrics.md` says "not measured". The marketer has no production credentials, and should not.

The `counts` job is live since 2026-12-09 (#486; PRs #487/#496, #493; record #508). `release` and `watch` run it (D34, `kb/decisions.md:262`). Its nine views (`packages/db/migrations/0023_counts_reader.sql`, `0025_counts_plans_tool_calls_subscriptions.sql`) do not answer the funnel: no verified sign-ups, no organizations with a Ready library, no organizations with an agent connected; `subscriptions.paid_active` exists but counts the owner's and test organizations. PostHog (#78, #262) waits on a 30-day notice and the owner, and gives events, not rows.

## Proposal

One new view in the `counts` schema, by migration, following D34. Each column is a count, given twice: cumulative, and the last 7 UTC days.

1. Verified sign-ups (`users.email_verified`; last 7 days by `users.created_at`, `packages/db/src/schema/auth.ts:22`).
2. Organizations with at least one library Ready without error (`libraries.status = 'ready'`, `last_error` null, not being deleted).
3. Organizations with an agent connected: at least one `mcp_tool_days` row for a tool other than `list_libraries` (cumulative; and with a call day in the last 7).
4. Paying organizations: `subscriptions` with `plan = 'paid'` and `state = 'active'`.
5. All four exclude the owner's organizations, the smoke and test accounts (`@resend.dev` throwaways; the standing smoke account and its organization, `kb/infra.md`, near line 556) and organizations they created. The exclusion lives in the view definition, without writing a personal address into the repository (how is question 2).

`watch` runs the job on its weekly check (`.claude/agents/watch.md:16` already allows it) and reports the line; the marketer copies the numbers into `kb/marketing/metrics.md`.

## Small counts under D34

D34: "A value about organizations is an aggregate, null while fewer than 5 organizations contribute." Production had 4 organizations on 2026-12-07 (#411). So columns 2 to 4 will read null, meaning "fewer than 5", until five organizations reach each step; `subscriptions.paid_active` already behaves so (`0025_...sql:60`). That is still worth building: it costs a migration, and the columns turn into numbers as soon as the funnel fills. This issue does not ask to change D34. Whether a verified sign-up count is "a value about organizations" is for the implementer and `reviewer` to read.

## Acceptance criteria

- [ ] A new migration adds the view to `counts` and grants `SELECT` on it to `counts_reader` by name, as 0025 does.
- [ ] Every new column's type is in `ALLOWED_TYPES` (`packages/db/src/counts.ts:22`); `packages/db/test/counts.test.ts` passes with the view, each new column classified.
- [ ] A fixture test shows the owner's, the `@resend.dev` and the smoke organizations are not counted, and are counted when the exclusion is removed from the fixture.
- [ ] A fixture test covers: an unverified user, a verified user, a library in `error`, a library Ready, an organization whose only tool call is `list_libraries`, an active paid subscription.
- [ ] A fixture test shows an organization column null with 4 organizations and a number with 5.
- [ ] `kb/infra.md`, "Read production counts", has one row per new column: the question it answers.
- [ ] After the deploy, `release` runs the job once and records the line.

## What it does not do

- It does not count visitors, page views, sources or referrers; only PostHog or Search Console can (#78, #262, #263 stay).
- It gives no per-user, per-organization or per-library row, and no credential or run access to the marketer (D34).
- It does not count sign-ups by `signup_source` (a text value). Ask separately if wanted.
- It does not change D34.

## Cost

No new infrastructure as far as the marketer can tell: the job and its role exist (`infra/counts.tf`), and a view is a migration with no data change, like #487. Not measured: the job's run cost; the PR should state the run rate is unchanged.

## Open questions for triage

1. Where the weekly numbers are kept: (a) funnel columns in `kb/reliability.md` "Weekly numbers" (changes `watch`'s brief; the file is over its size rule); (b) `watch` puts them in its weekly report or a comment, the marketer copies them into `metrics.md`; (c) the marketer runs the job (needs a change to D34). The marketer prefers (b).
2. How to exclude owner and test organizations without a personal address in a migration: a domain rule in the view, a flag column on `organization_states` (schema change), or counting them and subtracting the known test organizations.
3. Whether #78 should then be cut to visits and sources only.

Facts above were read on `main` at `0e174ab`; the table and column names come from `packages/db/src/schema/` and are for the implementer to confirm.
