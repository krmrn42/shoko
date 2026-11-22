/**
 * Site-wide facts for the public pages. Everything the owner must fill in or switch lives
 * in this file.
 */

/** Public URLs come from the environment, never from request headers (D11). */
function cleanUrl(value: string | undefined, fallback: string): string {
  const v = value?.trim();
  return (v ? v : fallback).replace(/\/+$/, "");
}

/** Origin of this site, for example https://stillshoko.com. */
export function webUrl(): string {
  return cleanUrl(process.env.WEB_PUBLIC_URL, "http://localhost:3100");
}

/** Origin of the MCP service. */
export function mcpOrigin(): string {
  return cleanUrl(process.env.MCP_PUBLIC_URL, "http://localhost:3101");
}

/** The MCP endpoint an agent connects to. */
export function mcpEndpoint(): string {
  return `${mcpOrigin()}/mcp`;
}

export const siteConfig = {
  name: "Shoko",
  tagline: "Let your agent search your docs.",
  subhead: "GitHub, Confluence, Jira, Notion, Linear. Read-only. One link.",
  description:
    "Shoko gives AI agents read-only search over a team's GitHub, Confluence, Jira, Notion and Linear through one remote MCP server.",

  /**
   * Paid plans cannot be bought until billing ships. While this is false the pricing page
   * says so plainly and no page offers checkout. Switch to true when Stripe checkout works.
   */
  billingAvailable: false,

  contact: {
    hello: "hello@stillshoko.com",
    support: "support@stillshoko.com",
    security: "security@stillshoko.com",
  },

  /**
   * Legal identity. Replace every value that starts with "[TODO" before launch. While any
   * remain, the legal pages and footer show a visible draft marker.
   */
  legal: {
    entityName: "[TODO owner: legal entity name]",
    entityType: "[TODO owner: entity type, for example sole proprietor or LLC]",
    address: "[TODO owner: registered postal address]",
    country: "[TODO owner: country of establishment]",
    governingLaw: "[TODO owner: governing law and venue]",
    privacyContact: "security@stillshoko.com",
    /** Date the legal drafts were last edited (ISO). Bump when the text changes. */
    lastUpdated: "2026-11-22",
    /** Notice period for subprocessor changes, in days. */
    subprocessorNoticeDays: 30,
  },

  /** Expiry of /.well-known/security.txt (RFC 9116 requires one). Renew yearly. */
  securityTxtExpires: "2027-11-22T00:00:00.000Z",
} as const;

/** True while any legal placeholder remains. */
export function legalIsDraft(): boolean {
  return Object.values(siteConfig.legal).some(
    (v) => typeof v === "string" && v.startsWith("[TODO"),
  );
}
