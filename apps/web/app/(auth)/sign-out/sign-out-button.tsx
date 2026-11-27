"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@shoko/auth/client";
import { Button, type ButtonProps } from "@shoko/ui";

/** Said when the session could not be ended: the person is still signed in. */
export const SIGN_OUT_FAILED = "Could not sign out. You are still signed in. Try again.";

/**
 * Ends the session, then shows the sign-in page. Only then: if the server did not confirm
 * (an error answer, or it could not be reached), the session is still good, so the person
 * stays where they are, is told so, and can press again. Leaving for the sign-in page would
 * tell them they are signed out while the next person at this browser can open the dashboard.
 */
export function SignOutButton(props: Omit<ButtonProps, "onClick">) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <>
      <Button
        {...props}
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setFailed(false);
          const { error } = await authClient.signOut();
          if (error) {
            setPending(false);
            setFailed(true);
            return;
          }
          router.replace("/sign-in");
          router.refresh();
        }}
      >
        {pending ? "Signing out" : "Sign out"}
      </Button>
      {failed ? (
        <p role="alert" className="text-xs font-semibold">
          {SIGN_OUT_FAILED}
        </p>
      ) : null}
    </>
  );
}
