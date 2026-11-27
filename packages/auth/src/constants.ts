/** The one resource scope (research decision 6). Access granularity comes from groups. */
export const LIBRARIES_READ_SCOPE = "libraries:read";

/** Scopes the authorization server advertises and allows. */
export const OAUTH_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  LIBRARIES_READ_SCOPE,
] as const;

/** Every agent API key starts with this (D10). Enables secret scanning later. */
export const API_KEY_PREFIX = "shk_";

/** I2: Better Auth mints a new JWT signing key when the current one is this old. */
export const JWT_KEY_ROTATION_S = 90 * 24 * 60 * 60;
/** I2: a rotated key stays published and verifiable this long (verify.ts uses the same). */
export const JWT_KEY_GRACE_S = 30 * 24 * 60 * 60;

/**
 * The consent page names the organization it shows in this header when Allow is pressed;
 * the server refuses with `CONSENT_ORGANIZATION_CHANGED` when the session's active
 * organization is another one by then (server.ts, "The organization the page showed").
 */
export const CONSENT_ORGANIZATION_HEADER = "x-shoko-organization";
export const CONSENT_ORGANIZATION_CHANGED = "ORGANIZATION_CHANGED";
