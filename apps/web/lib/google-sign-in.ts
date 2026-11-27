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
  // Its owner removed this Google account in Settings (@shoko/auth, identities.ts).
  google_identity_removed: {
    title: "This Google account was removed from your Shoko account.",
    detail:
      "Someone signed in to the Shoko account for this email address and removed this Google account from its ways to sign in. Sign in with the account's password or with another Google account that holds this address. To use this one again, open Settings, then Account, find it under Ways to sign in, and press Allow again.",
  },
  // The account holds as many Google accounts as it can, or took as many in an hour as it
  // accepts (@shoko/auth, identities.ts).
  google_too_many_accounts: {
    title: "This Shoko account already has 10 Google accounts.",
    detail:
      "A Shoko account can be opened by at most 10 Google accounts, so this one was not added. Sign in with the account's password or with one of those Google accounts, remove one that is no longer used under Settings, Account, Ways to sign in, then press Continue with Google again.",
  },
  google_too_many_added: {
    title: "Too many Google accounts were added to this Shoko account in the last hour.",
    detail:
      "A Shoko account accepts 10 newly added Google accounts an hour, so this one was not added. Try again in an hour, or sign in with the account's password or a Google account it already has.",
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

/** Every code of the Google flow that has words of its own on the sign-in page. */
export const GOOGLE_FLOW_ERROR_CODES: readonly string[] = Object.keys(MESSAGES);

/**
 * The same codes when they come back to SETTINGS, from "Continue with Google" pressed to
 * confirm a change to the ways to sign in (issue #87). The person is signed in and has an
 * account, so the sign-in page's words ("nothing was created", "create an account", "use
 * your email and password") would be wrong: here nothing was CHANGED, they are still signed
 * in, and the next step is another Google account from the list. Every code above has its
 * own words here (a test fails on one that has none).
 */
const CHOOSE_ANOTHER =
  "Nothing was changed and you are still signed in. To confirm, open the confirmation again below (Remove, Allow again or Sign out everywhere else), press Continue with Google and choose another Google account listed under Ways to sign in.";
const SAME_AGAIN =
  "Nothing was changed and you are still signed in. To confirm, open the confirmation again below (Remove, Allow again or Sign out everywhere else) and press Continue with Google.";
const CONFIRMATION_MESSAGES: Record<string, GoogleSignInError> = {
  access_denied: {
    title: "You cancelled at Google.",
    detail: SAME_AGAIN,
  },
  google_too_many_accounts: {
    title: "That Google account is not one of this account's, and the account cannot take more.",
    detail: `A Shoko account can be opened by at most 10 Google accounts. ${CHOOSE_ANOTHER}`,
  },
  google_too_many_added: {
    title: "That Google account is not one of this account's, and too many were added this hour.",
    detail: CHOOSE_ANOTHER,
  },
  google_email_not_verified: {
    title: "Google has not verified that Google account's email address.",
    detail: `So it cannot confirm this for you. ${CHOOSE_ANOTHER}`,
  },
  google_address_refused: {
    title: "Shoko cannot use that Google account's email address.",
    detail: CHOOSE_ANOTHER,
  },
  google_not_authoritative: {
    title: "That Google account cannot sign in to Shoko.",
    detail: `Continue with Google works for addresses that end in @gmail.com and for Google Workspace accounts. ${CHOOSE_ANOTHER}`,
  },
  google_address_changed: {
    title: "That Google account no longer matches the Shoko account it used to open.",
    detail: `Its email address changed at Google. ${CHOOSE_ANOTHER}`,
  },
  google_identity_removed: {
    title: "That Google account was removed from this Shoko account.",
    detail: `A removed Google account cannot confirm a change. ${CHOOSE_ANOTHER}`,
  },
  google_sign_in_in_progress: {
    title: "Sign-in with Google was started twice.",
    detail: SAME_AGAIN,
  },
  too_many_signups: {
    title: "That Google account has no Shoko account.",
    detail: `It is not one of this account's ways to sign in. ${CHOOSE_ANOTHER}`,
  },
  provider_not_allowed: {
    title: "That way of signing in is not available.",
    detail: CHOOSE_ANOTHER,
  },
  account_not_linked: {
    title: "That Google account belongs to another address.",
    detail: `Its address has a Shoko account of its own that is waiting for email verification. ${CHOOSE_ANOTHER}`,
  },
};
for (const code of ["state_mismatch", "state_not_found", "please_restart_the_process"]) {
  CONFIRMATION_MESSAGES[code] = {
    title: "That trip to Google was already used or has expired.",
    detail: SAME_AGAIN,
  };
}
export const GOOGLE_CONFIRMATION_FALLBACK: GoogleSignInError = {
  title: "Confirming with Google did not work.",
  detail: SAME_AGAIN,
};

/** The message for an `error` code that came back to Settings; null when there is none. */
export function googleConfirmationError(code: string | null | undefined): GoogleSignInError | null {
  if (!code) return null;
  return Object.hasOwn(CONFIRMATION_MESSAGES, code)
    ? CONFIRMATION_MESSAGES[code]!
    : GOOGLE_CONFIRMATION_FALLBACK;
}

/**
 * What Settings says after a Google sign-in that moved the Google account here from another
 * Shoko account (the address of the Google account changed; @shoko/auth, google.ts).
 */
export const GOOGLE_MOVED_NOTICE: GoogleSignInError = {
  title: "Continue with Google now opens this account.",
  detail:
    "Your Google account's email address changed, and a Shoko account belongs to its address. Your other Shoko account, the one for the earlier address, is unchanged but no longer opens with this Google account: sign in to it with that email address and its password. If it has no password, use Forgot password on the sign-in page; we emailed that address how.",
};

/** Query parameters added on the way back to the page; dropped when its query is carried on. */
export const GOOGLE_ERROR_PARAMS: readonly string[] = ["error", "error_description", "notice"];

/** `params` without the callback's error parameters. */
export function withoutGoogleError<T>(params: Record<string, T>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(params).filter(([key]) => !GOOGLE_ERROR_PARAMS.includes(key)),
  );
}

/**
 * One trip to Google at a time. `start()` answers true to the first caller and false to every
 * other until `finish()`. The button is disabled while it waits, but a second activation can
 * arrive before the page has drawn that (a double click, Enter held down), and must not send
 * a second request: each one would begin another sign-in state on the server.
 */
export function singleFlight(): { start: () => boolean; finish: () => void } {
  let busy = false;
  return {
    start() {
      if (busy) return false;
      busy = true;
      return true;
    },
    finish() {
      busy = false;
    },
  };
}
