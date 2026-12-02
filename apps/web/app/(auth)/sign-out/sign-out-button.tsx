"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient, reasonFor, SERVER_UNREACHABLE, type ClientError } from "@shoko/auth/client";
import { Button, type ButtonProps } from "@shoko/ui";

/** Only one reason is worth telling here; a server's own text for a failed sign-out is not. */
const why = (error: ClientError) =>
  error.code === SERVER_UNREACHABLE ? ` ${reasonFor(error)}` : "";

/** The server says the session is still there. */
export const signOutFailed = (error: ClientError) =>
  `Could not sign out.${why(error)} You are still signed in. Try again.`;
/** Neither the sign-out nor the look at the session got an answer. */
export const signOutUnconfirmed = (error: ClientError) =>
  `Could not confirm that you are signed out.${why(error)} Try again.`;

/**
 * Ends the session, then shows the sign-in page. Only when it is known to be ended: leaving
 * for the sign-in page with the session still good would tell the person they are signed out
 * while the next person at this browser can open the dashboard.
 *
 * An error answer does not say which way it went (the sign-out can reach the server and its
 * answer be lost), so the server is asked whether a session is left. None: signed out, go on.
 * One: still signed in, say so. No answer to that either: say that it could not be confirmed.
 * Pressing again is always safe: signing out without a session succeeds.
 */
export function SignOutButton(props: Omit<ButtonProps, "onClick">) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  /** Null when the session is gone; otherwise what to tell the person. */
  async function signOut(): Promise<string | null> {
    const { error } = await authClient.signOut();
    if (!error) return null;
    const { data, error: unanswered } = await authClient.getSession();
    if (unanswered) return signOutUnconfirmed(unanswered);
    return data === null ? null : signOutFailed(error);
  }

  return (
    // The message stands under the button, on the side the button is on (in a page header
    // that is the right; on the sign-out page the button spans the width).
    <div className="flex min-w-0 flex-col items-end gap-2">
      <Button
        {...props}
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setFailure(null);
          const problem = await signOut();
          if (problem) {
            setPending(false);
            setFailure(problem);
            return;
          }
          router.replace("/sign-in");
          router.refresh();
        }}
      >
        {pending ? "Signing out" : "Sign out"}
      </Button>
      {failure ? (
        <p role="alert" className="max-w-narrow text-right text-xs font-semibold">
          {failure}
        </p>
      ) : null}
    </div>
  );
}
