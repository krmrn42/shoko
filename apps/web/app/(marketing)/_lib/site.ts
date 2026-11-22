import { billingAvailableFromEnv, loadLocalEnvFiles } from "@shoko/config";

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

/**
 * Paid plans can be bought: the Stripe key, price and webhook secret are configured
 * (D18). Read at request time, so it follows the deployment's real configuration instead
 * of a constant. Only pages rendered per request may show it (the pricing page and the
 * raw-markdown route); prerendered pages would freeze the build machine's answer.
 */
export function billingAvailable(): boolean {
  loadLocalEnvFiles();
  return billingAvailableFromEnv(process.env);
}

export const siteConfig = {
  name: "Shoko",
  tagline: "Let your agent search your docs.",
  subhead: "GitHub, Confluence, Jira, Notion, Linear. Read-only. One link.",
  description:
    "Shoko gives AI agents read-only search over a team's GitHub, Confluence, Jira, Notion and Linear through one remote MCP server.",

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
