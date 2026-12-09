"use client";

import { ActionButton } from "../../_components/action";
import { portalAction, upgradeAction } from "./actions";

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
