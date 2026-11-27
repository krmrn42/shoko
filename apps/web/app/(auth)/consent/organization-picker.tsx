"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { authClient } from "@shoko/auth/client";
import { Field, Select } from "@shoko/ui";
import { setConsentBusy } from "./consent-busy";

/**
 * How long a switch may go unanswered before the page stops waiting for it: Allow, Deny and
 * the select are usable again, and the page shows what the server holds.
 */
export const SWITCH_PATIENCE_MS = 20_000;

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
 *
 * The same holds when the page is shown again from history (Back, forward, a restored tab,
 * the back-forward cache), where two things can put an old organization on screen: the
 * browser puts the choice it remembers back into the select, and the page itself may be an
 * old copy. So the browser is told not to remember this control (`autoComplete="off"`), the
 * select is set from `activeId` again whenever the page is shown, and a page shown from
 * history asks the server for itself again.
 */
export function OrganizationPicker({
  organizations,
  activeId,
  patienceMs = SWITCH_PATIENCE_MS,
}: {
  organizations: Array<{ id: string; name: string }>;
  activeId: string;
  /** See SWITCH_PATIENCE_MS. */
  patienceMs?: number;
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
  // Which switch the page is waiting for: an answer to one it gave up on changes nothing.
  const attempt = useRef(0);

  /**
   * Asks the server to switch, then shows what it holds. Every way this can end, the page
   * stops waiting: an answer, an error answer, something thrown, or no answer at all within
   * `patienceMs`. In all but the first the switch is unconfirmed.
   */
  async function switchTo(organizationId: string) {
    const mine = ++attempt.current;
    setSwitching(true);
    setUnconfirmed(false);
    const settle = (confirmed: boolean) => {
      if (mine !== attempt.current) return;
      attempt.current++;
      clearTimeout(patience);
      if (!confirmed) setUnconfirmed(true);
      // Either way: show what the server holds now, and wait until it is shown.
      startRendering(() => {
        setSwitching(false);
        router.refresh();
      });
    };
    const patience = setTimeout(() => settle(false), patienceMs);
    try {
      const { error } = await authClient.organization.setActive({ organizationId });
      settle(!error);
    } catch {
      settle(false);
    }
  }

  const select = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    /** The control says what the page holds, whatever the browser put into it. */
    const assert = () => {
      if (select.current && select.current.value !== activeId) select.current.value = activeId;
    };
    const fromHistory = () =>
      (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)
        ?.type === "back_forward";
    const onPageShow = (event: PageTransitionEvent) => {
      assert();
      // An old copy of the page: show what the server holds now.
      if (event.persisted || fromHistory()) startRendering(() => router.refresh());
    };
    assert();
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [activeId, router]);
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
        ref={select}
        id="consent-org"
        autoComplete="off"
        value={activeId}
        disabled={busy}
        aria-describedby={unconfirmed ? "consent-org-error" : "consent-org-hint"}
        onChange={(e) => void switchTo(e.target.value)}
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
