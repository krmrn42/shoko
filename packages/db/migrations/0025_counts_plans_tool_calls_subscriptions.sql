-- Issue #487 (D34): three more views in `counts`, for the deploy checks of #376 and of
-- billing. Only views and grants: nothing in public changes, and no data. Like 0023's, every
-- column is a number, a boolean or a date (packages/db/src/counts.ts, `ALLOWED_TYPES`), a
-- plan or a state is a column name, never a value, and a count of organizations in a class
-- is shown as it is (D34). None of them shows a value computed from organizations' own data.
--
-- #376: each plan's daily number N (null: no daily limit) and its paced rate per minute, as
-- `plan_limits` holds them (0024), and how many rows it has. A plan without its row reads as
-- null in both columns; `plans` tells that apart from an N that is unset.
CREATE VIEW "counts"."plan_limits" AS
SELECT (SELECT count(*) FROM public.plan_limits)::bigint AS plans,
       (SELECT daily_operations FROM public.plan_limits WHERE plan = 'free') AS free_daily_operations,
       (SELECT paced_operations_per_minute FROM public.plan_limits WHERE plan = 'free') AS free_paced_operations_per_minute,
       (SELECT daily_operations FROM public.plan_limits WHERE plan = 'paid') AS paid_daily_operations,
       (SELECT paced_operations_per_minute FROM public.plan_limits WHERE plan = 'paid') AS paid_paced_operations_per_minute;
--> statement-breakpoint
-- #376: whether mcp writes the tool-call counter. The number of organizations with a counter
-- for today, UTC (keys `tool-calls:<YYYY-MM-DD>:<organization>`,
-- packages/mcp-tools/src/throughput.ts), and the day it counted. A key holds one organization
-- and one day, so each key is one organization.
CREATE VIEW "counts"."tool_calls" AS
SELECT d.day,
       (SELECT count(*) FROM public.counters
         WHERE key LIKE 'tool-calls:' || to_char(d.day, 'YYYY-MM-DD') || ':%')::bigint AS organizations
  FROM (SELECT (now() AT TIME ZONE 'UTC')::date AS day) d;
--> statement-breakpoint
-- #379: `subscriptions` rows (at most one per organization) for each pair of `plan` and
-- `subscription_state` in today's enums, and all of them. A plan or state added later is
-- counted in `subscriptions` and in no pair, until a new view gives it its column.
CREATE VIEW "counts"."subscriptions" AS
SELECT count(*)::bigint AS subscriptions,
       count(*) FILTER (WHERE plan = 'free' AND state = 'active')::bigint AS free_active,
       count(*) FILTER (WHERE plan = 'free' AND state = 'past_due')::bigint AS free_past_due,
       count(*) FILTER (WHERE plan = 'free' AND state = 'canceled')::bigint AS free_canceled,
       count(*) FILTER (WHERE plan = 'free' AND state = 'incomplete')::bigint AS free_incomplete,
       count(*) FILTER (WHERE plan = 'paid' AND state = 'active')::bigint AS paid_active,
       count(*) FILTER (WHERE plan = 'paid' AND state = 'past_due')::bigint AS paid_past_due,
       count(*) FILTER (WHERE plan = 'paid' AND state = 'canceled')::bigint AS paid_canceled,
       count(*) FILTER (WHERE plan = 'paid' AND state = 'incomplete')::bigint AS paid_incomplete
  FROM public.subscriptions;
--> statement-breakpoint
-- 0023's grant covered the views that existed then; these are granted by name.
GRANT SELECT ON "counts"."plan_limits", "counts"."tool_calls", "counts"."subscriptions" TO counts_reader;
