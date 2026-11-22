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
