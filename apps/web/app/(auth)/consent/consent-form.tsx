"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient, wordsFor } from "@shoko/auth/client";
import { CONSENT_ORGANIZATION_CHANGED, CONSENT_ORGANIZATION_HEADER } from "@shoko/auth/constants";
import { Button, Notice } from "@shoko/ui";
import { useConsentBusy } from "./consent-busy";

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
  // An organization switch is under way: wait until the page shows what the server holds.
  const switching = useConsentBusy();
  const waiting = pending !== null || switching;

  async function decide(accept: boolean) {
    setPending(accept ? "allow" : "deny");
    setError(null);
    // The client plugin sends the signed authorization query from this page's URL.
    const { data, error } = await authClient.oauth2.consent(
      { accept },
      { headers: { [CONSENT_ORGANIZATION_HEADER]: organizationId } },
    );
    if (error || !data?.url) {
      setPending(null);
      if (error?.code === CONSENT_ORGANIZATION_CHANGED) {
        setError(ORGANIZATION_CHANGED);
        router.refresh();
      } else {
        setError(error ? wordsFor(error, COULD_NOT_COMPLETE) : COULD_NOT_COMPLETE);
      }
      return;
    }
    window.location.assign(data.url);
  }

  return (
    <div className="space-y-4">
      {error ? <Notice tone="error" title={error} /> : null}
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
