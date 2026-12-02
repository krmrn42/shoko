-- Issue #145: the return addresses a consent covers, and the client registration they were
-- allowed under. Existing consents keep null: they cover no address until allowed again.
ALTER TABLE "oauth_consents" ADD COLUMN "approved_redirect_uris" text[];--> statement-breakpoint
ALTER TABLE "oauth_consents" ADD COLUMN "registered_redirect_uris" text[];
