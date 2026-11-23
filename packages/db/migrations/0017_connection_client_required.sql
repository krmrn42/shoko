-- Issue #29 (from the review of PR #54): a connection stored before `client_id` existed
-- cannot say which OAuth client its grant belongs to, so nothing the provider answers about
-- it can be believed and it could never reach "needs reconnecting". Such rows exist in
-- local databases only (production has no provider). They are asked to reconnect, which
-- records the client; `unrecorded` is no client's id, so the worker presents nothing of
-- them meanwhile.
UPDATE "connections" SET "status" = 'needs_reauth' WHERE "client_id" IS NULL AND "status" = 'active';--> statement-breakpoint
UPDATE "connections" SET "client_id" = 'unrecorded' WHERE "client_id" IS NULL;--> statement-breakpoint
ALTER TABLE "connections" ALTER COLUMN "client_id" SET NOT NULL;
