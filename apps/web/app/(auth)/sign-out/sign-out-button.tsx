"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@shoko/auth/client";
import { Button, type ButtonProps } from "@shoko/ui";

/** The server says the session is still there. */
export const SIGN_OUT_FAILED = "Could not sign out. You are still signed in. Try again.";
/** Neither the sign-out nor the look at the session got an answer. */
export const SIGN_OUT_UNCONFIRMED = "Could not confirm that you are signed out. Try again.";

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

  /** Whether the session is gone: true, false, or null when the server could not say. */
  async function signedOut(): Promise<boolean | null> {
    const { error } = await authClient.signOut();
    if (!error) return true;
    const { data, error: unanswered } = await authClient.getSession();
    if (unanswered) return null;
    return data === null;
  }

  return (
    <>
      <Button
        {...props}
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setFailure(null);
          const gone = await signedOut();
          if (!gone) {
            setPending(false);
            setFailure(gone === null ? SIGN_OUT_UNCONFIRMED : SIGN_OUT_FAILED);
            return;
          }
          router.replace("/sign-in");
          router.refresh();
        }}
      >
        {pending ? "Signing out" : "Sign out"}
      </Button>
      {failure ? (
        <p role="alert" className="text-xs font-semibold">
          {failure}
        </p>
      ) : null}
    </>
  );
}
