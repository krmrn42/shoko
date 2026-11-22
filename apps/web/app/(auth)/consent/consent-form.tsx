"use client";

import { useState } from "react";
import { authClient } from "@shoko/auth/client";
import { Button, Notice } from "@shoko/ui";

export function ConsentForm() {
  const [pending, setPending] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(accept: boolean) {
    setPending(accept ? "allow" : "deny");
    setError(null);
    // The client plugin sends the signed authorization query from this page's URL.
    const { data, error } = await authClient.oauth2.consent({ accept });
    if (error || !data?.url) {
      setPending(null);
      setError(error?.message ?? "Could not complete the request");
      return;
    }
    window.location.assign(data.url);
  }

  return (
    <div className="space-y-4">
      {error ? <Notice tone="error" title={error} /> : null}
      <div className="flex gap-2">
        <Button variant="primary" onClick={() => decide(true)} disabled={pending !== null}>
          {pending === "allow" ? "Allowing" : "Allow"}
        </Button>
        <Button variant="secondary" onClick={() => decide(false)} disabled={pending !== null}>
          {pending === "deny" ? "Denying" : "Deny"}
        </Button>
      </div>
    </div>
  );
}
