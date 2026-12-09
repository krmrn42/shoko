"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { authClient, wordsFor } from "@shoko/auth/client";
import { CONSENT_ORGANIZATION_CHANGED, CONSENT_ORGANIZATION_HEADER } from "@shoko/auth/constants";
import { Button, Notice } from "@shoko/ui";
import { followAuthRedirect } from "../../../lib/auth-redirect";
import { useConsentBusy } from "./consent-busy";

/**
 * Said once the page shows the organization the server holds, after an Allow was refused
 * because the page was showing another: no longer an error, only why Allow is asked again.
 */
export const ORGANIZATION_NOW_SHOWN =
  "The organization shown here changed. Allow again if this is the one you mean.";

/** Said when the session's organization is not the one this page was showing. */
export const ORGANIZATION_CHANGED =
  "The organization changed since this page was shown. Check the one shown now, then allow again.";

export const COULD_NOT_COMPLETE = "Could not complete the request. Try again.";

/**
 * Allow or Deny. Allow names the organization this page shows (`organizationId`, from the
 * server's rendering); the server binds the connection to the session's active organization
 * and refuses when that is another one, so a page that is out of date can never grant an
 * organization the person was not looking at. On that refusal the page is rendered again
 * from the server, and the person allows what they then see.
 */
export function ConsentForm({ organizationId }: { organizationId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The organization this page showed when an Allow was refused for not being the session's.
  const [refusedFor, setRefusedFor] = useState<string | null>(null);
  const [showingAgain, showAgain] = useTransition();
  // An organization switch is under way: wait until the page shows what the server holds.
  const switching = useConsentBusy();
  const waiting = pending !== null || switching || showingAgain;

  async function decide(accept: boolean) {
    setPending(accept ? "allow" : "deny");
    setError(null);
    setRefusedFor(null);
    try {
      // The client plugin sends the signed authorization query from this page's URL.
      const { data, error } = await authClient.oauth2.consent(
        { accept },
        { headers: { [CONSENT_ORGANIZATION_HEADER]: organizationId } },
      );
      // To the application's address, with the code or with "access_denied": once.
      if (!error && followAuthRedirect(data)) return;
      if (error?.code === CONSENT_ORGANIZATION_CHANGED) {
        setRefusedFor(organizationId);
        // Show what the server holds; Allow waits until it is shown.
        showAgain(() => router.refresh());
      } else {
        setError(error ? wordsFor(error, COULD_NOT_COMPLETE) : COULD_NOT_COMPLETE);
      }
    } catch {
      // Anything thrown on the way: nothing was learned, and the buttons must come back.
      setError(COULD_NOT_COMPLETE);
    }
    setPending(null);
  }

  return (
    <div className="space-y-4">
      {error ? <Notice tone="error" title={error} /> : null}
      {refusedFor === null ? null : refusedFor === organizationId ? (
        // Still the page that was refused: the page could not be shown again yet.
        <Notice tone="error" title={ORGANIZATION_CHANGED} />
      ) : (
        // The page now shows what the server holds: nothing is wrong any more.
        <Notice title={ORGANIZATION_NOW_SHOWN} />
      )}
      <div className="flex gap-2">
        <Button variant="primary" onClick={() => decide(true)} disabled={waiting}>
          {pending === "allow" ? "Allowing" : "Allow"}
        </Button>
        <Button variant="secondary" onClick={() => decide(false)} disabled={waiting}>
          {pending === "deny" ? "Denying" : "Deny"}
        </Button>
      </div>
    </div>
  );
}
