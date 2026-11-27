"use client";

import { ActionButton } from "../../_components/action";
import { InlineTextForm } from "../../_components/forms";
import { portalAction, spendCeilingAction, upgradeAction } from "./actions";

export function UpgradeButton() {
  return (
    <ActionButton action={upgradeAction} variant="primary" pendingLabel="Opening Stripe">
      Upgrade
    </ActionButton>
  );
}

export function PortalButton() {
  return (
    <ActionButton action={portalAction} variant="secondary" pendingLabel="Opening Stripe">
      Manage billing
    </ActionButton>
  );
}

export function SpendCeilingForm({ dollars }: { dollars: number | null }) {
  return (
    <InlineTextForm
      action={spendCeilingAction}
      name="ceiling"
      label="Monthly spending limit, US dollars"
      submitLabel="Save"
      defaultValue={dollars === null ? "" : String(dollars)}
      type="text"
      maxLength={9}
      hint="Whole dollars, $5 or more."
    />
  );
}
