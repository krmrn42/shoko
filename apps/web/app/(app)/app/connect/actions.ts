"use server";

import { revokeConnection } from "@/lib/dashboard/connections";
import { runAction } from "@/lib/dashboard/server";

export async function revokeConnectionAction(consentId: string) {
  return runAction("oauth_consent.revoke", (ctx) => revokeConnection(ctx, consentId), {
    message: "Disconnected",
  });
}
