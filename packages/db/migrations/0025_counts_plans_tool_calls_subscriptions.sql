-- Issue #487 (D34): three more views in `counts`, for the deploy checks of #376 and of
-- billing. Only views and grants: nothing in public changes, and no data. Like 0023's, every
-- column is a number, a boolean or a date (packages/db/src/counts.ts, `ALLOWED_TYPES`), and a
-- plan or a state is a column name, never a value. D34, as 0023 applies it: the size of a
-- group of organizations is shown as it is (`tool_calls.organizations`, and
-- `subscriptions`, `free_total` and `paid_total`); a count that splits a group by the
-- organizations' own state (`subscriptions`' pairs) is null while the group it splits has
-- fewer than 5, so no row describes one customer.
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
-- #379: `subscriptions` rows (an organization has one only once it touched billing, by
-- Upgrade, a spend limit or Stripe's webhook; at most one each): all of them, those on each
-- plan (`free_total`, `paid_total`: groups, shown as they are; `paid_total` is
-- `indexing.paid_organizations`), and those of each pair of `plan` and `subscription_state`
-- in today's enums. A pair splits its plan's group by each organization's own billing state
-- (a failed card, a cancellation), so a `free_` pair is null while `free_total` is under 5,
-- and a `paid_` pair while `paid_total` is under 5. A plan or state added later is counted in
-- `subscriptions` and in no other column, until a new view gives it its columns.
CREATE VIEW "counts"."subscriptions" AS
WITH s AS (
  SELECT count(*) AS n,
         count(*) FILTER (WHERE plan = 'free') AS free,
         count(*) FILTER (WHERE plan = 'paid') AS paid,
         count(*) FILTER (WHERE plan = 'free' AND state = 'active') AS free_active,
         count(*) FILTER (WHERE plan = 'free' AND state = 'past_due') AS free_past_due,
         count(*) FILTER (WHERE plan = 'free' AND state = 'canceled') AS free_canceled,
         count(*) FILTER (WHERE plan = 'free' AND state = 'incomplete') AS free_incomplete,
         count(*) FILTER (WHERE plan = 'paid' AND state = 'active') AS paid_active,
         count(*) FILTER (WHERE plan = 'paid' AND state = 'past_due') AS paid_past_due,
         count(*) FILTER (WHERE plan = 'paid' AND state = 'canceled') AS paid_canceled,
         count(*) FILTER (WHERE plan = 'paid' AND state = 'incomplete') AS paid_incomplete
    FROM public.subscriptions
)
SELECT s.n::bigint AS subscriptions,
       s.free::bigint AS free_total,
       s.paid::bigint AS paid_total,
       CASE WHEN s.free >= 5 THEN s.free_active END::bigint AS free_active,
       CASE WHEN s.free >= 5 THEN s.free_past_due END::bigint AS free_past_due,
       CASE WHEN s.free >= 5 THEN s.free_canceled END::bigint AS free_canceled,
       CASE WHEN s.free >= 5 THEN s.free_incomplete END::bigint AS free_incomplete,
       CASE WHEN s.paid >= 5 THEN s.paid_active END::bigint AS paid_active,
       CASE WHEN s.paid >= 5 THEN s.paid_past_due END::bigint AS paid_past_due,
       CASE WHEN s.paid >= 5 THEN s.paid_canceled END::bigint AS paid_canceled,
       CASE WHEN s.paid >= 5 THEN s.paid_incomplete END::bigint AS paid_incomplete
  FROM s;
--> statement-breakpoint
-- 0023's grant covered the views that existed then; these are granted by name.
GRANT SELECT ON "counts"."plan_limits", "counts"."tool_calls", "counts"."subscriptions" TO counts_reader;
