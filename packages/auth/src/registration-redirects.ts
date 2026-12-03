/**
 * Which return addresses open client registration (DCR, `POST /oauth2/register`) accepts
 * (D10, issue #295).
 *
 * Anyone can register a client, with no sign-in. Before this rule a registration could name
 * any `https` address, so one anonymous request could hold a loopback address and an
 * attacker's site together (path A of #145). #145 binds an Allow to the address shown and
 * #113 sends no error to an unapproved address; this is the second layer: such a client
 * cannot be registered at all.
 *
 * A registration is stored only when every `redirect_uris` entry is one of:
 *
 * - loopback `http` on `127.0.0.1`, `[::1]` or `localhost`, any port and path: a program
 *   on the person's computer (Claude Code, VS Code, Cursor desktop's sign-in);
 * - a private-use scheme (anything that is not `http` or `https`): an app on the device.
 *   Better Auth's native rules then judge it as before (reserved schemes such as
 *   `javascript:` and `data:` stay refused; host-bearing ones such as
 *   `cursor://anysphere.cursor-mcp/oauth/callback` stay accepted). Some such schemes are a
 *   browser's way to open a web page (`googlechromes://…`); D10 records that as left open;
 * - an `https` address equal, as a whole string, to one of `VENDOR_CALLBACKS`.
 *
 * Better Auth's own checks still run on whatever passes here. Client ID Metadata Document
 * clients do not register through this endpoint, so they are unaffected (N11 binds their
 * addresses to their own origin).
 */

/**
 * The documented sign-in callbacks of the MCP clients whose help pages promise sign-in and
 * that send an `https` address through DCR (#297, `kb/research/mcp-and-auth.md`,
 * 2026-12-02). Cursor's is in every registration it sends; the others are the DCR
 * fallbacks of clients that use a metadata document first. Each sends the code to the
 * vendor's own origin.
 */
export const VENDOR_CALLBACKS: ReadonlySet<string> = new Set([
  "https://www.cursor.com/agents/mcp/oauth/callback",
  "https://claude.ai/api/mcp/auth_callback",
  "https://vscode.dev/redirect",
  "https://insiders.vscode.dev/redirect",
  "https://chatgpt.com/connector_platform_oauth_redirect",
]);

/**
 * `http://` then exactly a loopback host, then a port, a path, a query or nothing. Read on
 * the raw text, as Better Auth's own loopback check does, so nothing the URL parser would
 * normalise (`0x7f.1`, userinfo, a trailing dot) counts as loopback.
 */
const LOOPBACK_HTTP = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d*)?(?:[/?]|$)/i;

/** An RFC 3986 scheme at the very start of the text. */
const SCHEME = /^([a-z][a-z0-9+.-]*):/i;

/** Whether open registration accepts this return address (see the file comment). */
export function registrationRedirectAllowed(uri: string): boolean {
  if (LOOPBACK_HTTP.test(uri)) return true;
  if (VENDOR_CALLBACKS.has(uri)) return true;
  const scheme = SCHEME.exec(uri)?.[1]?.toLowerCase();
  return scheme !== undefined && scheme !== "http" && scheme !== "https";
}

/**
 * The first `redirect_uris` entry of a registration body that the rule refuses, or null.
 * Entries that are not text are left to Better Auth's validation, which refuses them.
 */
export function refusedRegistrationRedirect(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const uris = (body as { redirect_uris?: unknown }).redirect_uris;
  for (const uri of [uris].flat()) {
    if (typeof uri === "string" && !registrationRedirectAllowed(uri)) return uri;
  }
  return null;
}

/** The `error_description` of a refused registration: what is accepted, and the way out. */
export function refusedRegistrationDescription(uri: string, webUrl: string): string {
  return (
    `Shoko does not accept the return address ${uri} in an open registration. ` +
    "Accepted: http on 127.0.0.1, [::1] or localhost (any port), an app's own scheme " +
    "(such as com.example.app:/callback), or the sign-in callback of Cursor, Claude, " +
    "ChatGPT or VS Code. Any other MCP client can connect with an API key: " +
    `${webUrl}/docs/connect/other`
  );
}
