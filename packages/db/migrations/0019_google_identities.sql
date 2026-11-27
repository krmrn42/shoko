-- Issue #87 (D26, amended): an account can have several Google identities, each visible and
-- removable in Settings, instead of one that a different identity replaced.
--
-- `google_identities` holds what Settings shows of an identity (the name Google reported,
-- when it last signed in) and remembers the ones their owner removed, so they are not linked
-- again. `sessions.google_account_id` is the identity whose sign-in started the session.
CREATE TABLE "google_identities" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"google_account_id" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"last_used_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "google_account_id" text;--> statement-breakpoint
ALTER TABLE "google_identities" ADD CONSTRAINT "google_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "google_identities_user_identity_unique" ON "google_identities" USING btree ("user_id","google_account_id");
--> statement-breakpoint
-- Migration 0018 allowed one Google row per user. That rule is gone: a further identity that
-- is verified and authoritative for the account's address is linked next to the others.
-- (`accounts_provider_account_unique` stays: one account row per Google identity.)
DROP INDEX IF EXISTS "accounts_one_google_per_user";
--> statement-breakpoint
-- The marks that PR #64 left on an account its Google identity had moved away from. They
-- were never a way to sign in and nothing reads them any more.
DELETE FROM "accounts" WHERE "provider_id" = 'google-moved';
--> statement-breakpoint
-- Every Google identity linked before this migration gets its row, without a name (Shoko did
-- not keep the one Google reported for an identity linked to an existing account). Its next
-- sign-in fills the name in.
INSERT INTO "google_identities" ("id", "user_id", "google_account_id", "created_at")
SELECT gen_random_uuid()::text, "user_id", "account_id", "created_at" FROM "accounts" WHERE "provider_id" = 'google';
