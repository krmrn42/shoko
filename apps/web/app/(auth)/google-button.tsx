"use client";

import { useEffect, useRef, useState } from "react";
import { isSafeUrlScheme } from "@better-auth/core/utils/url";
import { SERVER_UNREACHABLE, authClient, wordsFor } from "@shoko/auth/client";
import { GOOGLE_ERROR_PARAMS, singleFlight } from "../../lib/google-sign-in";
import { rememberedSignupSource } from "../../lib/signup-source";
import { GoogleButtonView } from "./google-button-view";

/** Said when the trip could not start and the server gave no better reason. */
export const GOOGLE_UNREACHED = "Could not reach Google. Try again.";
/**
 * How long the button waits for the browser to leave for Google before it is usable again.
 * The browser tells a page nothing when its navigation is stopped (Stop, Escape) or never
 * completes, so without this the button would stay disabled until a reload.
 */
export const GOOGLE_TRIP_PATIENCE_MS = 20_000;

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
  const [flight] = useState(singleFlight);
  // Which press the state belongs to: an answer to an earlier one changes nothing.
  const attempt = useRef(0);
  // Still here long after the trip started (the person stopped the navigation, or it never
  // completed): usable again, with nothing to report.
  const patience = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearTimeout(patience.current ?? undefined), []);

  // The browser can show this page again as it was left (Back from Google, from its
  // back-forward cache): it would still say "Going to Google". Start afresh.
  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      if (!event.persisted) return;
      clearTimeout(patience.current ?? undefined);
      attempt.current++;
      flight.finish();
      setPending(false);
    }
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [flight]);

  /** Asks the server to start the trip; the reason it did not start, or null when it did. */
  async function start(): Promise<string | null> {
    // Back to this page as it is (its `next` and any authorization query), minus an
    // earlier attempt's error.
    const query = new URLSearchParams(window.location.search);
    for (const name of GOOGLE_ERROR_PARAMS) query.delete(name);
    const signupSource = source ?? rememberedSignupSource();
    // The return path is this page's fixed path; its query (which may hold an application's
    // authorization request, with a `state` of any shape and length) travels separately and
    // is put back by the server, so it never has to pass as a redirect target.
    const { data, error } = await authClient.signIn.social({
      provider: "google",
      callbackURL: next,
      errorCallbackURL: window.location.pathname,
      ...((query.size ? { returnQuery: query.toString() } : {}) as object),
      // Optional first-touch source, as the sign-up form sends it; the server checks it
      // again and carries it through the trip to Google.
      ...((signupSource ? { signupSource } : {}) as object),
    });
    if (error) {
      // The server's own words when it answered (a limit, a refusal); otherwise ours.
      return error.code === SERVER_UNREACHABLE
        ? GOOGLE_UNREACHED
        : wordsFor(error, GOOGLE_UNREACHED);
    }
    // The client sends the browser to `url` itself, on exactly this condition (better-auth's
    // `redirectPlugin`). An answer that does not meet it starts no trip, whatever its status.
    const answer = data as { url?: string; redirect?: boolean } | null;
    const leaving = Boolean(answer?.url && answer.redirect && isSafeUrlScheme(answer.url));
    return leaving ? null : GOOGLE_UNREACHED;
  }

  async function onClick() {
    // A second activation before the button is drawn disabled sends nothing.
    if (!flight.start()) return;
    const mine = ++attempt.current;
    setPending(true);
    setError(null);
    // Every way the trip can fail to start ends here with the button usable again: an error
    // answer, a request that never arrived, or anything thrown on the way.
    const failure = await start().catch(() => GOOGLE_UNREACHED);
    if (mine !== attempt.current) return;
    // Started: the browser is already on its way to Google, and the button stays as it is.
    if (failure === null) {
      patience.current = setTimeout(() => {
        if (mine !== attempt.current) return;
        flight.finish();
        setPending(false);
      }, GOOGLE_TRIP_PATIENCE_MS);
      return;
    }
    flight.finish();
    setPending(false);
    setError(failure);
  }

  return <GoogleButtonView pending={pending} error={error} onClick={onClick} />;
}
