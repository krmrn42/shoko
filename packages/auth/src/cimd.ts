/**
 * Client ID Metadata Document policy (second security review N11).
 *
 * A CIMD client is named on the consent page by the host of its client_id URL ("published
 * by claude.ai"). That is only true if the authorization code goes back to that host, so
 * every `redirect_uris` entry of a metadata document must be same-origin with its
 * client_id. `@better-auth/cimd` 1.7.27 enforces this for the fields listed in
 * `originBoundFields` (default: only `post_logout_redirect_uris`), with two exceptions it
 * applies to redirect fields itself (`validateCimdMetadata` in its dist/index.mjs):
 *
 * - loopback `http:`/`https:` redirects (127.0.0.0/8, [::1], localhost, *.localhost), any
 *   port: native clients such as Claude Code and VS Code listen on this computer;
 * - private-use schemes (RFC 8252 7.1 reverse-DNS `com.example.app:/cb`, and host-bearing
 *   custom schemes such as `cursor://anysphere.cursor-mcp/cb`): an app on this device.
 *
 * Both exceptions send the code to the person's own device, not to another web origin,
 * and the consent page says so ("returns to a program on this computer"). Any other
 * redirect URI on a different origin makes the document invalid, so the client cannot be
 * resolved and the authorization request is refused.
 *
 * Checked against the live documents of Claude, Claude Code, ChatGPT and VS Code
 * (fetched 2026-11-22; shapes in packages/auth/test/cimd.test.ts). Cursor registers by
 * DCR, which this does not affect.
 */
export const CIMD_ORIGIN_BOUND_FIELDS = ["post_logout_redirect_uris", "redirect_uris"] as const;
