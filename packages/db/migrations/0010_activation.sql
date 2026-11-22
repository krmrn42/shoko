CREATE TABLE "mcp_tool_days" (
	"organization_id" text NOT NULL,
	"day" date NOT NULL,
	"tool" text NOT NULL,
	"principal_type" "principal_type" NOT NULL,
	"calls" bigint DEFAULT 0 NOT NULL,
	"first_call_at" timestamp with time zone NOT NULL,
	"last_call_at" timestamp with time zone NOT NULL,
	CONSTRAINT "mcp_tool_days_pk" PRIMARY KEY("organization_id","day","tool","principal_type")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "signup_source" text;--> statement-breakpoint
ALTER TABLE "mcp_tool_days" ADD CONSTRAINT "mcp_tool_days_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_signup_source_format" CHECK ("users"."signup_source" ~ '^[a-z0-9_-]{1,64}$');