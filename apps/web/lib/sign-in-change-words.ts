import type { SignInChangeNotice } from "./dashboard/account";

/**
 * What "Ways to sign in" says after a change went through (issue #87): what was done, and,
 * about the email, exactly what the server did with it. The page never says "we emailed
 * you" for an email that was not sent (journey test of PR #97).
 */
export type SignInChangeKind = "remove" | "allow" | "sign-out";

const DONE: Record<SignInChangeKind, (label: string) => string> = {
  remove: (label) => `Removed ${label}. Every other browser was signed out.`,
  allow: (label) => `Allowed ${label} again. It is added back the next time it signs in.`,
  "sign-out": () => "Every other browser was signed out.",
};

const EMAILED: Record<Exclude<SignInChangeNotice, null>, string> = {
  sent: " We emailed you about it.",
  "not-sent-many":
    " We did not email you about it: changes like this were made many times this hour.",
  failed: " We could not send the email about it.",
};

/** The result line. `notice` is null for a change nobody is emailed about. */
export function signInChangeDone(
  kind: SignInChangeKind,
  label: string,
  notice: SignInChangeNotice,
): string {
  return `${DONE[kind](label)}${notice ? EMAILED[notice] : ""}`;
}
