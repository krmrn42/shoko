import { sendEmail } from "@shoko/auth/email";
import { getConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { getDb } from "@shoko/db";
import { getBillingGateway } from "@/lib/billing";
import { sendNonPaymentNotices } from "@/lib/nonpayment-email";
import { handleWebhookRequest } from "@/lib/stripe-webhook";

export const dynamic = "force-dynamic";

/** Stripe webhooks (D18). 404 while billing is not configured. */
export async function POST(request: Request) {
  const config = getConfig();
  const gateway = getBillingGateway(config);
  if (!gateway) return Response.json({ error: "billing_not_configured" }, { status: 404 });
  const logger = createLogger("web", config.logLevel).child({ component: "stripe-webhook" });
  const db = getDb();
  return handleWebhookRequest(request, {
    db,
    verify: (body, signature) => gateway.verifyWebhook(body, signature),
    deps: gateway.webhookDeps(logger),
    logger,
    // N7: email the owners when a paid plan ends for non-payment.
    afterEvent: async () => {
      await sendNonPaymentNotices(db, {
        send: (message) => sendEmail(config, message),
        webUrl: config.web.publicUrl,
        logger,
      });
    },
  });
}
