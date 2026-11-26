/**
 * Sign-in with Google (issue #62): what the sign-in and sign-up pages say when Google or
 * Shoko refused, by the `error` code the callback puts in the URL. Only codes are read: the
 * URL's `error_description` is whatever the link's author wrote, so it is never shown.
 *
 * Every error Better Auth answers with a redirect of its own also lands on the sign-in page
 * (`onAPIError.errorURL` in @shoko/auth), so every code gets words here: the ones listed,
 * and a fallback for any other. A deployment without a Google client says nothing of Google.
 */
export interface GoogleSignInError {
  title: string;
  detail: string;
}

const MESSAGES: Record<string, GoogleSignInError> = {
  // Google's own answer when the person presses Cancel there.
  access_denied: {
    title: "Sign-in with Google was cancelled.",
    detail: "Nothing was created. Try again, or use your email and password.",
  },
  // Shoko's gate (@shoko/auth, google.ts).
  google_email_not_verified: {
    title: "Google has not verified this email address.",
    detail:
      "Shoko signs you in with Google only for an address Google has verified. Verify it in your Google account, or create a Shoko account with your email and a password.",
  },
  google_address_refused: {
    title: "Shoko cannot use this email address.",
    detail:
      "An address can have at most 254 characters and no accented or non-English letters. Choose another Google account, or create an account with a different address.",
  },
  google_not_authoritative: {
    title: "Google cannot vouch for this email address.",
    detail:
      "Continue with Google works for Gmail addresses and for Google Workspace accounts. This Google account uses an address from another email provider, so sign in or create your account with that email address and a password instead.",
  },
  google_sign_in_in_progress: {
    title: "Sign-in with Google was started twice.",
    detail: "Nothing was lost. Press Continue with Google once more.",
  },
  too_many_signups: {
    title: "Too many accounts were created from your network.",
    detail: "Nothing was created. Try again in an hour.",
  },
  // Better Auth: an account at this address that nobody verified and that holds data.
  account_not_linked: {
    title: "This address has a Shoko account that is waiting for email verification.",
    detail:
      "Use Forgot password to choose a password for it. After that, Continue with Google opens the same account.",
  },
};

/** A callback opened twice, after 10 minutes, or in a browser that did not start it. */
const STALE: GoogleSignInError = {
  title: "That sign-in link was already used or has expired.",
  detail: "Nothing was created. Press Continue with Google to start again.",
};
for (const code of ["state_mismatch", "state_not_found", "please_restart_the_process"]) {
  MESSAGES[code] = STALE;
}

/** Without a Google client: whatever the code, no word of Google. */
const WITHOUT_GOOGLE: GoogleSignInError = {
  title: "That link did not work.",
  detail: "Nothing was changed. Try again below.",
};

const FALLBACK: GoogleSignInError = {
  title: "Sign-in with Google did not work.",
  detail: "Nothing was created. Try again, or use your email and password.",
};

/**
 * The message for an `error` code on the sign-in or sign-up page; null when there is no
 * error. `google` is whether the deployment has a Google client.
 */
export function googleSignInError(
  code: string | null | undefined,
  google = true,
): GoogleSignInError | null {
  if (!code) return null;
  if (!google) return WITHOUT_GOOGLE;
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code]! : FALLBACK;
}

/** Query parameters the callback adds on failure; dropped when a page carries its query on. */
export const GOOGLE_ERROR_PARAMS: readonly string[] = ["error", "error_description"];

/** `params` without the callback's error parameters. */
export function withoutGoogleError<T>(params: Record<string, T>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(params).filter(([key]) => !GOOGLE_ERROR_PARAMS.includes(key)),
  );
}
