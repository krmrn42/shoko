-- Issue #248 (D34): agents read production through views of counts and statuses, never the
-- tables. The schema `counts` holds only views; the role `counts_reader` (no login) may use
-- the schema and select from its views, and nothing else. A login role that is a member of
-- it is made by the owner (`pnpm --filter @shoko/db counts:login`, kb/infra.md, "Read
-- production counts"), and only the Cloud Run job `counts` uses it.
--
-- A view runs with its owner's rights (no `security_invoker`), so the reader sees the rows a
-- view returns and never the table under it. No column may hold an email, a name, an id, a
-- token, a ciphertext or any text a person typed: only numbers, booleans, dates and times
-- (packages/db/src/counts.ts, `ALLOWED_TYPES`; packages/db/test/counts.test.ts fails on any
-- other column). A view about organizations returns aggregates only, and nothing when fewer
-- than 5 organizations contribute. A view added later is granted to `counts_reader` in its
-- own migration.
--
-- Roles belong to the whole Postgres cluster, not to one database, and the test suites
-- migrate several databases on one cluster: the role is created only when it is missing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'counts_reader') THEN
    CREATE ROLE counts_reader NOLOGIN;
  END IF;
EXCEPTION
  -- Another database on the same cluster created it at the same moment.
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;
--> statement-breakpoint
CREATE SCHEMA "counts";
--> statement-breakpoint
-- #152: whether every migration is recorded as applied. `latest_when` is the journal's `when`
-- of the last one (packages/db/migrations/meta/_journal.json).
CREATE VIEW "counts"."migrations" AS
SELECT count(*)::bigint AS applied,
       max(created_at)::bigint AS latest_when
  FROM drizzle.__drizzle_migrations;
--> statement-breakpoint
-- #152: account rows by provider. `google-moved` rows were deleted by 0019; any other
-- provider is counted together.
CREATE VIEW "counts"."accounts" AS
SELECT count(*)::bigint AS accounts,
       count(*) FILTER (WHERE provider_id = 'credential')::bigint AS credential,
       count(*) FILTER (WHERE provider_id = 'google')::bigint AS google,
       count(*) FILTER (WHERE provider_id = 'google-moved')::bigint AS google_moved,
       count(*) FILTER (WHERE provider_id NOT IN ('credential', 'google', 'google-moved'))::bigint AS other_provider
  FROM accounts;
--> statement-breakpoint
-- #152: Google identities, all and removed.
CREATE VIEW "counts"."google_identities" AS
SELECT count(*)::bigint AS identities,
       count(*) FILTER (WHERE removed_at IS NOT NULL)::bigint AS removed
  FROM google_identities;
--> statement-breakpoint
-- #152: OAuth clients; those the release checks registered, by name; those whose user is gone
-- (`user_id` cascades on user deletion, so it should stay 0); and those registered in the
-- window of the 2026-11-28 release check, 02:08 to 02:11 UTC (`created_at` is stored without
-- a zone, in UTC, the services' zone).
CREATE VIEW "counts"."oauth_clients" AS
SELECT count(*)::bigint AS clients,
       count(*) FILTER (WHERE c.user_id IS NOT NULL)::bigint AS with_user,
       count(*) FILTER (
         WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = c.user_id)
       )::bigint AS user_gone,
       count(*) FILTER (WHERE c.name = 'Release check')::bigint AS release_check,
       count(*) FILTER (WHERE c.name = 'Release check two orgs')::bigint AS release_check_two_orgs,
       count(*) FILTER (WHERE c.name = 'Release check one org')::bigint AS release_check_one_org,
       count(*) FILTER (
         WHERE c.created_at >= '2026-11-28 02:08:00' AND c.created_at < '2026-11-28 02:11:00'
       )::bigint AS created_20261128_0208_0211
  FROM oauth_clients c;
