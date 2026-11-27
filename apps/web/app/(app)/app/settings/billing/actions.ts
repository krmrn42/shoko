"use server";

import { redirect } from "next/navigation";
import { openPortal, setSpendCeiling, startCheckout } from "@/lib/dashboard/billing";
import { runAction, str, type ActionResult } from "@/lib/dashboard/server";

/** Upgrade: off to Stripe Checkout. Owner only. */
export async function upgradeAction() {
  const result = await runAction("billing.checkout", (ctx) => startCheckout(ctx), {
    refresh: false,
  });
  if (result.ok) redirect(result.data);
  return result;
}

/** Manage billing: off to the Stripe customer portal. Owner only. */
export async function portalAction() {
  const result = await runAction("billing.portal", (ctx) => openPortal(ctx), { refresh: false });
  if (result.ok) redirect(result.data);
  return result;
}

export async function spendCeilingAction(_prev: ActionResult<number> | null, form: FormData) {
  return runAction("billing.ceiling", (ctx) => setSpendCeiling(ctx, str(form, "ceiling")), {
    message: "Saved",
  });
}
