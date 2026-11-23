CREATE TABLE "github_installations" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"installation_id" bigint NOT NULL,
	"account_login" text NOT NULL,
	"account_type" text NOT NULL,
	"linked_by_user_id" text,
	"linked_by_github_login" text NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"suspended_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	CONSTRAINT "github_installations_installation_org_uq" UNIQUE("installation_id","organization_id")
);
--> statement-breakpoint
CREATE TABLE "github_link_flows" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"state_hash" text NOT NULL,
	"code_verifier" text,
	"installation_hint" bigint,
	"github_login" text,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "libraries" ADD COLUMN "github_installation_id" bigint;--> statement-breakpoint
ALTER TABLE "libraries" ADD COLUMN "github_repository_id" bigint;--> statement-breakpoint
ALTER TABLE "github_installations" ADD CONSTRAINT "github_installations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_installations" ADD CONSTRAINT "github_installations_linked_by_user_id_users_id_fk" FOREIGN KEY ("linked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_link_flows" ADD CONSTRAINT "github_link_flows_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_link_flows" ADD CONSTRAINT "github_link_flows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "github_installations_installation_idx" ON "github_installations" USING btree ("installation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "github_link_flows_state_uq" ON "github_link_flows" USING btree ("state_hash");--> statement-breakpoint
CREATE INDEX "github_link_flows_expires_idx" ON "github_link_flows" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_github_installation_fk" FOREIGN KEY ("github_installation_id","organization_id") REFERENCES "public"."github_installations"("installation_id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "libraries_github_installation_idx" ON "libraries" USING btree ("github_installation_id") WHERE github_installation_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_github_ids_ck" CHECK (("libraries"."github_installation_id" IS NULL) = ("libraries"."github_repository_id" IS NULL) AND ("libraries"."github_installation_id" IS NULL OR ("libraries"."source_type" = 'github' AND "libraries"."credential_ciphertext" IS NULL)));