-- D25: the Shoko GitHub App is the only way GitHub repositories are read. The
-- `github_public` source (a public repository added by URL, read anonymously or with
-- Shoko's own installation) is removed. A library added that way becomes a `github`
-- library without an installation: it keeps its index (still searchable), is marked failed
-- with a message to add the repository through the app, and every later sync fails the
-- same way (apps/worker/src/github-access.ts, LEGACY_GITHUB_LIBRARY).
ALTER TABLE "libraries" DROP CONSTRAINT "libraries_github_ids_ck";--> statement-breakpoint
ALTER TABLE "libraries" ALTER COLUMN "source_type" SET DATA TYPE text;--> statement-breakpoint
UPDATE "libraries" SET "source_type" = 'github', "status" = CASE WHEN "deletion_requested_at" IS NULL THEN 'error'::library_status ELSE "status" END, "last_error" = 'This library was added before GitHub repositories went through the Shoko GitHub App, so Shoko no longer syncs it. What was indexed stays searchable. To sync it again, delete this library and add the repository from Add library, GitHub.' WHERE "source_type" = 'github_public';--> statement-breakpoint
DROP TYPE "public"."source_type";--> statement-breakpoint
CREATE TYPE "public"."source_type" AS ENUM('github', 'linear', 'notion', 'jira', 'confluence');--> statement-breakpoint
ALTER TABLE "libraries" ALTER COLUMN "source_type" SET DATA TYPE "public"."source_type" USING "source_type"::"public"."source_type";--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_github_ids_ck" CHECK (("libraries"."github_installation_id" IS NULL) = ("libraries"."github_repository_id" IS NULL) AND ("libraries"."github_installation_id" IS NULL OR ("libraries"."source_type" = 'github' AND "libraries"."credential_ciphertext" IS NULL)));
