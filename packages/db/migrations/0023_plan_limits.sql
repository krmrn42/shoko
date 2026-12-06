CREATE TABLE "plan_limits" (
	"plan" "plan" PRIMARY KEY NOT NULL,
	"daily_operations" integer,
	"paced_operations_per_minute" integer DEFAULT 10 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_limits_daily_operations_positive" CHECK ("plan_limits"."daily_operations" IS NULL OR "plan_limits"."daily_operations" > 0),
	CONSTRAINT "plan_limits_paced_operations_range" CHECK ("plan_limits"."paced_operations_per_minute" BETWEEN 1 AND 300)
);
--> statement-breakpoint
-- Issue #376: one row per plan, N unset (no daily limit). Setting N is an UPDATE of a row.
INSERT INTO "plan_limits" ("plan") VALUES ('free'), ('paid') ON CONFLICT DO NOTHING;
