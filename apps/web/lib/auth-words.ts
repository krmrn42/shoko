/**
 * A form's own words for what the server can answer it with, where they are better than the
 * general ones (`OWN_WORDS` of `@shoko/auth/client`). Kept apart from the forms so that
 * `apps/web/test/auth-form-words.test.ts` can hold them against the real endpoints' answers.
 */

export const SIGN_UP_FAILED = "Could not create the account. Try again.";
export const SIGN_UP_WORDS = {
  // What the server says to a name it cannot store or an address that is not one.
  VALIDATION_ERROR:
    "Check your name and email address: a name of up to 80 characters and a full address, like name@company.com.",
};
