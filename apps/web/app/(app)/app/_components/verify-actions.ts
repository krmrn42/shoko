"use server";

import { resendVerification } from "@/lib/dashboard/account";
import { runAction } from "@/lib/dashboard/server";

export async function resendVerificationAction() {
  return runAction("user.verify_resend", (ctx) => resendVerification(ctx), {
    message: "Sent. Check your inbox.",
    refresh: false,
  });
}
