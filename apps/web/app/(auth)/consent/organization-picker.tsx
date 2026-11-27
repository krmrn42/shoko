"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { authClient } from "@shoko/auth/client";
import { Field, Select } from "@shoko/ui";
import { setConsentBusy } from "./consent-busy";

/** Said when a switch got no confirmation: it may or may not have happened. */
export const SWITCH_UNCONFIRMED =
  "Could not confirm the switch. Check the organization shown here before you allow.";

/**
 * The connection is bound to the session's active organization when Allow is pressed.
 * Changing it here makes that choice explicit; the signed authorization query in the URL
 * is untouched, so the page simply re-renders for the other organization.
 *
 * The select shows what the server holds, never what was asked for: its value is `activeId`
 * from the server's rendering, and after every answer to a switch, success or failure, the
 * page is rendered again. A failed answer does not mean the switch did not happen (it can
 * reach the server and its answer be lost), so nothing here says which organization is
 * active on the strength of an answer alone. Allow carries the organization this page shows
 * and the server refuses another (consent-form.tsx), which covers a page that could not be
 * rendered again. From the change until the page has been rendered again the select, Allow
 * and Deny all wait (consent-busy.ts).
 */
export function OrganizationPicker({
  organizations,
  activeId,
}: {
  organizations: Array<{ id: string; name: string }>;
  activeId: string;
}) {
  const router = useRouter();
  const [switching, setSwitching] = useState(false);
  const [rendering, startRendering] = useTransition();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const busy = switching || rendering;
  useEffect(() => {
    setConsentBusy(busy);
    return () => setConsentBusy(false);
  }, [busy]);
  if (organizations.length < 2) {
    return (
      <p className="text-sm">
        <span className="text-muted">Organization: </span>
        <span className="font-medium">{organizations[0]?.name}</span>
      </p>
    );
  }
  return (
    <Field
      label="Organization"
      htmlFor="consent-org"
      hint="One connection reads one organization."
      error={unconfirmed ? SWITCH_UNCONFIRMED : undefined}
    >
      <Select
        id="consent-org"
        value={activeId}
        disabled={busy}
        aria-describedby={unconfirmed ? "consent-org-error" : "consent-org-hint"}
        onChange={async (e) => {
          setSwitching(true);
          setUnconfirmed(false);
          const { error } = await authClient.organization.setActive({
            organizationId: e.target.value,
          });
          if (error) setUnconfirmed(true);
          // Either way: show what the server holds now, and wait until it is shown.
          startRendering(() => {
            setSwitching(false);
            router.refresh();
          });
        }}
      >
        {organizations.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </Select>
    </Field>
  );
}
