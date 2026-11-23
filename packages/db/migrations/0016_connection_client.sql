ALTER TABLE "libraries" DROP CONSTRAINT "libraries_fake_connection_ck";--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "client_id" text;--> statement-breakpoint
ALTER TABLE "libraries" ADD COLUMN "connection_provider" text;--> statement-breakpoint
-- Issue #52: every library read through a connection states that connection's provider.
UPDATE "libraries" l SET "connection_provider" = c."provider"
  FROM "connections" c
 WHERE c."id" = l."connection_id" AND c."organization_id" = l."organization_id";--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_id_org_provider_uq" UNIQUE("id","organization_id","provider");--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_connection_provider_fk" FOREIGN KEY ("connection_id","organization_id","connection_provider") REFERENCES "public"."connections"("id","organization_id","provider") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_connection_provider_ck" CHECK (("libraries"."connection_id" IS NULL) = ("libraries"."connection_provider" IS NULL));--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_fake_connection_ck" CHECK (("libraries"."source_type"::text = 'fake') = (COALESCE("libraries"."connection_provider", '') = 'fake'));
