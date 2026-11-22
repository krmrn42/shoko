import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { hostOf, toQueryString } from "./oauth";

/**
 * Security review L5: the consent page must not let an application name itself into
 * looking trustworthy, and must not render anything from a query it did not issue.
 */

/**
 * The parameters Better Auth signed when it sent the browser to /consent, or null when the
 * signature is missing, wrong or expired. Only signed parameters are returned (and
 * verified): anything appended to the URL afterwards is ignored.
 */
export async function verifiedConsentQuery(
  params: Record<string, string | string[] | undefined>,
  secret: string,
): Promise<URLSearchParams | null> {
  const all = new URLSearchParams(toQueryString(params));
  const signedNames = new Set(all.getAll("ba_param"));
  if (!all.has("sig") || signedNames.size === 0) return null;
  const signed = new URLSearchParams();
  for (const [key, value] of all) {
    if (key === "sig" || key === "ba_param" || signedNames.has(key)) signed.append(key, value);
  }
  const ok = await verifyOAuthQueryParams(signed.toString(), secret).catch(() => false);
  return ok ? signed : null;
}

/** Where the application sends the browser back: an http(s) host, or a custom scheme. */
export function redirectLabel(redirectUri: string | null | undefined): string | null {
  if (!redirectUri) return null;
  const host = hostOf(redirectUri);
  if (host) return host;
  try {
    const url = new URL(redirectUri);
    return url.host ? `${url.protocol}//${url.host}` : url.protocol;
  } catch {
    return null;
  }
}

export interface ClientDescription {
  /** The question at the top of the page. */
  headline: string;
  /** Verified publisher (host of a Client ID Metadata Document), or null. */
  publisher: string | null;
  /** The name the application gave itself, shown only as an unverified label. */
  unverifiedName: string | null;
  returnsTo: string | null;
}

/**
 * Who is asking. A client identified by a Client ID Metadata Document (its client id is an
 * https URL Shoko fetched) has a verified publisher: that host. Its name leads, with the
 * host. Any other client (dynamic registration) chose its own name, so the headline leads
 * with where it returns to, or "an application", and the name is a secondary label.
 */
export function describeClient(input: {
  clientId: string;
  clientName: string | null | undefined;
  redirectUri: string | null | undefined;
}): ClientDescription {
  const returnsTo = redirectLabel(input.redirectUri);
  const name = input.clientName?.trim() || null;
  const publisher = input.clientId.startsWith("https://") ? hostOf(input.clientId) : null;
  if (publisher) {
    return {
      headline: `Allow ${name ? `${name} from ${publisher}` : publisher} to search your libraries?`,
      publisher,
      unverifiedName: null,
      returnsTo,
    };
  }
  return {
    headline: `Allow ${returnsTo ? `an application at ${returnsTo}` : "an application"} to search your libraries?`,
    publisher: null,
    unverifiedName: name,
    returnsTo,
  };
}
