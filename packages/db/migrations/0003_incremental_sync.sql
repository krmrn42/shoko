CREATE TYPE "public"."sync_kind" AS ENUM('full', 'delta');--> statement-breakpoint
ALTER TABLE "libraries" ADD COLUMN "last_full_sync_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "libraries" ADD COLUMN "delta_state" jsonb;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD COLUMN "kind" "sync_kind" DEFAULT 'full' NOT NULL;