"use client";

import { useState } from "react";
import { authClient } from "@shoko/auth/client";
import { GoogleSignInButton, Notice } from "@shoko/ui";
import { GOOGLE_ERROR_PARAMS } from "@/lib/google-sign-in";
import { rememberedSignupSource } from "@/lib/signup-source";

/**
 * "Continue with Google" on sign-in and sign-up (issue #62), shown only when the deployment
 * has a Google client. One button for both: Google says who the person is, and Shoko opens
 * their account or makes one. The browser goes to Google and comes back to `next`; a
 * refusal or a cancel comes back to this page with an `error` code, which the page explains.
 * During an MCP authorization the client plugin sends the page's signed query along, and the
 * server continues to the consent page instead of `next`.
 *
 * The button itself is Google's standard one (D21a, issue #86): its look comes from Google's
 * branding guidelines, not from Shoko's design system, so it keeps its own width and is
 * centred, and its words never change. "Going to Google" is said beside it instead.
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

  async function onClick() {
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
      setPending(false);
      setError(error.message ?? "Could not reach Google. Try again.");
    }
  }

  return (
    <div className="space-y-5">
      {error ? <Notice tone="error" title={error} /> : null}
      <div className="flex flex-col items-center">
        <GoogleSignInButton onClick={onClick} disabled={pending} aria-busy={pending} />
        <p role="status" className="text-xs text-muted">
          {pending ? <span className="mt-2 block">Going to Google</span> : null}
        </p>
      </div>
      <div className="flex items-center gap-3 text-xs text-muted" role="separator">
        <span className="h-px flex-1 border-t border-line" />
        or
        <span className="h-px flex-1 border-t border-line" />
      </div>
    </div>
  );
}
