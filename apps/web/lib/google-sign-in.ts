/**
 * Sign-in with Google (issue #62): what the sign-in and sign-up pages say when Google or
 * Shoko refused, by the `error` code the callback puts in the URL. Only codes are read: the
 * URL's `error_description` is whatever the link's author wrote, so it is never shown.
 *
 * Only errors of the Google flow arrive here: the button names this page as the place to
 * return to, and /auth-error sends on the callback's errors that had no such place (a stale
 * or missing state). Errors of the authorization server for applications never do (see
 * `auth-error.ts`). Every code of the flow has words here, with a fallback for the ones
 * Better Auth may add. A deployment without a Google client says nothing of Google.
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
  // True for every refused case: another provider's mailbox, and Google's own
  // googlemail.com, which Google's rule does not name (google.ts).
  google_not_authoritative: {
    title: "Shoko cannot accept this address through Google.",
    detail:
      "Continue with Google works for addresses that end in @gmail.com and for Google Workspace accounts. This Google account is neither, so sign in or create your account with this email address and a password instead.",
  },
  google_address_changed: {
    title: "This Google account no longer matches your Shoko account.",
    detail:
      "The email address of this Google account is not the address of the Shoko account it used to open. Sign in to that account with its email address and password; Forgot password sets one if you have none. Or create a Shoko account with the Google account's present address: once that address is verified, Continue with Google opens the new account.",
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

/** A callback opened twice, after 5 minutes at Google, or in a browser that did not start it. */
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

/**
 * What the sign-in page says for a `notice` code (not an error: nothing was refused).
 * `verification_link`: a verification link that signed nobody in. One text, true whatever
 * the reason (used, expired, altered, or the address was verified another way), so the
 * page says nothing about whether an account exists or what state it is in.
 */
export function signInNotice(code: string | null | undefined): GoogleSignInError | null {
  if (code !== "verification_link") return null;
  return {
    title: "That verification link did not sign you in.",
    detail:
      "A link works once, for 24 hours, and only exactly as we sent it. Sign in below; if the address still needs verifying, sign-in offers to send a new link.",
  };
}

/**
 * What Settings says after a Google sign-in that moved the Google account here from another
 * Shoko account (the address of the Google account changed; @shoko/auth, google.ts).
 */
export const GOOGLE_MOVED_NOTICE: GoogleSignInError = {
  title: "Continue with Google now opens this account.",
  detail:
    "Your Google account's email address changed, and a Shoko account belongs to its address. Your other Shoko account, the one for the earlier address, is unchanged but no longer opens with Google: sign in to it with that email address and its password. If it has no password, use Forgot password on the sign-in page; we emailed that address how.",
};

/** Query parameters added on the way back to the page; dropped when its query is carried on. */
export const GOOGLE_ERROR_PARAMS: readonly string[] = ["error", "error_description", "notice"];

/** `params` without the callback's error parameters. */
export function withoutGoogleError<T>(params: Record<string, T>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(params).filter(([key]) => !GOOGLE_ERROR_PARAMS.includes(key)),
  );
}
