-- JWT signing keys minted before `jwks.rotationInterval` was configured have no expiry, and
-- Better Auth rotates only a key whose expires_at has passed, so such a key would sign
-- forever (security review I2; found on production's key on 2026-11-22). Give them the
-- expiry Better Auth gives every new key: created_at + 90 days (JWT_KEY_ROTATION_S in
-- packages/auth/src/constants.ts). The 30-day verification grace then applies as usual.
UPDATE "jwkss" SET "expires_at" = "created_at" + interval '90 days' WHERE "expires_at" IS NULL;
