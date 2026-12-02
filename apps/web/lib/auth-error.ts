/**
 * Where Better Auth sends a browser when it has an error and no better place for it
 * (`onAPIError.errorURL` in @shoko/auth points at /auth-error): what the page says, by the
 * `error` code. Two things send people there, and they must not be confused (second review
 * of issue #62, N2):
 *
 * - the OAuth authorization server, when an application asks to connect with a request that
 *   cannot be answered at the application's own address (@better-auth/oauth-provider:
 *   unknown client, a redirect address that is not the client's, and so on). The person was
 *   connecting an application, signed in or not, and must be told so;
 * - the sign-in provider's callback, when it cannot tell which sign-in it belongs to (no
 *   state, a stale or foreign one) or the client gave it no page to return to. Those go on to
 *   the sign-in page, which has the words for them.
 *
 * `apps/web/test/auth-error.test.ts` reads the codes the installed packages name as literals
 * and fails when one has no entry here. That cannot find every code: the authorization
 * server also relays codes it computes (from a `request=` object, say), so the standard
 * OAuth and OpenID Connect ones are listed by hand, and a code that is on no list gets the
 * application wording when the authorization server marked the redirect as its own
 * (`from=application`), otherwise a fallback that names neither Google nor an application.
 * `error_description` is never shown. An application error shows its code when it is one
 * listed here (issue #113), so a person can quote it; no other text of the request is shown.
 */

export interface AuthErrorText {
  title: string;
  detail: string;
}

export type AuthError =
  | { kind: "sign-in"; code: string }
  /**
   * `code` is the error code the page shows, so a person can quote it: only a code listed
   * here, never text from the request (null for an unlisted one).
   */
  | ({ kind: "application"; code: string | null } & AuthErrorText)
  | ({ kind: "unknown" } & AuthErrorText);

const START_AGAIN = "Go back to the application and connect again.";

/** @better-auth/oauth-provider, `getErrorURL(ctx, "<code>", …)`, and RFC 6749 codes it relays. */
const APPLICATION: Record<string, AuthErrorText> = {
  invalid_client: {
    title: "Shoko does not know this application.",
    detail: `The application that asked to connect is not registered with Shoko, or its registration was removed. ${START_AGAIN} If it keeps happening, remove Shoko from the application and add it again.`,
  },
  client_disabled: {
    title: "This application is switched off.",
    detail:
      "The application that asked to connect has been disabled in Shoko, so it cannot connect.",
  },
  unauthorized_client: {
    title: "This application may not connect this way.",
    detail: `The application asked for a kind of connection it is not registered for. ${START_AGAIN}`,
  },
  invalid_redirect: {
    title: "The application gave an address Shoko does not trust.",
    detail:
      "The application asked Shoko to send you back to an address that is not registered for it, so Shoko stopped. Nothing was connected. If you followed a link someone sent you, do not use it again.",
  },
  invalid_request: {
    title: "The application's request to connect was not valid.",
    detail: `Shoko could not read the request the application sent. Nothing was connected. ${START_AGAIN}`,
  },
  invalid_request_object: {
    title: "The application's request to connect was not valid.",
    detail: `Shoko could not read the request the application sent. Nothing was connected. ${START_AGAIN}`,
  },
  invalid_scope: {
    title: "The application asked for access Shoko does not offer.",
    detail: `Nothing was connected. ${START_AGAIN}`,
  },
  invalid_target: {
    title: "The application did not say what it wants to connect to.",
    detail: `Nothing was connected. ${START_AGAIN}`,
  },
  unsupported_response_type: {
    title: "The application asked to connect in a way Shoko does not support.",
    detail: `Nothing was connected. ${START_AGAIN}`,
  },
  // RFC 9101 and OpenID Connect codes the authorization server relays for requests it does
  // not take (`request=`, `request_uri=`, registration by request).
  request_not_supported: {
    title: "The application asked to connect in a way Shoko does not support.",
    detail: `Nothing was connected. ${START_AGAIN}`,
  },
  request_uri_not_supported: {
    title: "The application asked to connect in a way Shoko does not support.",
    detail: `Nothing was connected. ${START_AGAIN}`,
  },
  registration_not_supported: {
    title: "The application asked to connect in a way Shoko does not support.",
    detail: `Nothing was connected. ${START_AGAIN}`,
  },
  invalid_request_uri: {
    title: "The application's request to connect was not valid.",
    detail: `Shoko could not read the request the application sent. Nothing was connected. ${START_AGAIN}`,
  },
  login_required: {
    title: "The application was not connected.",
    detail: `The application asked to connect without showing you a sign-in page, and you are not signed in. ${START_AGAIN}`,
  },
  consent_required: {
    title: "The application was not connected.",
    detail: `The application asked to connect without asking you, and you have not allowed it yet. ${START_AGAIN}`,
  },
  interaction_required: {
    title: "The application was not connected.",
    detail: `The application asked to connect without showing you a page, and one is needed. ${START_AGAIN}`,
  },
  account_selection_required: {
    title: "The application was not connected.",
    detail: `The application asked to connect without showing you a page, and one is needed. ${START_AGAIN}`,
  },
  temporarily_unavailable: {
    title: "Shoko could not connect the application.",
    detail: `Something failed on our side. Nothing was connected. ${START_AGAIN}`,
  },
  unsupported_prompt_select_account: {
    title: "The application asked to connect in a way Shoko does not support.",
    detail: `Nothing was connected. ${START_AGAIN}`,
  },
  access_denied: {
    title: "The application was not connected.",
    detail: "Access was not allowed, so the application cannot read anything in Shoko.",
  },
  server_error: {
    title: "Shoko could not connect the application.",
    detail: `Something failed on our side. Nothing was connected. ${START_AGAIN}`,
  },
};

