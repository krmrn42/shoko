ALTER TYPE "public"."library_status" ADD VALUE 'limit_reached';--> statement-breakpoint
CREATE TABLE "oauth_revoked_access_tokens" (
	"jti" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "oauth_revoked_access_tokens_expires_idx" ON "oauth_revoked_access_tokens" USING btree ("expires_at");