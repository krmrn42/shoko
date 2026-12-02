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

/** Where the code goes: a web origin, a program on this computer (loopback), or an app. */
export type ReturnKind = "web" | "this-computer" | "app";

function returnKind(redirectUri: string): ReturnKind | null {
  try {
    const url = new URL(redirectUri);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "app";
    const host = url.hostname.toLowerCase();
    const loopback =
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "[::1]" ||
      /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
    return loopback ? "this-computer" : "web";
  } catch {
    return null;
  }
}

export interface ClientDescription {
  /** The question at the top of the page. */
  headline: string;
  /** Verified publisher (host of a Client ID Metadata Document), or null. */
  publisher: string | null;
  /** The publisher is on the known-publisher list, so its own name may lead the headline. */
  knownPublisher: boolean;
  /** The name the application gave itself, shown only as an unverified label. */
  unverifiedName: string | null;
  /** Where it returns, short: the host (and port) or the app's scheme, for the headline. */
  returnsTo: string | null;
  /**
   * Where the code goes, in full: the redirect URI of this request, as Allow will cover it
   * (issue #145: a consent covers only the return addresses the person was shown).
   */
  returnAddress: string | null;
  returnKind: ReturnKind | null;
  /**
   * The code goes somewhere other than the publisher's origin (for a CIMD client that can
   * only be this computer or an app: other origins are refused, N11). Shown prominently.
   */
  returnsElsewhere: boolean;
}

/**
 * Who is asking (security review L5, second review N11). A client identified by a Client
 * ID Metadata Document (its client id is an https URL Shoko fetched) has a verified
 * publisher: that host. Any https host can publish a document and call itself "Claude",
 * so the self-asserted name leads the headline only for a known publisher
 * (OAUTH_KNOWN_PUBLISHERS: claude.ai, chatgpt.com, ...); for any other host the headline
 * names the host and the name is a secondary, unverified label. A client from dynamic
 * registration has no publisher: the headline leads with where it returns to, or "an
 * application". When the code returns somewhere other than the publisher (a program on
 * this computer, an app), that is flagged so the page can show it prominently.
 */
export function describeClient(input: {
  clientId: string;
  clientName: string | null | undefined;
  redirectUri: string | null | undefined;
  /** Hosts whose own client names are trusted (exact host match, no port). */
  knownPublishers: readonly string[];
}): ClientDescription {
  const returnsTo = redirectLabel(input.redirectUri);
  const returnAddress = returnsTo ? (input.redirectUri ?? null) : null;
  const kind = input.redirectUri ? returnKind(input.redirectUri) : null;
  const name = input.clientName?.trim() || null;
  const publisher = input.clientId.startsWith("https://") ? hostOf(input.clientId) : null;
  if (publisher) {
    const known = input.knownPublishers.includes(publisher.toLowerCase());
    return {
      headline: known
        ? `Allow ${name ? `${name} from ${publisher}` : publisher} to search your libraries?`
        : `Allow an application from ${publisher} to search your libraries?`,
      publisher,
      knownPublisher: known,
      unverifiedName: known ? null : name,
      returnsTo,
      returnAddress,
      returnKind: kind,
      returnsElsewhere: Boolean(
        input.redirectUri && !sameOrigin(input.redirectUri, input.clientId),
      ),
    };
  }
  return {
    headline: `Allow ${returnsTo ? `an application at ${returnsTo}` : "an application"} to search your libraries?`,
    publisher: null,
    knownPublisher: false,
    unverifiedName: name,
    returnsTo,
    returnAddress,
    returnKind: kind,
    returnsElsewhere: false,
  };
}

function sameOrigin(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin !== "null" && x.origin === y.origin;
  } catch {
    return false;
  }
}
