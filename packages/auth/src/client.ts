"use client";

import { createAuthClient } from "better-auth/react";
import { organizationClient } from "better-auth/client/plugins";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";

/** The `code` of the error a call gets when its request never reached the server. */
export const SERVER_UNREACHABLE = "SERVER_UNREACHABLE";
/** What a form shows for it, unless it has better words of its own. */
export const SERVER_UNREACHABLE_MESSAGE = "Could not reach the server. Try again.";

/**
 * `fetch`, except that a request which could not be sent or answered (offline, a dropped
 * connection, a blocked request: `fetch` rejects with a TypeError) comes back as an error
 * answer like any other, with the code `SERVER_UNREACHABLE`. The client's calls then never
 * reject for it, so a form that handles `{ error }` also handles this, instead of staying
 * disabled on "Signing in" with nothing said and an unhandled rejection in the console.
 *
 * Only that: a request someone aborted (`AbortError`) and any other error are thrown on as
 * they are, so a bug is not reported to the person as a network problem.
 *
 * The answer is a 503 made here, not one the server sent. If better-fetch's `retry` is ever
 * configured on this client, it would retry on it like on a real 503.
 */
export async function fetchOrUnreachable(
  send: typeof fetch,
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
): Promise<Response> {
  try {
    return await send(input, init);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return Response.json(
      { code: SERVER_UNREACHABLE, message: SERVER_UNREACHABLE_MESSAGE },
      { status: 503, statusText: "Server unreachable" },
    );
  }
}

/** An error as the client returns it. */
export interface ClientError {
  code?: string;
  status?: number;
  message?: string;
}

/**
 * Whether an error is the server's own answer to the request ("not found", "not yours",
 * "limit reached"): a 4xx. An unreachable server or a 5xx is no answer: the request may or
 * may not have been carried out, and whatever text came with it ("Internal server error")
 * is not for a person to read.
 */
export function isServerAnswer(error: ClientError): boolean {
  return (
    error.code !== SERVER_UNREACHABLE &&
    typeof error.status === "number" &&
    error.status >= 400 &&
    error.status < 500
  );
}

/**
 * Shoko's words for the codes Better Auth answers with. Its own ("Invalid request body.",
 * "Invitation not found!", "Password too short") are written for a developer reading a
 * response, not for the person at the form. A form may have better words for a code in its
 * place (`own` of `wordsFor`); these are what is said otherwise.
 */
export const OWN_WORDS: Readonly<Record<string, string>> = {
  VALIDATION_ERROR: "Check what you entered and try again.",
  INVALID_EMAIL: "Enter a valid email address.",
  INVALID_EMAIL_OR_PASSWORD: "Wrong email or password.",
  PASSWORD_TOO_SHORT: "Use at least 10 characters for the password.",
  PASSWORD_TOO_LONG: "Use 128 characters or fewer for the password.",
  INVALID_TOKEN: "This link no longer works. Ask for a new one.",
  UNAUTHORIZED: "You are signed out. Sign in and try again.",
  INVITATION_NOT_FOUND: "This invitation is no longer open.",
  YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION: "This invitation was sent to another email address.",
  ORGANIZATION_MEMBERSHIP_LIMIT_REACHED: "This organization cannot take more members.",
  EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION:
    "Verify your email address first.",
  USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION: "You are not a member of that organization.",
  ORGANIZATION_NOT_FOUND: "That organization no longer exists.",
  PROVIDER_NOT_FOUND: "Signing in with Google is not available.",
};
/** Better Auth's own rate limit ("Too many requests. Please try again later."), which has no code. */
export const TOO_MANY_ATTEMPTS = "Too many attempts. Wait a minute and try again.";
/**
 * Codes whose message Shoko's server wrote for the person, shown as it is whatever the
 * status (the email one is a 503).
 */
const SHOKO_CODES: ReadonlySet<string> = new Set([
  "EMAIL_NOT_SENT",
  "TOO_MANY_SIGNUPS",
  "TOO_MANY_EMAILS",
  "ALREADY_VERIFIED",
  "SIGN_UP_CHANGED",
  "SIGN_IN_REQUEST_NOT_ALLOWED",
  "EMAIL_NOT_VERIFIED",
  "ORGANIZATION_CHANGED",
  "YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS",
]);

/** The words for an error the server answered with, or undefined when there are none to show. */
function answered(error: ClientError, own: Readonly<Record<string, string>>): string | undefined {
  const code = error.code ?? "";
  const said = (error.message ?? "").trim();
  if (own[code]) return own[code];
  if (SHOKO_CODES.has(code) && said) return said;
  if (OWN_WORDS[code]) return OWN_WORDS[code];
  if (error.status === 429 && !code) return TOO_MANY_ATTEMPTS;
  // A 4xx with a code this table does not know: the server's words, rather than nothing.
  return isServerAnswer(error) && said ? said : undefined;
}

/**
 * Why a call failed, as a sentence a person can read, or "" when nothing useful is known:
 * Shoko's words for the server's answer, "The server could not be reached." when it could
 * not, and nothing for anything else. A control puts this beside what it knows itself
 * ("Could not decline the invitation. … It is still open.").
 */
export function reasonFor(error: ClientError, own: Readonly<Record<string, string>> = {}): string {
  if (error.code === SERVER_UNREACHABLE) return "The server could not be reached.";
  const said = answered(error, own) ?? "";
  if (!said) return "";
  return /[.!?]$/.test(said) ? said : `${said}.`;
}

/**
 * The one message a form shows for a failed call: Shoko's words for the server's answer
 * (`own` first, for the codes this form has better words for), "Could not reach the server.
 * Try again." when it could not be reached, and the form's own `fallback` for anything else.
 * No form reads `error.message` itself, so neither a raw server text ("Internal server
 * error") nor Better Auth's developer wording reaches a person.
 */
export function wordsFor(
  error: ClientError,
  fallback: string,
  own: Readonly<Record<string, string>> = {},
): string {
  if (error.code === SERVER_UNREACHABLE) return SERVER_UNREACHABLE_MESSAGE;
  return answered(error, own) ?? fallback;
}

/**
 * Browser auth client for apps/web. Same-origin, so no baseURL: requests go to
 * /api/auth on whatever host served the page.
 *
 * It never moves the browser itself (issue #494). Better Auth's clients follow every answer
 * that says `{ redirect: true, url }` with a fetch plugin of their own; that plugin is off
 * here, and the code that made the call decides, through `followAuthRedirect` in apps/web.
 * With both, Allow sent the browser to the application's address twice, and an organization
 * switch on the consent page reloaded it, because a call from a page with a signed
 * authorization query that renews the session is answered with where the authorization
 * goes next.
 */
export const authClient = createAuthClient({
  plugins: [organizationClient(), oauthProviderClient()],
  disableDefaultFetchPlugins: true,
  fetchOptions: {
    // The page's `fetch` at the time of the call, not at the time this module loaded.
    customFetchImpl: (input, init) => fetchOrUnreachable(globalThis.fetch, input, init),
  },
});

export const { signIn, signUp, signOut, useSession, organization, useActiveOrganization } =
  authClient;
