"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@shoko/auth/client";
import { Field, Select } from "@shoko/ui";

/**
 * The connection is bound to the session's active organization when Allow is pressed.
 * Changing it here makes that choice explicit; the signed authorization query in the URL
 * is untouched, so the page simply re-renders for the other organization.
 *
 * The select always shows the organization Allow will bind: it moves to the chosen one only
 * when the server confirmed the switch. If it did not, the select stays on the one before
 * and says so, because Allow would connect that one.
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
  const [bound, setBound] = useState(activeId);
  const [error, setError] = useState<string | null>(null);
  if (organizations.length < 2) {
    return (
      <p className="text-sm">
        <span className="text-muted">Organization: </span>
        <span className="font-medium">{organizations[0]?.name}</span>
      </p>
    );
  }
  const nameOf = (id: string) => organizations.find((o) => o.id === id)?.name ?? "it";
  return (
    <Field
      label="Organization"
      htmlFor="consent-org"
      hint="One connection reads one organization."
      error={error ?? undefined}
    >
      <Select
        id="consent-org"
        value={bound}
        disabled={pending}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "consent-org-error" : "consent-org-hint"}
        onChange={async (e) => {
          const chosen = e.target.value;
          setPending(true);
          setError(null);
          const { error } = await authClient.organization.setActive({ organizationId: chosen });
          setPending(false);
          if (error) {
            setError(
              `Could not switch to ${nameOf(chosen)}. Allow would still connect ${nameOf(bound)}. Try again.`,
            );
            return;
          }
          setBound(chosen);
          router.refresh();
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