--> statement-breakpoint
-- #152: whether the indexes 0019 and 0020 left exist (the first two) or dropped (the third).
CREATE VIEW "counts"."indexes" AS
SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'counters_key_prefix_idx') AS counters_key_prefix_idx,
       EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'google_identities_user_identity_unique') AS google_identities_user_identity_unique,
       EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'accounts_one_google_per_user') AS accounts_one_google_per_user;
--> statement-breakpoint
-- #350: whether paid organizations index more than they store, as aggregates only. A value
-- over organizations is null while fewer than 5 contribute to it: with fewer, it could
-- describe one customer. No exact sum is shown: the difference between two reads would give
-- the size of the one organization that joined between them. The 7-day ratio is rounded down
-- to 1, 2 or 5 times a power of ten (percent). `indexed` is `usage_days.ingested_bytes` (new
-- and changed documents, not billed) since the first UTC day of the organization's Stripe
-- period; `stored` is its libraries now. Below 5 paid organizations, the last 7 days of every
-- organization, free and paid, against what all of them store, still show re-indexing far
-- above what is stored.
CREATE VIEW "counts"."indexing" AS
WITH paid AS (
  SELECT s.organization_id,
         (coalesce(s.current_period_start, s.paid_since, s.created_at) AT TIME ZONE 'UTC')::date AS period_start
    FROM subscriptions s
   WHERE s.plan = 'paid'
), paid_use AS (
  SELECT coalesce((SELECT sum(l.stored_bytes) FROM libraries l
                    WHERE l.organization_id = p.organization_id AND l.deletion_requested_at IS NULL), 0) AS stored,
         coalesce((SELECT sum(u.ingested_bytes) FROM usage_days u
                    WHERE u.organization_id = p.organization_id AND u.day >= p.period_start), 0) AS indexed
    FROM paid p
), week AS (
  SELECT sum(ingested_bytes) AS indexed
    FROM usage_days
   WHERE day >= (now() AT TIME ZONE 'UTC')::date - 6 AND ingested_bytes > 0
   GROUP BY organization_id
), storing AS (
  SELECT sum(stored_bytes) AS stored
    FROM libraries
   WHERE deletion_requested_at IS NULL AND stored_bytes > 0
   GROUP BY organization_id
), n AS (
  SELECT (SELECT count(*) FROM paid_use) AS paid,
         (SELECT count(*) FROM week) AS indexing,
         (SELECT count(*) FROM storing) AS storing
)
SELECT n.paid::bigint AS paid_organizations,
       CASE WHEN n.paid >= 5 THEN (SELECT count(*) FROM paid_use WHERE indexed > stored) END::bigint AS paid_indexed_over_stored,
       CASE WHEN n.paid >= 5 THEN (SELECT count(*) FROM paid_use WHERE indexed > 2 * stored) END::bigint AS paid_indexed_over_twice_stored,
       n.indexing::bigint AS organizations_indexing_7d,
       n.storing::bigint AS organizations_storing,
       CASE WHEN n.indexing >= 5 AND n.storing >= 5 THEN
         (SELECT CASE WHEN r.pct < 1 THEN 0
                      ELSE (CASE WHEN r.pct >= 5 * r.step THEN 5 WHEN r.pct >= 2 * r.step THEN 2 ELSE 1 END) * r.step
                 END
            FROM (SELECT x.pct, power(10::numeric, floor(log(10::numeric, greatest(x.pct, 1)))) AS step
                    FROM (SELECT 100 * coalesce((SELECT sum(indexed) FROM week), 0)::numeric
                                 / (SELECT sum(stored) FROM storing) AS pct) x) r)
       END::bigint AS indexed_7d_percent_of_stored
  FROM n;
--> statement-breakpoint
GRANT USAGE ON SCHEMA "counts" TO counts_reader;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA "counts" TO counts_reader;
--> statement-breakpoint
-- Nobody but the database's owner (the services' role) may create temporary tables or
-- functions in this database: PUBLIC's default TEMP would let a reader make them. The owner
-- keeps every privilege on its database. This holds for this database only (others on the
-- cluster keep their own grants), and does not stop temporary files from large sorts.
DO $$
BEGIN
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
END
$$;
