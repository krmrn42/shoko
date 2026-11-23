CREATE TYPE "public"."connection_status" AS ENUM('active', 'needs_reauth', 'suspended', 'removed');--> statement-breakpoint
ALTER TYPE "public"."source_type" ADD VALUE 'fake';--> statement-breakpoint
CREATE TABLE "connection_flows" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"provider" text NOT NULL,
	"state_hash" text NOT NULL,
	"code_verifier" text,
	"connection_id" text,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "connections" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"provider" text NOT NULL,
	"external_account_id" text NOT NULL,
	"display_name" text NOT NULL,
	"status" "connection_status" DEFAULT 'active' NOT NULL,
	"scopes" text DEFAULT '' NOT NULL,
	"access_token_ciphertext" "bytea",
	"refresh_token_ciphertext" "bytea",
	"token_key_id" text,
	"access_expires_at" timestamp with time zone,
	"refresh_expires_at" timestamp with time zone,
	"provider_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"connected_by_user_id" text,
	"connected_by_external_login" text,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_refreshed_at" timestamp with time zone,
	"refresh_attempted_at" timestamp with time zone,
	"last_error" text,
	"removed_at" timestamp with time zone,
	"revoke_attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connections_id_org_uq" UNIQUE("id","organization_id"),
	CONSTRAINT "connections_org_provider_account_uq" UNIQUE("organization_id","provider","external_account_id"),
	CONSTRAINT "connections_token_key_id_ck" CHECK (("connections"."access_token_ciphertext" IS NULL AND "connections"."refresh_token_ciphertext" IS NULL) = ("connections"."token_key_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "libraries" ADD COLUMN "connection_id" text;--> statement-breakpoint
ALTER TABLE "connection_flows" ADD CONSTRAINT "connection_flows_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_flows" ADD CONSTRAINT "connection_flows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_flows" ADD CONSTRAINT "connection_flows_connection_fk" FOREIGN KEY ("connection_id","organization_id") REFERENCES "public"."connections"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_connected_by_user_id_users_id_fk" FOREIGN KEY ("connected_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "connection_flows_state_uq" ON "connection_flows" USING btree ("state_hash");--> statement-breakpoint
CREATE INDEX "connection_flows_expires_idx" ON "connection_flows" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "connections_refresh_expires_idx" ON "connections" USING btree ("refresh_expires_at") WHERE refresh_token_ciphertext IS NOT NULL;--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_connection_fk" FOREIGN KEY ("connection_id","organization_id") REFERENCES "public"."connections"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "libraries_connection_idx" ON "libraries" USING btree ("connection_id") WHERE connection_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_connection_ck" CHECK ("libraries"."connection_id" IS NULL OR "libraries"."credential_ciphertext" IS NULL);--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_fake_connection_ck" CHECK ("libraries"."source_type"::text <> 'fake' OR "libraries"."connection_id" IS NOT NULL);