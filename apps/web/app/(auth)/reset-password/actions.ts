"use server";

import { disconnectEverythingAfterReset } from "@shoko/auth";
import { getConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { getDb } from "@shoko/db";

/**
 * I-8: after a password reset, disconnect every agent the account connected and revoke the
 * API keys it created. The reset signed it out everywhere, so the one-time token the reset
 * returned is the authority (packages/auth/src/reset-disconnect.ts).
 */
export async function disconnectAfterResetAction(
  token: string,
): Promise<{ ok: true; oauth: number; apiKeys: number } | { ok: false; error: string }> {
  try {
    const result = await disconnectEverythingAfterReset(getDb(), token);
    if (!result) {
      return {
        ok: false,
        error: "This offer has expired. Sign in and disconnect agents on the Connect page.",
      };
    }
    return { ok: true, ...result };
  } catch (error) {
    createLogger("web", getConfig().logLevel).error("disconnect after reset failed", { error });
    return { ok: false, error: "Something went wrong. Try again." };
  }
}
