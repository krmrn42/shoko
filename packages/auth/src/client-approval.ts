import type { Database } from "@shoko/db";
import { allowedWithinLimit } from "./connection-limit";
import { mustChooseOrganization } from "./consent-choice";
import { returnAddressAllowed } from "./consent-return-address";

/**
 * Whether the person has approved the client (D17; issues #99, #145, #113): the part of the
 * decision to skip the consent page that Shoko owns. Two rules ask it, and both call this:
 *
 * - `postLogin.shouldRedirect` shows the consent page unless it holds;
 * - the authorization endpoint's answers that would send the browser to the client's
 *   address (an error before consent, above all) land on Shoko's error page unless it holds
 *   (#113: a link on Shoko's site must not send anyone to an address nobody approved).
 *
 * It holds when a consent exists for this client, person and organization (the session's),
 * the client is allowed in only that one of the person's organizations (#99), and the
 * request's single redirect URI is one the person allowed there while the client's
 * registered redirect URIs are unchanged (#145), and, for a client without a Client ID
 * Metadata Document, the person pressed Allow within the last 7 days (#296,
 * `allowedWithinLimit` in connection-limit.ts). Scopes and `prompt` are not compared: an
 * error request may name scopes nobody can consent to, and Better Auth still checks the
 * scopes of a valid one before it gives a code. A person who is not signed in, a session
 * with no organization, and a request naming no single client or address have approved
 * nothing.
 */
export async function clientApproved(
  db: Database,
  request: {
    clientId: string | null;
    userId: string;
    organizationId: string | null;
    redirectUri: string | null;
  },
): Promise<boolean> {
  const { clientId, userId, organizationId, redirectUri } = request;
  if (!clientId || !organizationId || !redirectUri) return false;
  if (await mustChooseOrganization(db, clientId, userId)) return false;
  // Issue #296: a client without a metadata document, only within 7 days of the last Allow.
  if (!(await allowedWithinLimit(db, { clientId, userId, organizationId }))) return false;
  return returnAddressAllowed(db, { clientId, userId, organizationId }, redirectUri);
}
