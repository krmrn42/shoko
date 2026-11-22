CREATE TABLE "counters" (
	"key" text PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" bigint DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_states" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"created_by_user_id" text,
	"deletion_requested_at" timestamp with time zone,
	"deletion_requested_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "libraries" ADD COLUMN "manual_sync_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organization_states" ADD CONSTRAINT "organization_states_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "counters_expires_idx" ON "counters" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "organization_states_created_by_idx" ON "organization_states" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "organization_states_deleting_idx" ON "organization_states" USING btree ("deletion_requested_at") WHERE deletion_requested_at IS NOT NULL;--> statement-breakpoint
-- Existing organizations: attribute each to its oldest owner (the creator in practice).
INSERT INTO "organization_states" ("organization_id", "created_by_user_id")
SELECT o."id",
       (SELECT m."user_id" FROM "members" m
         WHERE m."organization_id" = o."id" AND m."role" LIKE '%owner%'
         ORDER BY m."created_at" ASC LIMIT 1)
  FROM "organizations" o
ON CONFLICT DO NOTHING;