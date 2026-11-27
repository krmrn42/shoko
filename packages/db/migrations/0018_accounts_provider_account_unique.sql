-- Issue #62 (review L5, L2): one account row per provider identity. For the password
-- credential the account id is the user's id, so this is also "one password per user": two
-- requests that each set a first password, or two callbacks for one new Google identity,
-- cannot both insert. Better Auth's generated schema has no such index, so it lives here
-- (a custom migration; `src/schema/auth.ts` is generated and stays as it is).
--
-- Existing rows cannot violate it by construction: until this release the only writer of
-- account rows was email sign-up, which inserts one `credential` row with the new user's id
-- in the request that creates the user; re-claims and resets update that row. To confirm
-- before deploying (must return no rows):
--   select provider_id, account_id, count(*) from accounts group by 1, 2 having count(*) > 1;
CREATE UNIQUE INDEX "accounts_provider_account_unique" ON "accounts" USING btree ("provider_id","account_id");
--> statement-breakpoint
-- Second review, N3: an account has at most one Google identity (a different one that is
-- authoritative for the same address replaces it, it is never added). No Google account
-- row exists before this release.
CREATE UNIQUE INDEX "accounts_one_google_per_user" ON "accounts" USING btree ("user_id") WHERE "provider_id" = 'google';