/**
 * The sign-in provider's callback (better-auth: `OAUTH_CALLBACK_ERROR_CODES`, the state
 * errors, and what `handleOAuthUserInfo` answers), plus the refusals of Shoko's gate.
 */
const SIGN_IN = new Set([
  "state_not_found",
  "state_mismatch",
  "state_invalid",
  "state_generation_error",
  "please_restart_the_process",
  "invalid_callback_request",
  "internal_server_error",
  "no_code",
  "oauth_provider_not_found",
  "issuer_missing",
  "issuer_mismatch",
  "invalid_code",
  "nonce_binding_missing",
  "unable_to_get_user_info",
  "no_callback_url",
  "unable_to_link_account",
  "email_does_not_match",
  "account_already_linked_to_different_user",
  "email_not_found",
  "email_not_verified",
  "account_not_linked",
  "signup_disabled",
  "unable_to_create_user",
  "unable_to_create_session",
  "unable_to_update_account",
  "google_email_not_verified",
  "google_address_refused",
  "google_not_authoritative",
  "google_sign_in_in_progress",
  "google_address_changed",
  "too_many_signups",
  "provider_not_allowed",
]);

const UNKNOWN: AuthErrorText = {
  title: "That link did not work.",
  detail:
    "Nothing was changed. If you were signing in, start again from the sign-in page. If you were connecting an application, start again from the application.",
};

/** For a code this file does not list, when the authorization server says it sent it. */
const UNKNOWN_APPLICATION: AuthErrorText = {
  title: "The application could not be connected.",
  detail: `The application's request to connect was not accepted. Nothing was connected. ${START_AGAIN}`,
};

/**
 * What /auth-error does with an `error` code. `from` is the `from` query parameter:
 * @shoko/auth adds `from=application` to the redirects of the `/oauth2/*` endpoints, so a
 * code not listed here still gets the application wording. Anyone can write that parameter;
 * it chooses between fixed texts and nothing else.
 */
export function authErrorFor(code: string | null | undefined, from?: string | null): AuthError {
  if (code && Object.hasOwn(APPLICATION, code))
    return { kind: "application", code, ...APPLICATION[code]! };
  if (from === "application") return { kind: "application", code: null, ...UNKNOWN_APPLICATION };
  if (code && SIGN_IN.has(code)) return { kind: "sign-in", code };
  return { kind: "unknown", ...UNKNOWN };
}

/** For the test that every code of the installed packages is decided here. */
export const AUTH_ERROR_CODES = {
  application: Object.keys(APPLICATION),
  signIn: [...SIGN_IN],
};
