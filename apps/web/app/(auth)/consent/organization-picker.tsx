"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@shoko/auth/client";
import { Field, Select } from "@shoko/ui";

/**
 * The connection is bound to the session's active organization when Allow is pressed.
 * Changing it here makes that choice explicit; the signed authorization query in the URL
 * is untouched, so the page simply re-renders for the other organization.
 */
export function OrganizationPicker({
  organizations,
  activeId,
}: {
  organizations: Array<{ id: string; name: string }>;
  activeId: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  if (organizations.length < 2) {
    return (
      <p className="text-sm">
        <span className="text-muted">Organization: </span>
        <span className="font-medium">{organizations[0]?.name}</span>
      </p>
    );
  }
  return (
    <Field label="Organization" htmlFor="consent-org" hint="One connection reads one organization.">
      <Select
        id="consent-org"
        defaultValue={activeId}
        disabled={pending}
        onChange={async (e) => {
          setPending(true);
          await authClient.organization.setActive({ organizationId: e.target.value });
          router.refresh();
          setPending(false);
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
