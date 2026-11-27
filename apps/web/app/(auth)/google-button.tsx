"use client";

import { useRef, useState } from "react";
import { authClient } from "@shoko/auth/client";
import { GOOGLE_ERROR_PARAMS, singleFlight } from "@/lib/google-sign-in";
import { rememberedSignupSource } from "@/lib/signup-source";
import { GoogleButtonView } from "./google-button-view";

/**
 * "Continue with Google" on sign-in and sign-up (issue #62), shown only when the deployment
 * has a Google client. One button for both: Google says who the person is, and Shoko opens
 * their account or makes one. The browser goes to Google and comes back to `next`; a
 * refusal or a cancel comes back to this page with an `error` code, which the page explains.
 * During an MCP authorization the client plugin sends the page's signed query along, and the
 * server continues to the consent page instead of `next`.
 *
 * How it looks in each state is `GoogleButtonView`.
 */
export function GoogleButton({
  next,
  source = null,
}: {
  next: string;
  /** The page URL's validated `ref`/`utm_source`; else this tab's remembered one. */
  source?: string | null;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flight = useRef(singleFlight()).current;

  async function onClick() {
    // A second activation before the button is drawn disabled sends nothing.
    if (!flight.start()) return;
    setPending(true);
    setError(null);
    // Back to this page as it is (its `next` and any authorization query), minus an
    // earlier attempt's error.
    const query = new URLSearchParams(window.location.search);
    for (const name of GOOGLE_ERROR_PARAMS) query.delete(name);
    const signupSource = source ?? rememberedSignupSource();
    // The return path is this page's fixed path; its query (which may hold an application's
    // authorization request, with a `state` of any shape and length) travels separately and
    // is put back by the server, so it never has to pass as a redirect target.
    const { error } = await authClient.signIn.social({
      provider: "google",
      callbackURL: next,
      errorCallbackURL: window.location.pathname,
      ...((query.size ? { returnQuery: query.toString() } : {}) as object),
      // Optional first-touch source, as the sign-up form sends it; the server checks it
      // again and carries it through the trip to Google.
      ...((signupSource ? { signupSource } : {}) as object),
    });
    // On success the browser is already on its way to Google.
    if (error) {
      flight.finish();
      setPending(false);
      setError(error.message ?? "Could not reach Google. Try again.");
    }
  }

  return <GoogleButtonView pending={pending} error={error} onClick={onClick} />;
}
