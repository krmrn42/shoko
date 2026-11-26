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
 * The codes are the ones in the installed packages; `apps/web/test/auth-error.test.ts` reads
 * them from the package source and fails when one has no entry here. Any other code gets a
 * fallback that names neither Google nor an application. `error_description` is never shown.
 */

export interface AuthErrorText {
  title: string;
  detail: string;
}

export type AuthError =
  | { kind: "sign-in"; code: string }
  | ({ kind: "application" } & AuthErrorText)
  | ({ kind: "unknown" } & AuthErrorText);

const START_AGAIN = "Start again from the application you were connecting.";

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

/** What /auth-error does with an `error` code. */
export function authErrorFor(code: string | null | undefined): AuthError {
  if (code && SIGN_IN.has(code)) return { kind: "sign-in", code };
  if (code && Object.hasOwn(APPLICATION, code))
    return { kind: "application", ...APPLICATION[code]! };
  return { kind: "unknown", ...UNKNOWN };
}

/** For the test that every code of the installed packages is decided here. */
export const AUTH_ERROR_CODES = {
  application: Object.keys(APPLICATION),
  signIn: [...SIGN_IN],
};
