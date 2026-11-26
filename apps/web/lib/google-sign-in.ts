/**
 * Sign-in with Google (issue #62): what the sign-in and sign-up pages say when Google or
 * Shoko refused, by the `error` code the callback puts in the URL. Only codes are read: the
 * URL's `error_description` is whatever the link's author wrote, so it is never shown.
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

const FALLBACK: GoogleSignInError = {
  title: "Sign-in with Google did not work.",
  detail: "Nothing was created. Try again, or use your email and password.",
};

/** The message for a Google sign-in `error` code; null when there is no error. */
export function googleSignInError(code: string | null | undefined): GoogleSignInError | null {
  if (!code) return null;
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
