-- Third security review (F1, F2) and its re-check (R1, R4): the browser that signed up proves
-- it with a cookie whose hash is stored here, bound to the account and to the exact
-- password; the 24-hour "contended address" counter is gone (its rows are dropped).
-- Numbered 0011 because another branch takes 0010.
CREATE TABLE "sign_up_proofs" (
	"user_id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"secret_hash" text NOT NULL,
	"credential_digest" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sign_up_proofs" ADD CONSTRAINT "sign_up_proofs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sign_up_proofs" ADD CONSTRAINT "sign_up_proofs_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
DELETE FROM "counters" WHERE "key" LIKE 'signup-contended:%';
