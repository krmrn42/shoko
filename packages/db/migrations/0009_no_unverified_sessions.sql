-- Second security review, N1: no session exists before an email address is verified.
-- Accounts created before that rule could sign in unverified and connect agents; end those
-- sessions and grants, as verifying the address would. Hand-written; idempotent.
DELETE FROM "sessions" s USING "users" u
 WHERE s.user_id = u.id AND u.email_verified = false;--> statement-breakpoint
DELETE FROM "oauth_consents" c USING "users" u
 WHERE c.user_id = u.id AND u.email_verified = false;--> statement-breakpoint
UPDATE "oauth_refresh_tokens" t SET revoked = now()
  FROM "users" u
 WHERE t.user_id = u.id AND u.email_verified = false AND t.revoked IS NULL;--> statement-breakpoint
UPDATE "agent_api_keys" k SET revoked_at = now()
  FROM "users" u
 WHERE k.created_by_user_id = u.id AND u.email_verified = false AND k.revoked_at IS NULL;
