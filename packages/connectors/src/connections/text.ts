import type { ConnectionIdentity, ConnectionResource } from "./provider";

/**
 * Reviewer L2 (PR #45): text a provider supplies (an account's, workspace's, space's or
 * team's name, a login) is written by whoever can name things at the provider, and ends up
 * in library names, which agents read in `list_libraries` and in front of every search
 * line. So before any of it is stored or shown: one line (control and formatting
 * characters, line breaks and tabs become spaces, runs of spaces collapse), trimmed, and
 * capped. Ids are never altered: one that is empty, too long or not plain text is refused.
 */
export const MAX_PROVIDER_LABEL = 100;
export const MAX_PROVIDER_ID = 200;
export const MAX_PROVIDER_METADATA_BYTES = 4000;

// Control (Cc), format (Cf: zero-width, bidirectional overrides), line and paragraph
// separators (Zl, Zp), surrogates and private use.
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}]/gu;

/** One printable line of at most `max` characters; "" when nothing is left. */
export function providerLabel(value: unknown, max = MAX_PROVIDER_LABEL): string {
  if (typeof value !== "string") return "";
  const line = value.replace(UNPRINTABLE, " ").replace(/\s+/g, " ").trim();
  // Whole characters, counted as the name rule counts them (UTF-16 units).
  let out = "";
  for (const character of line) {
    if (out.length + character.length > max) break;
    out += character;
  }
  return out.trim();
}

/** The id as given, or null when it cannot be an id Shoko stores. */
export function providerId(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_PROVIDER_ID) {
    return null;
  }
  UNPRINTABLE.lastIndex = 0;
  return UNPRINTABLE.test(value) ? null : value;
}

/** An identity with every string bounded; null when its account id is not usable. */
export function boundedIdentity(identity: ConnectionIdentity): ConnectionIdentity | null {
  const externalAccountId = providerId(identity.externalAccountId);
  if (!externalAccountId) return null;
  const metadata =
    Buffer.byteLength(JSON.stringify(identity.metadata ?? {})) <= MAX_PROVIDER_METADATA_BYTES
      ? identity.metadata
      : {};
  return {
    externalAccountId,
    // An account whose name is empty after cleaning is shown by its id.
    displayName: providerLabel(identity.displayName) || providerLabel(externalAccountId),
    externalLogin: providerLabel(identity.externalLogin) || null,
    metadata,
  };
}

/** Resources with bounded names; one whose id is not usable, or a repeat, is left out. */
export function boundedResources(resources: ConnectionResource[]): ConnectionResource[] {
  const seen = new Set<string>();
  const out: ConnectionResource[] = [];
  for (const resource of resources) {
    const id = providerId(resource.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: providerLabel(resource.name) || providerLabel(id) });
  }
  return out;
}
