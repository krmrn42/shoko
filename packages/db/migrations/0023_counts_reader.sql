-- Issue #248 (D34): agents read production through views of counts and statuses, never the
-- tables. The schema `counts` holds only views; the role `counts_reader` (no login) may use
-- the schema and select from its views, and nothing else. A login role that is a member of
-- it is made by the owner (`pnpm --filter @shoko/db counts:login`, kb/infra.md, "Read
-- production counts").
--
-- A view runs with its owner's rights (no `security_invoker`), so the reader sees the rows a
-- view returns and never the table under it. No column may hold an email, a name, an id, a
-- token, a ciphertext or any text a person typed: only numbers, booleans, dates and times
-- (packages/db/src/counts.ts, `ALLOWED_TYPES`; packages/db/test/counts.test.ts fails on any
-- other column). A view added later is granted to `counts_reader` in its own migration.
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
-- (`user_id` cascades on user deletion, so it should stay 0).
CREATE VIEW "counts"."oauth_clients" AS
SELECT count(*)::bigint AS clients,
       count(*) FILTER (WHERE c.user_id IS NOT NULL)::bigint AS with_user,
       count(*) FILTER (
         WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = c.user_id)
       )::bigint AS user_gone,
       count(*) FILTER (WHERE c.name = 'Release check')::bigint AS release_check,
       count(*) FILTER (WHERE c.name = 'Release check two orgs')::bigint AS release_check_two_orgs,
       count(*) FILTER (WHERE c.name = 'Release check one org')::bigint AS release_check_one_org
  FROM oauth_clients c;
--> statement-breakpoint
-- #152: OAuth clients registered per minute (UTC; `created_at` is stored without a zone, in
-- UTC, the services' zone), for "how many were created from 02:08 to 02:11".
CREATE VIEW "counts"."oauth_clients_created" AS
SELECT date_trunc('minute', created_at) AT TIME ZONE 'UTC' AS minute,
       count(*)::bigint AS clients
  FROM oauth_clients
 GROUP BY 1;
--> statement-breakpoint
-- #152: whether the indexes 0019 and 0020 left exist (the first two) or dropped (the third).
CREATE VIEW "counts"."indexes" AS
SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'counters_key_prefix_idx') AS counters_key_prefix_idx,
       EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'google_identities_user_identity_unique') AS google_identities_user_identity_unique,
       EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'accounts_one_google_per_user') AS accounts_one_google_per_user;
--> statement-breakpoint
-- #350: per paid organization, one row with no id: its current Stripe period (UTC days), the
-- bytes its libraries store now, and the bytes indexed since the period's first UTC day
-- (new and changed documents, `usage_days.ingested_bytes`; not billed).
CREATE VIEW "counts"."paid_indexing" AS
WITH paid AS (
  SELECT s.organization_id,
         (coalesce(s.current_period_start, s.paid_since, s.created_at) AT TIME ZONE 'UTC')::date AS period_start,
         (s.current_period_end AT TIME ZONE 'UTC')::date AS period_end
    FROM subscriptions s
   WHERE s.plan = 'paid'
)
SELECT p.period_start,
       p.period_end,
       coalesce((SELECT sum(l.stored_bytes) FROM libraries l
                  WHERE l.organization_id = p.organization_id AND l.deletion_requested_at IS NULL), 0)::bigint AS stored_bytes,
       coalesce((SELECT sum(u.ingested_bytes) FROM usage_days u
                  WHERE u.organization_id = p.organization_id AND u.day >= p.period_start), 0)::bigint AS indexed_bytes
  FROM paid p;
--> statement-breakpoint
GRANT USAGE ON SCHEMA "counts" TO counts_reader;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA "counts" TO counts_reader;
