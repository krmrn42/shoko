import { schema, type Database } from "@shoko/db";
import { and, eq } from "drizzle-orm";

/**
 * Which return addresses a consent covers (issue #145; auth sweep #108, finding M1).
 *
 * Better Auth stores a consent per client, person and organization, with no redirect URI,
 * and skips the consent page whenever one exists, whatever registered redirect URI the
 * request names. So an Allow on a link that returned to this computer let a later link of
 * the same client send the code to a web address it had also registered, with no page.
 *
 * Shoko's rule: a consent covers the return addresses the person was shown when they
 * pressed Allow, for that client, person and organization, and only while the client's
 * registered redirect URIs are what they were then. Any other address gets the page, which
 * names it. A loopback address counts without its port, as Better Auth matches it (RFC
 * 8252 7.3), so a command-line client that listens on a new port each run is not asked
 * again. A consent from before this rule has no address recorded and covers none: the
 * page is shown once, and its Allow records the address.
 */

/** The authorization request's redirect URI, read as `authorizationClientId` reads its client. */
export function authorizationRedirectUri(source: {
  query?: unknown;
  body?: unknown;
}): string | null {
  const named = new Set<string>();
  for (const part of [source.query, source.body]) {
    if (part && typeof part === "object" && "redirect_uri" in part) {
      const value = (part as { redirect_uri?: unknown }).redirect_uri;
      if (typeof value === "string" && value) named.add(value);
    }
  }
  return named.size === 1 ? [...named][0]! : null;
}

const IPV4_LOOPBACK = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/**
 * How a return address is remembered: as given, except that an `http:` address on this
 * computer (127.0.0.0/8, [::1], localhost) loses its port. Better Auth matches a loopback
 * redirect URI on any port; an address it does not treat as loopback keeps its port here,
 * so the two never disagree in the direction of skipping the page.
 */
export function returnAddressKey(redirectUri: string): string {
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return redirectUri;
  }
  const host = url.hostname.toLowerCase();
  const loopback = host === "localhost" || host === "[::1]" || IPV4_LOOPBACK.test(host);
  if (url.protocol !== "http:" || !loopback || url.port === "") return redirectUri;
  url.port = "";
  return url.toString();
}

/** A client's registered redirect URIs as compared: sorted, without repeats. */
function registration(redirectUris: readonly string[]): string[] {
  return [...new Set(redirectUris)].sort();
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

interface ConsentKey {
  clientId: string;
  userId: string;
  organizationId: string;
}

/**
 * The client's registration as compared. A client that is gone has none (its consents went
 * with it: `oauth_consents.client_id` cascades), which matches no registration recorded.
 */
async function registeredRedirectUris(db: Database, clientId: string): Promise<string[]> {
  const [client] = await db
    .select({ redirectUris: schema.oauthClients.redirectUris })
    .from(schema.oauthClients)
    .where(eq(schema.oauthClients.clientId, clientId));
  return registration(client?.redirectUris ?? []);
}

const consentOf = ({ clientId, userId, organizationId }: ConsentKey) =>
  and(
    eq(schema.oauthConsents.clientId, clientId),
    eq(schema.oauthConsents.userId, userId),
    eq(schema.oauthConsents.referenceId, organizationId),
  );

/**
 * Whether the authorization must show the consent page because its return address is not
 * one the person allowed: a consent exists for this client, person and organization, and
 * `redirectUri` is not among its addresses, or the client's registration changed since,
 * or the request names no single redirect URI. With no consent at all this answers false:
 * Better Auth shows its consent page then, as before.
 */
export async function returnAddressNotAllowed(
  db: Database,
  key: ConsentKey,
  redirectUri: string | null,
): Promise<boolean> {
  const consents = await db
    .select({
      approved: schema.oauthConsents.approvedRedirectUris,
      registered: schema.oauthConsents.registeredRedirectUris,
    })
    .from(schema.oauthConsents)
    .where(consentOf(key));
  if (consents.length === 0) return false;
  if (!redirectUri) return true;
  const current = await registeredRedirectUris(db, key.clientId);
  const wanted = returnAddressKey(redirectUri);
  return !consents.some(
    ({ approved, registered }) =>
      approved !== null &&
      registered !== null &&
      sameList(registered, current) &&
      approved.includes(wanted),
  );
}

/**
 * Record that the person allowed `redirectUri` for this client in this organization (after
 * an Allow Better Auth accepted). Added to the addresses already allowed while the client's
 * registration is unchanged; after a change it is the only one, under the new registration.
 */
export async function recordAllowedReturnAddress(
  db: Database,
  key: ConsentKey,
  redirectUri: string,
): Promise<void> {
  const current = await registeredRedirectUris(db, key.clientId);
  const wanted = returnAddressKey(redirectUri);
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: schema.oauthConsents.id,
        approved: schema.oauthConsents.approvedRedirectUris,
        registered: schema.oauthConsents.registeredRedirectUris,
      })
      .from(schema.oauthConsents)
      .where(consentOf(key))
      .for("update");
    for (const row of rows) {
      const kept =
        row.approved && row.registered && sameList(row.registered, current) ? row.approved : [];
      await tx
        .update(schema.oauthConsents)
        .set({
          approvedRedirectUris: [...new Set([...kept, wanted])].sort(),
          registeredRedirectUris: current,
        })
        .where(eq(schema.oauthConsents.id, row.id));
    }
  });
}
